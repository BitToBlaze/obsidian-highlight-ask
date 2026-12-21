import { execFileSync } from 'node:child_process';
import { copyFile, mkdir, mkdtemp, readFile, rename, rm } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';

const plugin = 'dist/obsidian-plugin';
const { version } = JSON.parse(await readFile(join(plugin, 'manifest.json'), 'utf8'));
if (!/^\d+\.\d+\.\d+$/.test(version)) throw new Error('插件版本应为 x.y.z');

// Start with fresh archives so removed files cannot survive a rebuild.
const stage = await mkdtemp('dist/.package-');
function archive(name, cwd, files) {
  const target = resolve(stage, name);
  if (process.platform === 'win32') {
    execFileSync('tar.exe', ['-a', '-cf', target, ...files], { cwd });
  } else {
    execFileSync('zip', ['-Xq', target, ...files], { cwd });
  }
}

try {
  const desktop = `highlight-ask-${version}-desktop.zip`;
  const skill = `obsidian-ask-${version}.zip`;
  archive(desktop, plugin, ['main.js', 'manifest.json', 'styles.css']);

  // Unpack directly into the user's skills directory without scattering files.
  const files = ['SKILL.md', 'agents/openai.yaml', 'highlight-qa.cjs'];
  for (const file of files) {
    const target = join(stage, 'obsidian-ask', file);
    await mkdir(dirname(target), { recursive: true });
    await copyFile(join('dist/skill', file), target);
  }
  archive(skill, stage, files.map(file => 'obsidian-ask/' + file));
  for (const name of [desktop, skill]) {
    await rename(join(stage, name), join('dist', name));
    console.log('dist/' + name);
  }
} finally {
  await rm(stage, { recursive: true, force: true });
}
