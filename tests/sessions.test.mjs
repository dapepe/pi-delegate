/** Synthetic session headers and terminal doubles only. No user sessions or inference. */
import nodeTest from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import fs from 'node:fs';
import os from 'node:os';
import { sessionMain } from '../scripts/sessions.mjs';
import { sha256 } from '../scripts/lib.mjs';

const test = (title, body) => nodeTest(title, { skip: process.platform === 'win32' }, body);
function fixture(t) {
  const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'pi-sessions-')));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const repo = path.join(home, "demo's checkout");
  fs.mkdirSync(repo);
  const root = path.join(home, '.pi-delegate', sha256(repo));
  const calls = [];
  const terminal = (cwd, args) => {
    assert.equal(cwd, repo);
    calls.push(args);
    const value = flag => args[args.indexOf(flag) + 1];
    if (args.includes('--session')) return;
    const id = value('--session-id');
    const header = { type: 'session', id, cwd };
    fs.writeFileSync(path.join(value('--session-dir'), 'synthetic_' + id + '.jsonl'),
      JSON.stringify(header) + '\nPRIVATE_TRANSCRIPT\n', { mode: 0o600 });
  };
  const run = (args, opts = {}) => sessionMain([...args, '--repo', repo], { home, terminal, ...opts });
  const start = ['new', '--host', 'codex', '--id', 'test-1'];
  const inspect = ['inspect', '--id', 'test-1'];
  const open = ['open', '--host', 'codex', '--id', 'test-1'];
  return { run, home, root, calls, repo, start, inspect, open, file: path.join(root, 'test-1/synthetic_test-1.jsonl') };
}
test('reservation is local, terminal uses fixed restrictions, resume requires an exact saved session', t => {
  const { run, calls, start, inspect, open, file, repo } = fixture(t);
  assert.deepEqual(run(['list']), []);
  assert.equal(run([...start, '--name', 'UI review', '--model', 'test/model']).status, 'reserved');
  assert.throws(() => run(start), /already registered/);
  const resume = ['resume', ...open.slice(1)];
  assert.throws(() => run(resume), /No saved/);
  assert.match(run([...open, '--preview']).terminal, /session open/);
  assert.equal(calls.length, 0);
  assert.equal(run(open).status, 'saved');
  const result = run(resume);
  assert.match(result.terminal, /session resume/);
  assert.ok(calls[0].includes('test/model'));
  assert.ok(!calls[1].includes('--model'));
  assert.deepEqual(calls[1].slice(-2), ['--session', file]);
  for (const args of calls) for (const flag of ['--no-tools', '--no-extensions', '--no-skills', '--no-context-files', '--no-approve', '--no-mcp']) assert.ok(args.includes(flag));
  assert.doesNotMatch(JSON.stringify(run(inspect)), /PRIVATE_TRANSCRIPT/);
  assert.deepEqual(fs.readdirSync(repo), []);
  fs.unlinkSync(file);
  assert.throws(() => run(open), /missing/);
});
test('reviewed handoff changes the designated host, detects transcript drift, and never injects note into Pi', t => {
  const { run, start, inspect, open, calls, file } = fixture(t);
  const first = run([...start, '--launch']);
  const handoff = ['handoff', ...open.slice(1), '--to', 'antigravity', '--reviewed-stdin', '--revision'];
  const opts = { note: () => 'Synthetic reviewed note' };
  fs.appendFileSync(file, 'change\n');
  assert.throws(() => run([...handoff, first.revision], opts), /stale/);
  const next = run([...handoff, run(inspect).revision], opts);
  assert.equal(next.host, 'antigravity');
  assert.equal(next.handoff_stale, false);
  assert.throws(() => run(open), /current host/);
  assert.doesNotMatch(JSON.stringify([run(inspect), run(['list']), next]), /Synthetic reviewed/);
  assert.equal(run([...inspect, '--host', 'antigravity']).reviewed_note, opts.note());
  run(['resume', '--id', first.id, '--host', next.host]);
  assert.doesNotMatch(JSON.stringify(calls), /Synthetic reviewed/);
  fs.appendFileSync(file, 'later\n');
  assert.equal(run(inspect).handoff_stale, true);
  assert.equal(run(['handoff', '--id', first.id, '--host', next.host, '--to', 'claude-code', '--reviewed-stdin', '--revision', run(inspect).revision], opts).host, 'claude-code');
});
test('fork uses native fork once and refuses a changed parent before launch', t => {
  const { run, start, calls, file } = fixture(t);
  run([...start, '--launch']);
  const fork = ['fork', '--from', 'test-1', '--host', 'codex', '--id'];
  assert.equal(run([...fork, 'alternative', '--launch']).forked_from, 'test-1');
  assert.deepEqual(calls.at(-1).slice(-2), ['--fork', file]);
  run(['resume', '--host', 'codex', '--id', 'alternative']);
  assert.ok(!calls.at(-1).includes('--fork'));
  run([...fork, 'next']);
  fs.appendFileSync(file, 'changed\n');
  assert.throws(() => run(['open', '--id', 'next', '--host', 'codex']), /source changed/);
});
test('unsafe options, conflicting writers, wrong directory and linked files fail closed', t => {
  const { run, start, open, inspect, root, file } = fixture(t);
  for (const args of [['new', '--id', '../x', '--host', 'codex'], [...start, '--tools', 'bash'], [...start, '--id', 'again'], [...start, '--name', '--flag'], [...start, '--model', '*'], ['new', '--id', 'safe', '--host', 'worker']]) assert.throws(() => run(args));
  run(start);
  assert.throws(() => run(open, { terminal: () => run(open) }), /locked/);
  run(open);
  fs.writeFileSync(file, JSON.stringify({ type: 'session', id: 'test-1', cwd: root }) + '\n');
  assert.throws(() => run(inspect), /mismatch/);
  fs.unlinkSync(file); fs.symlinkSync(path.join(root, 'test-1.json'), file);
  assert.throws(() => run(inspect), /symlink/);
  assert.throws(() => run(['inspect', '--id', 'test-1', '--repo', 'other']), /duplicate/);
});
