import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { runInNewContext } from 'node:vm';

const require = createRequire(import.meta.url);
const bundle = fs.readFileSync(new URL('../dist/obsidian-plugin/main.js', import.meta.url), 'utf8');
const skill = fileURLToPath(new URL('../dist/skill/highlight-qa.cjs', import.meta.url));
const shared = () => [fs.close, fs.closeSync, process.cwd, process.chdir, process.emit, process.reallyExit];

function loadPlugin() {
  const module = { exports: {} };
  const obsidian = {
    Plugin: class {}, ItemView: class {}, MarkdownView: class {}, getLanguage: () => 'en',
    FileSystemAdapter: class { getFullPath(path) { return path; } },
  };
  const context = {
    module, exports: module.exports, process, setTimeout, clearTimeout, TextEncoder, TextDecoder,
    require: id => id === 'obsidian' ? obsidian : require(id),
  };
  context.global = context;
  runInNewContext(bundle, context);
  const plugin = new module.exports.default();
  plugin.app = {
    workspace: { getMostRecentLeaf: () => null, getLeavesOfType: () => [] },
    vault: { adapter: new obsidian.FileSystemAdapter() },
  };
  return plugin;
}

test('reloading the installed bundle leaves shared Node functions and exit listeners untouched', () => {
  const before = shared();
  const listeners = process.rawListeners('exit');
  for (let i = 0; i < 3; i++) {
    loadPlugin();
    assert.deepEqual(shared(), before);
    assert.deepEqual(process.rawListeners('exit'), listeners);
  }
});

test('desktop and Skill exclude each other, release after failures and recover stale locks', async t => {
  const dir = fs.mkdtempSync(join(tmpdir(), 'highlight-ask-lock-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = { path: join(dir, '测试 note.md') };
  const original = '==🟣first==';
  fs.writeFileSync(file.path, original);
  const key = createHash('sha256').update(fs.realpathSync(file.path)).digest('hex').slice(0, 16);
  const lock = join(dir, '.highlight-qa-' + key + '.lock');
  const plugin = loadPlugin();
  const vault = plugin.app.vault;
  vault.getAbstractFileByPath = () => file;
  const cli = command => spawnSync(process.execPath, [skill, command, file.path], { encoding: 'utf8' });
  const listeners = process.rawListeners('exit');
  const before = shared();
  const save = () => plugin.change(file, () => []);
  vault.process = async () => {
    assert.ok(fs.statSync(lock).isDirectory());
    assert.deepEqual(shared(), before);
    assert.equal(process.listenerCount('exit'), listeners.length + 1);
    assert.equal(cli('list').status, 0);
    const busy = cli('reconcile');
    assert.equal(busy.status, 1);
    assert.match(JSON.parse(busy.stderr).error, /另一项操作/);
    throw new Error('simulated save failure');
  };
  await assert.rejects(save(), /simulated save failure/);
  assert.equal(fs.existsSync(lock), false);
  assert.deepEqual(process.rawListeners('exit'), listeners);
  assert.equal(cli('reconcile').status, 0);

  fs.mkdirSync(lock);
  vault.process = async () => original;
  await assert.rejects(save(), /Another operation is saving this note/);
  assert.equal(fs.existsSync(lock), true);
  const past = new Date(Date.now() - 60000);
  fs.utimesSync(lock, past, past);
  assert.equal(await save(), original);
  assert.deepEqual(process.rawListeners('exit'), listeners);
  assert.equal(fs.existsSync(lock), false);
  assert.equal(fs.readFileSync(file.path, 'utf8'), original);
});
