import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';

import { codexAppServer } from '@/modules/providers/list/codex/codex-app-server.client.js';
import { CodexProviderAuth } from '@/modules/providers/list/codex/codex-auth.provider.js';
import { seedRevertedHistory } from '@/modules/providers/tests/fixtures/codex-reverted-history.fixture.js';

const fixtureRoot = path.resolve('tmp/codex-e2e');
fs.mkdirSync(fixtureRoot, { recursive: true });
const root = fs.mkdtempSync(path.join(fixtureRoot, 'run-'));
const project = path.join(root, 'project');
fs.mkdirSync(project);
fs.writeFileSync(path.join(project, 'README.md'), 'Codex browser interaction fixture\n');
const threadId = randomUUID();
const historyDirectory = path.join(root, '.codex', 'sessions', '2026', '12', '05');
fs.mkdirSync(historyDirectory, { recursive: true });
const historyPath = path.join(historyDirectory, `rollout-${threadId}.jsonl`);
fs.writeFileSync(historyPath, `${JSON.stringify({ type: 'session_meta', timestamp: new Date().toISOString(), payload: { id: threadId, cwd: project, history_mode: 'paginated', timestamp: new Date().toISOString() } })}\n`);
fs.writeFileSync(path.join(root, 'thread.json'), JSON.stringify({ id: threadId, cwd: project, nextTurn: 1, turns: [] }));
fs.writeFileSync(path.join(root, 'thread-index.json'), JSON.stringify({ [threadId]: { id: threadId, cwd: project, path: historyPath } }));
fs.writeFileSync(path.join(fixtureRoot, 'current.json'), JSON.stringify({ root, threadId }));
const gitConfigPath = path.join(root, 'gitconfig');
fs.writeFileSync(gitConfigPath, '[user]\n  name = Codex browser fixture\n  email = browser-fixture@example.invalid\n');
process.env.GIT_CONFIG_GLOBAL = gitConfigPath;
process.env.DATABASE_PATH = path.join(root, 'auth.db');
// Filesystem discovery and polling use homedir, independently of CODEX_HOME.
// Isolate both so a browser fixture never scans or watches the user's files.
process.env.HOME = root;
process.env.CODEX_HOME = path.join(root, '.codex');
process.env.IS_PLATFORM = 'false';
process.env.TSX_TSCONFIG_PATH = path.resolve('server/tsconfig.json');
codexAppServer.resolveCommand = () => ({ command: process.execPath, args: ['--import', 'tsx', path.resolve('server/modules/providers/tests/fixtures/codex-app-server.fake.ts')], env: { ...process.env, CODEX_E2E_STATE_DIR: root, CODEX_E2E_HISTORY_PATH: historyPath } });
CodexProviderAuth.prototype.getStatus = async () => ({ provider: 'codex', installed: true, installedVersion: 'browser-fixture', authenticated: true, email: null, method: 'api-key' });
const { initializeDatabase, projectsDb, sessionsDb, getConnection, sessionStateDb } = await import('@/modules/database/index.js');
await initializeDatabase();
projectsDb.createProjectPath(project, 'Codex interaction test');
sessionsDb.createAppSession('e2e-main', 'codex', project, 'Browser fixture');
sessionStateDb.update('e2e-main', { ...sessionStateDb.get('e2e-main'), titleSource: 'manual' });
getConnection().prepare('UPDATE sessions SET provider_session_id = ?, jsonl_path = ? WHERE session_id = ?').run(threadId, historyPath, 'e2e-main');
seedRevertedHistory(root, project);
// A canonical paginated prompt has no response_item user counterpart. Search
// must find its native event and exclude the adjacent internal model input.
const searchThreadId = randomUUID();
const searchPath = path.join(historyDirectory, `rollout-${searchThreadId}.jsonl`);
fs.writeFileSync(searchPath, [
  { type: 'session_meta', payload: { id: searchThreadId, cwd: project, history_mode: 'paginated' } },
  { type: 'event_msg', payload: { type: 'item_completed', item: { type: 'UserMessage', id: 'search-user-id', content: [{ type: 'text', text: 'Canonical user prompt for search fixture' }] } } },
  { type: 'response_item', payload: { type: 'message', role: 'user', content: [{ type: 'input_text', text: '# AGENTS.md hidden input needle' }] } },
].map(row => JSON.stringify({ timestamp: new Date().toISOString(), ...row })).join('\n') + '\n');
sessionsDb.createAppSession('e2e-search-typed', 'codex', project);
getConnection().prepare('UPDATE sessions SET provider_session_id = ?, jsonl_path = ? WHERE session_id = ?').run(searchThreadId, searchPath, 'e2e-search-typed');
const searchIndexPath = path.join(root, 'thread-index.json');
const searchIndex = JSON.parse(fs.readFileSync(searchIndexPath, 'utf8'));
searchIndex[searchThreadId] = { id: searchThreadId, cwd: project, path: searchPath, turns: [{ id: 'search-turn', status: 'completed', items: [
  { type: 'userMessage', id: 'search-user-id', clientId: null, content: [{ type: 'text', text: 'Canonical user prompt for search fixture', text_elements: [] }] },
] }] };
fs.writeFileSync(searchIndexPath, JSON.stringify(searchIndex));
console.log('Browser fixture ready', { sessionId: 'e2e-main', root });
