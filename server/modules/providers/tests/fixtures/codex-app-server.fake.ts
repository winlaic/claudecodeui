import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import { randomUUID } from 'node:crypto';

import type { AnyRecord } from '@/shared/index.js';

const root = process.env.CODEX_E2E_STATE_DIR!;
const statePath = path.join(root, 'thread.json');
const historyPath = process.env.CODEX_E2E_HISTORY_PATH!;
const state: AnyRecord = JSON.parse(fs.readFileSync(statePath, 'utf8'));
state.settings ??= { model: 'test-model', effort: 'medium', approvalPolicy: 'never', mode: 'default', permissions: ':workspace', serviceTier: null };
state.settings.approvalsReviewer ??= 'user';
const connectionId = randomUUID();
let active: AnyRecord | null = null;
let finishTimer: ReturnType<typeof setTimeout> | null = null;
const save = () => fs.writeFileSync(statePath, JSON.stringify(state));
const readIndex = (): AnyRecord => JSON.parse(fs.readFileSync(path.join(root, 'thread-index.json'), 'utf8'));
const thread = (id: string): AnyRecord | null => {
  if (state.children?.[id]) return state.children[id];
  const indexed = readIndex()[id];
  if (!indexed) return null;
  return { ...indexed, historyMode: 'paginated', forkedFromId: indexed.forkedFromId ?? null, parentThreadId: null,
    name: indexed.name ?? null, model: state.settings.model, modelProvider: 'fixture', reasoningEffort: state.settings.effort,
    createdAt: 1_780_000_000, updatedAt: 1_780_000_001,
    turns: id === state.id ? state.turns : indexed.turns ?? [], status: { type: id === state.id && active ? 'active' : 'idle' } };
};
const paginate = (data: AnyRecord[], params: AnyRecord) => {
  const sorted = params.sortDirection === 'desc' ? [...data].reverse() : data;
  const start = Number(params.cursor ?? 0); const end = start + (params.limit ?? 100);
  return { data: sorted.slice(start, end), nextCursor: end < sorted.length ? String(end) : null };
};
const items = (id: string) => (thread(id)?.turns ?? []).flatMap((turn: AnyRecord) => turn.items.map((item: AnyRecord) => ({ turnId: turn.id, item, startedAtMs: 1_780_000_000_000, completedAtMs: 1_780_000_000_001 })));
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
function finish(text = 'Original task finished; received supplements and question replies.', status = 'completed'): void {
  if (!active) return;
  addItem({ type: 'agentMessage', id: `final-${active.id}`, text });
  history('response_item', { type: 'message', role: 'assistant', content: [{ type: 'output_text', text }] });
  active.status = status;
  history('event_msg', { type: 'task_complete', turn_id: active.id });
  notify('turn/completed', { turn: active });
  active = null;
  save();
  if (status === 'completed' && state.queue?.length) { const queued = state.queue.shift(); save(); setTimeout(() => startTurn({ input: queued.input, clientUserMessageId: queued.clientUserMessageId }, () => {}), 0); }
}
function startTurn(params: AnyRecord, reply: (result: AnyRecord) => void): void {
    if (params.collaborationMode) state.settings.mode = params.collaborationMode.mode;
    const turn: AnyRecord = { id: `turn-${state.nextTurn++}`, status: 'inProgress', items: [], error: null };
    active = turn;
    state.turns.push(turn);
    save();
    history('event_msg', { type: 'task_started', turn_id: turn.id });
    history('turn_context', { turn_id: turn.id, model: state.settings.model, approval_policy: state.settings.approvalPolicy,
      active_permission_profile: { id: state.settings.permissions }, collaboration_mode: { mode: state.settings.mode } });
    reply({ turn });
    notify('turn/started', { turn });
    userItem(params);
    const text = params.input[0].text;
    if (text === 'Review the implementation in parallel') {
      state.children = {};
      const names = ['Atlas', 'Orion', 'Nova'];
      const prompts = ['Check the API contract', 'Review the layout at narrow widths', 'Verify the session history'];
      for (const [i, name] of names.entries()) {
        const id = 'child-' + i;
        state.children[id] = { id, name, parentThreadId: state.id, historyMode: 'paginated',
          status: { type: i ? 'active' : 'idle' }, turns: [{ id: 'work-' + i, status: i ? 'inProgress' : 'completed',
            items: [{ type: 'agentMessage', id: 'output-' + i, text: i ? 'Checking the implementation' : 'The API contract is compatible.' }] }] };
        addItem({ type: 'collabAgentToolCall', id: 'spawn-' + i, tool: 'spawnAgent', receiverThreadIds: [id],
          prompt: prompts[i], agentsStates: { [id]: { status: 'running' } } });
        addItem({ type: 'subAgentActivity', id: 'start-' + i, kind: 'started', agentThreadId: id, agentPath: '/root/' + name, model: 'GPT-6.3 Astra' });
      }
      addItem({ type: 'subAgentActivity', id: 'completed-0', kind: 'completed', agentThreadId: 'child-0', agentPath: '/root/Atlas' });
      addItem({ type: 'collabAgentToolCall', id: 'wait-all', tool: 'wait', receiverThreadIds: Object.keys(state.children),
        agentsStates: { 'child-0': { status: 'completed' }, 'child-1': { status: 'running' }, 'child-2': { status: 'running' } } });
      notify('thread/tokenUsage/updated', { turnId: turn.id, tokenUsage: { modelContextWindow: 200000, last: { totalTokens: 46000, inputTokens: 45000, outputTokens: 1000 } } });
      finishTimer = setInterval(() => {
        if (active?.id !== turn.id || !fs.existsSync(path.join(root, 'complete-turn', turn.id))) return;
        if (finishTimer) clearInterval(finishTimer);
        for (const id of ['child-1', 'child-2']) {
          const child = state.children[id];
          child.status.type = 'idle';
          child.turns[0].status = 'completed';
          addItem({ type: 'subAgentActivity', id: 'done-' + id, kind: 'completed', agentThreadId: id, agentPath: '/root/' + child.name });
        }
        finish('Review complete');
      }, 100);
      return;
    }
    if (text === 'artifact-link-fixture') {
      finish(`[Download APK](<${path.join(state.cwd, 'release.apk')}>)\n\n[Renamed binary](<${path.join(state.cwd, 'renamed.txt')}>)`);
      return;
    }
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
      // The browser releases completion after inspecting live diffs, independently of renderer speed.
      finishTimer = setInterval(() => {
        if (active?.id !== turn.id || !fs.existsSync(path.join(root, 'complete-turn', turn.id))) return;
        if (finishTimer) clearInterval(finishTimer);
        finish('File diff fixture finished');
      }, 100);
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
  // Browser tests can inject an RPC refusal without changing production error handling.
  const faultsPath = path.join(root, 'rpc-faults.json');
  if (fs.existsSync(faultsPath)) {
    const faults = JSON.parse(fs.readFileSync(faultsPath, 'utf8'));
    const fault = faults[message.method];
    if (fault) {
      delete faults[message.method]; fs.writeFileSync(faultsPath, JSON.stringify(faults));
      setTimeout(() => send({ id: message.id, error: { code: fault.code, message: fault.message } }), fault.delayMs ?? 0);
      return;
    }
  }
  if (message.method === 'initialize') { reply({ userAgent: 'Codex browser fixture' }); return; }
  if (message.method === 'model/list') {
    reply({ data: [{ id: 'test-model', model: 'test-model', displayName: 'Test model', description: 'Discovered model', hidden: false, isDefault: true,
      supportedReasoningEfforts: [{ reasoningEffort: 'medium', description: 'Balanced' }, { reasoningEffort: 'persistent', description: 'Long-running work' }], defaultReasoningEffort: 'medium',
      serviceTiers: [{ id: 'priority', name: 'Fast', description: '1.5x usage' }], defaultServiceTier: null }], nextCursor: null }); return;
  }
  if (message.method === 'thread/read') {
    const saved = thread(params.threadId);
    if (!saved) { send({ id: message.id, error: { code: -32600, message: 'thread not found' } }); return; }
    reply({ thread: { ...saved, turns: params.includeTurns ? saved.turns : [] } }); return;
  }
  if (message.method === 'thread/list') {
    const ids = params.includedThreadIds ?? Object.keys(readIndex());
    reply({ data: params.archived ? [] : ids.map(thread).filter(Boolean), nextCursor: null }); return;
  }
  if (message.method === 'thread/loaded/list') { reply({ data: [state.id, ...Object.keys(state.children ?? {})], nextCursor: null }); return; }
  if (message.method === 'thread/backgroundTerminals/list') { reply({ data: [], nextCursor: null }); return; }
  if (message.method === 'thread/turns/list') { reply(paginate(thread(params.threadId)?.turns ?? [], params)); return; }
  if (message.method === 'thread/items/list' || message.method === 'thread/items/read') {
    const rows = items(params.threadId).filter((row: AnyRecord) => (!params.turnId || row.turnId === params.turnId) && (!params.itemIds || params.itemIds.includes(row.item.id)));
    reply(paginate(rows, params)); return;
  }
  if (message.method === 'thread/searchOccurrences') {
    const rows = items(params.threadId).filter((row: AnyRecord) => ['userMessage', 'agentMessage'].includes(row.item.type)
      && (row.item.text ?? row.item.content?.filter((part: AnyRecord) => part.type === 'text').map((part: AnyRecord) => part.text).join('\n') ?? '').toLowerCase().includes(params.searchTerm.toLowerCase()));
    reply(paginate(rows.map((row: AnyRecord) => ({ turnId: row.turnId, itemId: row.item.id, turnCursor: null })), params)); return;
  }
  if (message.method === 'thread/queue/list') { reply({ data: state.queue ?? [], nextCursor: null }); return; }
  if (message.method === 'thread/queue/add') {
    const input = { id: randomUUID(), clientUserMessageId: params.clientUserMessageId, input: params.input }; (state.queue ??= []).push(input); save();
    reply({ queuedSubmission: input }); notify('thread/queue/changed', {}); return;
  }
  if (message.method === 'thread/start' || message.method === 'thread/resume') {
    if (params.model) state.settings.model = params.model;
    if (params.approvalPolicy) state.settings.approvalPolicy = params.approvalPolicy;
    if (params.approvalsReviewer) state.settings.approvalsReviewer = params.approvalsReviewer;
    if (params.serviceTier !== undefined) state.settings.serviceTier = params.serviceTier;
    if (params.config?.model_reasoning_effort) state.settings.effort = params.config.model_reasoning_effort;
    if (params.permissions) state.settings.permissions = params.permissions;
    save();
    reply({ thread: { ...thread(params.threadId ?? state.id), turns: params.excludeTurns ? [] : state.turns }, model: state.settings.model, modelProvider: 'fixture',
      reasoningEffort: state.settings.effort, approvalPolicy: state.settings.approvalPolicy, approvalsReviewer: state.settings.approvalsReviewer, serviceTier: state.settings.serviceTier,
      activePermissionProfile: { id: state.settings.permissions }, collaborationMode: { mode: state.settings.mode, settings: { model: state.settings.model, reasoning_effort: state.settings.effort, developer_instructions: null } } }); return;
  }
  if (message.method === 'thread/settings/update') {
    for (const field of ['model', 'effort', 'approvalPolicy', 'approvalsReviewer', 'serviceTier', 'permissions']) if (params[field] !== undefined) state.settings[field] = params[field];
    if (params.collaborationMode) state.settings.mode = params.collaborationMode.mode;
    save(); reply({});
    notify('thread/settings/updated', { threadId: params.threadId, threadSettings: { model: state.settings.model, effort: state.settings.effort,
      approvalPolicy: state.settings.approvalPolicy, approvalsReviewer: state.settings.approvalsReviewer, serviceTier: state.settings.serviceTier, activePermissionProfile: { id: state.settings.permissions },
      collaborationMode: { mode: state.settings.mode, settings: { model: state.settings.model, reasoning_effort: state.settings.effort, developer_instructions: null } } } }); return;
  }
  if (message.method === 'thread/compact/start') {
    const turn: AnyRecord = { id: `turn-${state.nextTurn++}`, status: 'inProgress', items: [], error: null };
    active = turn; state.turns.push(turn); save(); reply({});
    notify('turn/started', { turn });
    const item = { type: 'contextCompaction', id: `compact-${turn.id}` };
    turn.items.push(item); save(); notify('item/started', { turnId: turn.id, item });
    setTimeout(() => { notify('item/completed', { turnId: turn.id, item }); turn.status = 'completed';
      notify('turn/completed', { turn }); active = null; save(); }, 300);
    return;
  }
  if (message.method === 'turn/start') { startTurn(params, reply); return; }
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
  if (message.method === 'turn/interrupt') { if (finishTimer) clearTimeout(finishTimer); finish('Task interrupted', 'interrupted'); reply({}); return; }
  reply({});
});
process.on('SIGTERM', () => {
  if (finishTimer) clearTimeout(finishTimer);
  if (active) { active.status = 'interrupted'; save(); }
  process.exit(0);
});
