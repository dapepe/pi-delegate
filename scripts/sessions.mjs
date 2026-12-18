/** Host-only registry for user-operated Pi terminals. Never a delegation transport. */
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { assert, hostLabel, inside, sha256, text } from './lib.mjs';
import { projectRoot, localPath, readLocal, writeLocal, jsonText } from './project-files.mjs';

const HELP = `pi session (project defaults to cwd, override with --repo ROOT)
  new --host HOST --id ID [--name NAME] [--task TASK] [--model PROVIDER/ID] [--launch]
  list
  inspect --id ID [--host HOST]
  open --id ID --host HOST [--preview]
  resume --id ID --host HOST [--preview]
  fork --id NEW_ID --from ID --host HOST [--name NAME] [--launch]
  handoff --id ID --host HOST --to HOST --revision HASH --reviewed-stdin
Hosts: codex, claude-code, antigravity. Use a user terminal to launch Pi.
New and fork reserve IDs. Open starts the reservation. Resume requires a saved conversation.
Handoff reads a reviewed plain-text note from stdin. Inspect with the receiving host to read it.
Native sessions retain private transcripts and use Pi's own provider and billing.`;
const OPTIONS = {
  new: ['name', 'task', 'model', 'launch'], fork: ['from', 'name', 'launch'],
  inspect: [], list: [], resume: ['preview'], open: ['preview'],
  handoff: ['to', 'revision', 'reviewed-stdin']
};
const FLAGS = new Set(['preview', 'launch', 'reviewed-stdin']);
const RESTRICTIONS = ['--no-approve', '--no-tools', '--no-mcp', '--no-extensions', '--no-skills',
  '--no-context-files', '--no-prompt-templates', '--no-themes'];
const validId = id => typeof id === 'string' && /^[a-z0-9](?:[a-z0-9_-]{0,62}[a-z0-9])?$/.test(id);
function label(value) {
  text(value, 'Session name', 120);
  assert(!/^[-@]|[\x00-\x1f\x7f]/.test(value), 'Invalid session name');
  return value;
}
function validate(record, repo, id) {
  assert(record.schema_version === 1 && record.repo === repo && record.id === id && validId(record.task), 'Session identity mismatch');
  assert(record.host && record.origin, 'Missing session host');
  hostLabel(record.host); hostLabel(record.origin); label(record.name);
  assert(record.model === null || (typeof record.model === 'string' && /^[a-zA-Z0-9._-]+\/[a-zA-Z0-9][a-zA-Z0-9._/-]{0,199}$/.test(record.model)
    && !record.model.startsWith('-')), 'Use a provider-qualified model ID without patterns');
  if (record.parent) assert(validId(record.parent.id) && record.parent.id !== id, 'Invalid fork source');
}
function parse(argv) {
  const [command, ...args] = argv, o = {};
  assert(Object.hasOwn(OPTIONS, command), 'Unknown session command; use session help');
  const allowed = ['repo', ...(command === 'list' ? [] : ['id', 'host']), ...OPTIONS[command]];
  while (args.length) {
    const flag = args.shift(), key = flag.slice(2);
    assert(flag.startsWith('--') && allowed.includes(key) && !Object.hasOwn(o, key), 'Unsupported or duplicate session option');
    if (FLAGS.has(key)) o[key] = true;
    else {
      const value = args.shift();
      assert(value && !value.startsWith('--'), `Missing value for ${flag}`);
      o[key] = value;
    }
  }
  if (command !== 'list') assert(validId(o.id), 'Use a lowercase session ID with letters, digits, internal - or _ (max 64)');
  if (!['list', 'inspect'].includes(command)) assert(o.host, '--host required');
  if (o.host) hostLabel(o.host);
  if (command === 'fork') assert(validId(o.from) && o.from !== o.id, 'Use a distinct --from session ID');
  if (command === 'handoff') {
    assert(o.to && o.to !== o.host && o['reviewed-stdin'] && o.revision, 'Handoff requires a different --to host, --revision and --reviewed-stdin');
    hostLabel(o.to);
  }
  return { command, o };
}

function directory(dir, create) {
  if (create) {
    try { fs.mkdirSync(dir, { mode: 0o700 }); } catch (e) { if (e.code !== 'EEXIST') throw e; }
  }
  const stat = fs.lstatSync(dir, { throwIfNoEntry: false });
  if (!stat) return false;
  assert(stat.isDirectory() && stat.uid === process.getuid() && !(stat.mode & 0o077), 'Session directories must be private, owned and unlinked');
  return true;
}
function locked(root, id, action) {
  const lock = path.join(root, id + '.lock');
  try { fs.mkdirSync(lock, { mode: 0o700 }); }
  catch (e) {
    if (e.code === 'EEXIST') throw new Error('Session locked; verify the terminal has exited before manual lock recovery');
    throw e;
  }
  try { return action(); } finally { fs.rmdirSync(lock); }
}

// Read only the bounded first line. No transcript content is returned or indexed.
function transcript(root, repo, id) {
  const dir = localPath(root, id);
  assert(directory(dir, false), 'Missing private transcript directory');
  const matches = fs.readdirSync(dir).filter(name => name.endsWith('_' + id + '.jsonl'));
  assert(matches.length <= 1, 'Ambiguous Pi session files');
  if (!matches.length) return null;
  const file = localPath(dir, matches[0]);
  const fd = fs.openSync(file, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK);
  try {
    const stat = fs.fstatSync(fd);
    assert(stat.isFile() && stat.uid === process.getuid() && stat.nlink === 1, 'Unsafe native session file');
    const buf = Buffer.alloc(16384);
    const count = fs.readSync(fd, buf, 0, buf.length, 0), end = buf.subarray(0, count).indexOf(10);
    assert(end > 0, 'Missing or oversized session header');
    let header;
    try { header = JSON.parse(buf.toString('utf8', 0, end)); } catch { throw new Error('Invalid session header'); }
    assert(header.type === 'session' && header.id === id && header.cwd === repo, 'Native session ID or directory mismatch');
    return { file, stamp: sha256(jsonText([stat.dev, stat.ino, stat.size, stat.mtimeMs, stat.ctimeMs])), updated: stat.mtime.toISOString() };
  } finally { fs.closeSync(fd); }
}
function load(root, repo, id) {
  const rel = id + '.json', raw = readLocal(root, rel, 32768);
  assert(raw, 'No registered session for this project and ID');
  let record;
  try { record = JSON.parse(raw); } catch { throw new Error('Invalid session record'); }
  validate(record, repo, id);
  const saved = transcript(root, repo, id);
  assert(saved || !record.persisted, 'Saved conversation missing; refusing to create a replacement');
  const revision = sha256(jsonText([raw, saved?.stamp ?? null]));
  return { record, rel, raw, saved, revision };
}
function view(root, state, host) {
  const { record: r, saved, revision } = state;
  const command = saved ? 'resume' : 'open';
  const quote = value => "'" + value.replaceAll("'", "'\\''") + "'";
  const runner = fileURLToPath(new URL('./pi.mjs', import.meta.url));
  return { id: r.id, name: r.name, task: r.task, origin: r.origin, host: r.host, repo: r.repo,
    created: r.created, requested_model: r.model, forked_from: r.parent?.id ?? null,
    status: saved ? 'saved' : 'reserved', last_activity: saved?.updated ?? null,
    locked: fs.existsSync(path.join(root, r.id + '.lock')), revision,
    handoff_at: r.handoff?.at ?? null,
    handoff_stale: r.handoff ? r.handoff.stamp !== saved?.stamp : null,
    ...(host === r.host && r.handoff && { reviewed_note: r.handoff.note, from: r.handoff.from }),
    terminal: `node ${quote(runner)} session ${command} --repo ${quote(r.repo)} --id ${r.id} --host ${r.host}` };
}
function reviewedNote() {
  assert(!process.stdin.isTTY, 'Pipe a reviewed summary on stdin');
  const buf = Buffer.alloc(4097);
  let length = 0, n;
  while (length < buf.length && (n = fs.readSync(0, buf, length, buf.length - length, null))) length += n;
  assert(length <= 4096, 'Reviewed note exceeds 4096 bytes');
  const note = new TextDecoder('utf-8', { fatal: true }).decode(buf.subarray(0, length)).trim();
  assert(note && !/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]|-----BEGIN .*PRIVATE KEY|\bBearer\s+\S+|\bsk-[a-zA-Z0-9_-]{12,}/i.test(note), 'Provide a nonempty plain-text note without credentials');
  return note;
}
function launch(repo, args) {
  assert(process.stdin.isTTY && process.stdout.isTTY, 'Pi requires a user terminal. Use --preview for the launch command');
  const cli = (process.env.PATH || '').split(path.delimiter).filter(path.isAbsolute)
    .map(dir => path.join(dir, 'pi')).find(file => fs.existsSync(file));
  assert(cli && !inside(repo, fs.realpathSync(cli)), 'Install Pi CLI on PATH outside the task checkout');
  const version = spawnSync(cli, ['--version'], { encoding: 'utf8', timeout: 5000 });
  assert(version.status === 0 && version.stdout.trim() === '1.10.0', 'Native sessions require the tested Pi CLI 1.10.0');
  // Pi may create new transcript files. Keep them private even with a permissive user umask.
  const mask = process.umask(0o077);
  try {
    const result = spawnSync(cli, args, { cwd: repo, stdio: 'inherit', shell: false });
    if (result.error) throw result.error;
    assert(result.status === 0, `Pi terminal exited with ${result.signal || result.status}`);
  } finally { process.umask(mask); }
}

export function sessionMain(argv, { home = os.homedir(), terminal = launch, note = reviewedNote } = {}) {
  if (!argv.length || (argv.length === 1 && argv[0] === 'help')) return HELP;
  const { command, o } = parse(argv);
  assert(process.platform !== 'win32', 'Native terminal sessions currently require POSIX private storage');
  const repo = projectRoot(o.repo || process.cwd()), base = path.join(fs.realpathSync(home), '.pi-delegate');
  assert(!inside(repo, base) && !inside(base, repo), 'Use a project directory separate from private Pi session storage');
  const root = path.join(base, sha256(repo)), create = ['new', 'fork'].includes(command);
  if (!directory(base, create) || !directory(root, create)) {
    if (command === 'list') return [];
    throw new Error('No registered sessions in this project');
  }
  if (command === 'list') return fs.readdirSync(root).sort().filter(f => f.endsWith('.json') && validId(f.slice(0, -5)))
    .map(f => view(root, load(root, repo, f.slice(0, -5))));
  if (command === 'inspect') return view(root, load(root, repo, o.id), o.host);
  const run = () => {
    if (create) {
      const source = o.from ? load(root, repo, o.from) : null;
      if (source) assert(source.saved && source.record.host === o.host, 'Fork requires a saved session from the current host');
      const record = { schema_version: 1, repo, id: o.id, origin: o.host, host: o.host,
        task: o.task || source?.record.task || o.id, name: o.name || o.id, model: o.model || source?.record.model || null,
        created: new Date().toISOString(), parent: source ? { id: o.from, stamp: source.saved.stamp } : null };
      validate(record, repo, o.id);
      assert(!fs.existsSync(path.join(root, o.id + '.json')), 'Session ID already registered');
      fs.mkdirSync(path.join(root, o.id), { mode: 0o700 });
      writeLocal(root, o.id + '.json', jsonText(record), null);
      if (!o.launch) return;
    }
    const state = load(root, repo, o.id), { record, saved } = state;
    assert(record.host === o.host, 'Use the current host or request a reviewed handoff');
    if (command === 'handoff') {
      assert(saved && state.revision === o.revision, 'Missing conversation or stale revision; inspect again');
      const summary = note();
      assert(load(root, repo, o.id).revision === o.revision, 'Session changed while reading handoff');
      record.handoff = { from: o.host, at: new Date().toISOString(), stamp: saved.stamp, note: summary };
      record.host = o.to;
      writeLocal(root, state.rel, jsonText(record), sha256(state.raw));
      return;
    }
    if (command === 'resume') assert(saved, 'No saved conversation; open the reservation and send a first message');
    const args = [...RESTRICTIONS, '--session-dir', path.join(root, o.id)];
    if (saved) args.push('--session', saved.file);
    else {
      args.push('--session-id', o.id, '--name', record.name);
      if (record.model && !record.parent) args.push('--model', record.model);
    }
    if (o.preview) return;
    if (!saved && record.parent) {
      const startFork = () => {
        const parent = load(root, repo, record.parent.id);
        assert(parent.record.host === o.host && parent.saved?.stamp === record.parent.stamp, 'Fork source changed; review and reserve a new fork');
        terminal(repo, [...args, '--fork', parent.saved.file]);
      };
      return o.from ? startFork() : locked(root, record.parent.id, startFork);
    }
    terminal(repo, args);
  };
  const operate = () => locked(root, o.id, () => {
    run();
    if (o.preview) return;
    const { record, saved, raw, rel } = load(root, repo, o.id);
    if (saved && !record.persisted) writeLocal(root, rel, jsonText({ ...record, persisted: true }), sha256(raw));
  });
  if (o.from) locked(root, o.from, operate);
  else operate();
  return view(root, load(root, repo, o.id));
}
