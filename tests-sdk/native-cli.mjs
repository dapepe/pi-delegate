/** Optional installed CLI check. Synthetic session only, empty home, no provider or prompt command. */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { spawnSync } from 'node:child_process';
import { sessionMain } from '../scripts/sessions.mjs';

const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'pi-native-check-')));
const repo = path.join(home, 'synthetic project');
fs.mkdirSync(repo);
const env = { HOME: home, PATH: process.env.PATH, PI_OFFLINE: '1', PI_CODING_AGENT_DIR: path.join(home, 'agent') };
function terminal(cwd, args) {
  const result = spawnSync('pi', [...args, '--offline', '--mode', 'rpc'], { cwd, env, encoding: 'utf8', timeout: 10000,
    input: '{"type":"get_state"}\n{"type":"get_messages"}\n{"type":"get_commands"}\n' });
  assert.equal(result.status, 0, result.stderr);
  const responses = result.stdout.trim().split('\n').map(line => JSON.parse(line));
  const state = responses.find(r => r.command === 'get_state').data;
  const messages = responses.find(r => r.command === 'get_messages').data.messages;
  const file = state.sessionFile;
  assert.equal(path.dirname(file), args[args.indexOf('--session-dir') + 1]);
  if (args.includes('--session-id')) assert.equal(state.sessionId, args[args.indexOf('--session-id') + 1]);
  if (args.includes('--session')) assert.equal(file, args[args.indexOf('--session') + 1]);
  if (state.sessionId === 'first' && !args.includes('--session')) {
    assert.equal(state.sessionName, 'Synthetic session');
    // Simulate the first saved turn without dispatching any inference.
    const timestamp = new Date().toISOString();
    fs.writeFileSync(file, [
      { type: 'session', id: state.sessionId, cwd, timestamp, version: 3 },
      { type: 'message', id: '12345678', parentId: null, timestamp, message: { role: 'user', content: 'Synthetic fixture', timestamp: Date.now() } }
    ].map(row => JSON.stringify(row) + '\n').join(''), { flag: 'wx', mode: 0o600 });
  } else assert.equal(messages[0].content, 'Synthetic fixture');
}
const invoke = (...args) => sessionMain([...args, '--repo', repo], { home, terminal, note: () => 'Reviewed synthetic note' });
try {
  const first = invoke('new', '--id', 'first', '--name', 'Synthetic session', '--host', 'codex', '--launch');
  assert.equal(first.status, 'saved');
  const moved = invoke('handoff', '--id', 'first', '--host', 'codex', '--to', 'antigravity', '--revision', first.revision, '--reviewed-stdin');
  assert.equal(moved.host, 'antigravity');
  invoke('resume', '--id', 'first', '--host', 'antigravity');
  const fork = invoke('fork', '--id', 'second', '--from', 'first', '--host', 'antigravity', '--launch');
  assert.equal(fork.status, 'saved');
  invoke('handoff', '--id', 'second', '--host', 'antigravity', '--to', 'claude-code', '--revision', fork.revision, '--reviewed-stdin');
  invoke('resume', '--id', 'second', '--host', 'claude-code');
  console.log('Native CLI opened, resumed and forked synthetic sessions across three host labels. No inference.');
} finally { fs.rmSync(home, { recursive: true, force: true }); }
