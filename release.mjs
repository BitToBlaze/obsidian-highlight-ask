import { execFileSync } from 'node:child_process';
import { appendFile, copyFile, mkdir, mkdtemp, readFile, rename, rm } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { releasePlan, workflowOutputs } from './release-plan.mjs';

const plugin = 'dist/obsidian-plugin';
const manifest = JSON.parse(await readFile(join(plugin, 'manifest.json'), 'utf8'));
const pkg = JSON.parse(await readFile('package.json', 'utf8'));
const versions = JSON.parse(await readFile('versions.json', 'utf8'));
// Local packaging produces both installers. A tag build only packages its own target.
const tag = process.argv[2];
const tags = tag === undefined ? [manifest.version, `skill-${pkg.skillVersion}`] : [tag];
const plans = tags.map(value => releasePlan(value, manifest, pkg, versions));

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

async function archiveSkill(skill) {
  // Unpack directly into the user's skills directory without scattering files.
  const files = ['SKILL.md', 'agents/openai.yaml', 'highlight-qa.cjs'];
  for (const file of files) {
    const target = join(stage, 'obsidian-ask', file);
    await mkdir(dirname(target), { recursive: true });
    await copyFile(join('dist/skill', file), target);
  }
  archive(skill, stage, files.map(file => 'obsidian-ask/' + file));
}

try {
  for (const { desktop, assets } of plans) {
    if (desktop) archive(desktop, plugin, assets);
    else await archiveSkill(assets[0]);
  }
  for (const { desktop, assets } of plans) {
    const name = desktop ?? assets[0];
    await rename(join(stage, name), join('dist', name));
    console.log('dist/' + name);
  }
  if (tag && process.env.GITHUB_OUTPUT) {
    await appendFile(process.env.GITHUB_OUTPUT, workflowOutputs(plans[0]));
  }
} finally {
  await rm(stage, { recursive: true, force: true });
}
