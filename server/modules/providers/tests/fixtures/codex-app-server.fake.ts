import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import { randomUUID } from 'node:crypto';

import type { AnyRecord } from '@/shared/index.js';

const root = process.env.CODEX_E2E_STATE_DIR!;
const statePath = path.join(root, 'thread.json');
const historyPath = process.env.CODEX_E2E_HISTORY_PATH!;
const state: AnyRecord = JSON.parse(fs.readFileSync(statePath, 'utf8'));
const connectionId = randomUUID();
let active: AnyRecord | null = null;
let finishTimer: ReturnType<typeof setTimeout> | null = null;
const save = () => fs.writeFileSync(statePath, JSON.stringify(state));
const send = (message: AnyRecord) => process.stdout.write(`${JSON.stringify(message)}\n`);
const notify = (method: string, params: AnyRecord) => send({ method, params: { threadId: state.id, ...params } });
const history = (type: string, payload: AnyRecord) => fs.appendFileSync(historyPath, `${JSON.stringify({ timestamp: new Date().toISOString(), type, payload })}\n`);
function addItem(item: AnyRecord): void {
  active!.items.push(item);
  save();
  notify('item/started', { turnId: active!.id, item });
  notify('item/completed', { turnId: active!.id, item });
}
function userItem(params: AnyRecord): void {
  const item = { type: 'userMessage', id: randomUUID(), clientId: params['clientUserMessageId'] ?? null, content: params.input };
  addItem(item);
  const content = params.input.filter((part: AnyRecord) => part.type === 'text').map((part: AnyRecord) => part.text).join('\n');
  history('event_msg', { type: 'user_message', client_id: params['clientUserMessageId'], message: content });
}
function finish(text = 'Original task finished; received supplements and question replies.'): void {
  if (!active) return;
  addItem({ type: 'agentMessage', id: `final-${active.id}`, text });
  history('response_item', { type: 'message', role: 'assistant', content: [{ type: 'output_text', text }] });
  active.status = 'completed';
  history('event_msg', { type: 'task_complete', turn_id: active.id });
  notify('turn/completed', { turn: active });
  active = null;
  save();
}
const reader = readline.createInterface({ input: process.stdin });
reader.on('line', (line) => {
  const message: AnyRecord = JSON.parse(line);
  fs.appendFileSync(path.join(root, 'rpc.jsonl'), `${JSON.stringify({ ...message, connectionId })}\n`);
  if (!message.method) {
    if (message.id === 'native-approval-rpc') finish();
    return;
  }
  const params = message.params ?? {};
  const reply = (result: AnyRecord) => send({ id: message.id, result });
  if (message.method === 'initialized') return;
  if (message.method === 'initialize') { reply({ userAgent: 'Codex browser fixture' }); return; }
  if (message.method === 'thread/read') {
    const index = JSON.parse(fs.readFileSync(path.join(root, 'thread-index.json'), 'utf8'));
    const thread = index[params.threadId];
    if (!thread) { send({ id: message.id, error: { code: -32600, message: 'thread not found' } }); return; }
    reply({ thread: { ...thread, turns: params.threadId === state.id ? state.turns : [], status: { type: 'notLoaded' } } });
    return;
  }
  if (message.method === 'thread/start' || message.method === 'thread/resume') {
    reply({ thread: { id: state.id, cwd: state.cwd, path: historyPath, turns: state.turns, status: { type: active ? 'active' : 'idle' } }, model: 'test-model' });
    return;
  }
  if (message.method === 'turn/start') {
    const turn: AnyRecord = { id: `turn-${state.nextTurn++}`, status: 'inProgress', items: [], error: null };
    active = turn;
    state.turns.push(turn);
    save();
    history('event_msg', { type: 'task_started', turn_id: turn.id });
    reply({ turn });
    notify('turn/started', { turn });
    userItem(params);
    const text = params.input[0].text;
    if (text.includes('approval')) {
      send({ id: 'native-approval-rpc', method: 'item/commandExecution/requestApproval', params: { threadId: state.id, turnId: turn.id, itemId: 'command-approval', command: 'echo approval-test', reason: 'Explicit approval fixture' } });
      return;
    }
    if (text === 'Verify live file diffs') {
      const changes = [
        { path: path.join(state.cwd, 'e2e-update.txt'), kind: { type: 'update', move_path: null }, diff: '--- a/e2e-update.txt\n+++ b/e2e-update.txt\n@@ -1 +1 @@\n-before browser diff\n+after browser diff\n' },
        { path: path.join(state.cwd, 'e2e-added.txt'), kind: { type: 'add' }, diff: 'added browser content\n' },
        { path: path.join(state.cwd, 'e2e-deleted.txt'), kind: { type: 'delete' }, diff: 'deleted browser content\n' },
      ];
      const item = { type: 'fileChange', id: `patch-${turn.id}`, status: 'inProgress', changes: changes.map(change => ({ ...change, diff: '' })) };
      turn.items.push(item);
      save();
      notify('item/started', { turnId: turn.id, item });
      setTimeout(() => {
        if (active?.id !== turn.id) return;
        notify('item/fileChange/patchUpdated', { turnId: turn.id, itemId: item.id, changes });
        Object.assign(item, { status: 'completed', changes });
        save();
        notify('item/completed', { turnId: turn.id, item });
        history('event_msg', { type: 'patch_apply_end', call_id: item.id, success: true,
          changes: Object.fromEntries(changes.map(change => [change.path, { type: change.kind.type,
            ...(change.kind.type === 'update' ? { unified_diff: change.diff } : { content: change.diff }) }])) });
      }, 300);
      finishTimer = setTimeout(() => finish('File diff fixture finished'), 5000);
      return;
    }
    if (!text.includes('<send_user_message_question_reply>') && !text.startsWith('Controls')) setTimeout(() => {
      if (active?.id !== turn.id) return;
      addItem({ type: 'agentMessage', id: `question-${turn.id}`, delivery: 'async', text: 'Two implementation questions', questions: [
        { title: 'Which approach?', options: ['Suggested A', 'Suggested B'] }, { title: 'Any constraints?', options: null },
      ] });
      addItem({ type: 'agentMessage', id: `text-question-${turn.id}`, delivery: 'async', text: 'A text-only question', questions: [{ title: 'Output label?', options: null }] });
    }, 600);
    addItem({ type: 'commandExecution', id: `command-${turn.id}`, command: 'sleep 8', status: 'inProgress', aggregatedOutput: '' });
    notify('item/commandExecution/outputDelta', { turnId: turn.id, itemId: `command-${turn.id}`, delta: 'Original task is still running\n' });
    finishTimer = setTimeout(finish, text.includes('<send_user_message_question_reply>') ? 150 : text.startsWith('Controls') ? 6000 : 30000);
    return;
  }
  if (message.method === 'turn/steer') {
    if (!active || params.expectedTurnId !== active.id) { send({ id: message.id, error: { code: -32600, message: 'Turn precondition failed' } }); return; }
    const deliver = () => {
      if (!active || active.id !== params.expectedTurnId) { send({ id: message.id, error: { code: -32600, message: 'Turn precondition failed' } }); return; }
      reply({ turnId: active.id });
      userItem(params);
    };
    if (params.input[0].text.includes('<send_user_message_question_reply>')) setTimeout(deliver, 300);
    else deliver();
    return;
  }
  if (message.method === 'turn/interrupt') { finish(); reply({}); return; }
  reply({});
});
process.on('SIGTERM', () => {
  if (finishTimer) clearTimeout(finishTimer);
  if (active) { active.status = 'interrupted'; save(); }
  process.exit(0);
});
