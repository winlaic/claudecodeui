import { readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import mime from 'mime-types';

import { codexAppServer } from '@/modules/providers/list/codex/codex-app-server.client.js';
import { CodexProtocolClient } from '@/modules/providers/list/codex/codex-protocol.client.js';
import { codexRolloutStorage } from '@/modules/providers/list/codex/codex-rollout-storage.js';
import { AppError, readObjectRecord } from '@/shared/index.js';

const MAX_IMAGE_BYTES = 32 * 1024 * 1024;

function unavailable(): AppError {
  return new AppError('The image is not available in the Codex record.', { code: 'NATIVE_IMAGE_UNAVAILABLE', statusCode: 404 });
}

function nativePath(value: string): string {
  try { return value.startsWith('file:') ? fileURLToPath(value) : value; }
  catch { return value; }
}

function inlineImage(value: unknown): { content: Buffer; contentType: string } | null {
  if (typeof value !== 'string' || value.length > MAX_IMAGE_BYTES * 1.4) return null;
  const match = /^data:(image\/(?:png|jpeg|gif|webp|svg\+xml));base64,([a-zA-Z0-9+/=\s]+)$/.exec(value);
  if (!match) return null;
  const content = Buffer.from(match[2], 'base64');
  return content.length > 0 && content.length <= MAX_IMAGE_BYTES ? { content, contentType: match[1] } : null;
}

/**
 * The item API exposes imageView paths only. Read the saved tool output from
 * Codex's own rollout, respecting frozen fork/revert sources. Match native
 * view events and returned images within the same tool invocation, by order;
 * ambiguous or incomplete output must never display a different image.
 * No image files or application image cache are written.
 */
async function readRecordedImage(filePath: string, turnId: string, itemId: string, sourcePath: string) {
  const calls = new Map<string, Array<{ id: string; turnId: string; path: string }>>();
  for await (const line of codexRolloutStorage.readLines(filePath)) {
    // Most rows cannot contain either the native event or its tool response.
    if (!/"(?:response_item|event_msg)"/.test(line)) continue;
    let entry;
    try { entry = readObjectRecord(JSON.parse(line)); } catch { continue; }
    const payload = readObjectRecord(entry?.payload);
    if (!payload) continue;
    if (entry?.type === 'response_item' && (payload.type === 'function_call' || payload.type === 'custom_tool_call') && typeof payload.call_id === 'string') {
      calls.set(payload.call_id, []);
      // Finished invocations normally remove themselves below. Bound malformed logs.
      while (calls.size > 64) calls.delete(calls.keys().next().value!);
    } else if (entry?.type === 'event_msg' && payload.type === 'item_completed') {
      const item = readObjectRecord(payload.item);
      if (item?.type !== 'ImageView' || typeof item.id !== 'string' || typeof item.path !== 'string') continue;
      // Concurrent tool envelopes cannot be associated safely without a parent ID.
      if (calls.size === 1) calls.values().next().value!.push({ id: item.id, turnId: String(payload.turn_id), path: nativePath(item.path) });
    } else if (entry?.type === 'response_item' && (payload.type === 'function_call_output' || payload.type === 'custom_tool_call_output') && typeof payload.call_id === 'string') {
      const views = calls.get(payload.call_id);
      calls.delete(payload.call_id);
      const index = views?.findIndex(view => view.id === itemId && view.turnId === turnId && view.path === sourcePath) ?? -1;
      if (index < 0 || !views) continue;
      let output: unknown = payload.output;
      if (typeof output === 'string' && output.trimStart().startsWith('[')) {
        try { output = JSON.parse(output); } catch { return null; }
      }
      if (!Array.isArray(output)) return null;
      const images = output.map(readObjectRecord).filter(part => part?.type === 'input_image');
      if (images.length !== views.length) return null;
      return inlineImage(images[index]?.image_url);
    }
  }
  return null;
}

/** Session image requests verify effective native ownership, then read Codex-owned bytes on demand. */
export async function readCodexViewedImage(threadId: string, turnId: string, itemId: string) {
  return codexAppServer.withConnection(async connection => {
    const rpc = new CodexProtocolClient(connection);
    const saved = await rpc.call('thread/items/read', { threadId, turnId, itemIds: [itemId] });
    const item = saved.data.find(entry => entry.item.id === itemId)?.item;
    if (item?.type !== 'imageView') throw unavailable();
    const sourcePath = nativePath(item.path);
    const filename = path.basename(sourcePath);
    const metadata = await rpc.call('thread/read', { threadId });
    if (metadata.thread.path) {
      const recorded = await readRecordedImage(metadata.thread.path, turnId, itemId, sourcePath);
      if (recorded) return { ...recorded, filename };
    }
    // Some native records contain only a path (for example a view whose caller
    // did not return image data). Read that exact authorized file, without copying.
    try {
      const info = await stat(sourcePath);
      const contentType = mime.lookup(sourcePath);
      if (!info.isFile() || info.size > MAX_IMAGE_BYTES || !contentType || !contentType.startsWith('image/')) throw unavailable();
      return { content: await readFile(sourcePath), contentType, filename };
    } catch { throw unavailable(); }
  });
}
