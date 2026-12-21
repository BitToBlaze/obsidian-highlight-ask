import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

test('desktop and skill bundles carry project and dependency licenses', () => {
  const read = path => readFileSync(new URL('../' + path, import.meta.url), 'utf8').trim();
  for (const file of ['dist/obsidian-plugin/main.js', 'dist/skill/highlight-qa.cjs']) {
    const code = read(file);
    assert.ok(code.includes(read('LICENSE')), file);
    assert.ok(code.includes(read('node_modules/proper-lockfile/LICENSE')));
    for (const license of ['graceful-fs/LICENSE', 'signal-exit/LICENSE.txt']) {
      assert.equal(code.includes(read('node_modules/' + license)), file.endsWith('.cjs'), file + ' ' + license);
    }
  }
});

test('the skill installs and scans a standalone Markdown file without the plugin', t => {
  const dir = mkdtempSync(join(tmpdir(), 'obsidian-ask-skill-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  cpSync(new URL('../dist/skill/', import.meta.url), join(dir, 'dist', 'skill'), { recursive: true });
  const script = fileURLToPath(new URL('../install-local.mjs', import.meta.url));
  const skill = join(dir, 'skills', 'obsidian-ask');
  execFileSync(process.execPath, [script, '--skill', skill], { cwd: dir });
  assert.match(readFileSync(join(skill, 'SKILL.md'), 'utf8'), /^name: obsidian-ask\s*$/m);
  assert.match(readFileSync(join(skill, 'agents', 'openai.yaml'), 'utf8'), /\$obsidian-ask/);
  const note = join(dir, '独立 试用.md');
  const source = '==🟡只做批注== 和 ==🟣需要答疑==';
  writeFileSync(note, source);
  const result = JSON.parse(execFileSync(process.execPath, [join(skill, 'highlight-qa.cjs'), 'list', note], { cwd: dir }));
  assert.deepEqual(result.pending, { highlights: [1], followups: [] });
  assert.equal(readFileSync(note, 'utf8'), source);
});

test('local upgrade switches plugin IDs only with --enable and keeps the original settings backup', t => {
  const dir = mkdtempSync(join(tmpdir(), 'highlight-ask-install-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const vault = join(dir, 'vault');
  const config = join(vault, '.obsidian');
  const settings = join(config, 'community-plugins.json');
  const original = '["other","obsidian-highlight-qa"]';
  mkdirSync(config, { recursive: true });
  writeFileSync(settings, original);
  cpSync(new URL('../dist/obsidian-plugin/', import.meta.url), join(dir, 'dist', 'obsidian-plugin'), { recursive: true });
  const script = fileURLToPath(new URL('../install-local.mjs', import.meta.url));
  const install = (...args) => execFileSync(process.execPath, [script, '--vault', vault, ...args], { cwd: dir });
  install();
  assert.equal(readFileSync(settings, 'utf8'), original);
  const manifest = JSON.parse(readFileSync(join(config, 'plugins', 'highlight-ask', 'manifest.json'), 'utf8'));
  assert.equal(manifest.id, 'highlight-ask');
  assert.equal(manifest.name, 'Highlight Ask');
  install('--enable');
  const backups = join(dir, '.scratch', 'install-backups');
  assert.equal(readFileSync(join(backups, readdirSync(backups)[0], 'community-plugins.json'), 'utf8'), original);
  install('--enable');
  assert.deepEqual(JSON.parse(readFileSync(settings, 'utf8')), ['other', 'highlight-ask']);
});
