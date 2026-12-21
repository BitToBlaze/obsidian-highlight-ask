import { copyFile, mkdir, readFile, stat, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { parseArgs } from 'node:util';

const { values } = parseArgs({ options: { vault: { type: 'string' }, skill: { type: 'string' }, enable: { type: 'boolean' } } });
if (!values.vault && !values.skill) throw new Error('指定 --vault <Obsidian 笔记库> 或 --skill <obsidian-ask 技能目录>。');
if (values.enable && !values.vault) throw new Error('--enable 需要同时指定 --vault。');
const pluginId = 'highlight-ask';
const legacyId = 'obsidian-highlight-qa';
const configDir = values.vault ? join(resolve(values.vault), '.obsidian') : null;
if (configDir && !(await stat(configDir)).isDirectory()) throw new Error('未找到 Obsidian 笔记库配置。');
const skillDir = values.skill ? resolve(values.skill) : null;
const enabledPath = configDir && values.enable ? join(configDir, 'community-plugins.json') : null;
const backup = join('.scratch', 'install-backups', new Date().toISOString().replace(/[:.]/g, '-'));

async function existing(path) {
  try { return await readFile(path); } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    return null;
  }
}

const previousSettings = enabledPath ? await existing(enabledPath) : null;
const enabled = previousSettings ? JSON.parse(previousSettings.toString('utf8').replace(/^\uFEFF/, '')) : [];
if (!Array.isArray(enabled) || !enabled.every((id) => typeof id === 'string')) throw new Error('社区插件配置不是插件名称列表。');

const install = [];
if (configDir) {
  const built = JSON.parse(await readFile(join('dist', 'obsidian-plugin', 'manifest.json'), 'utf8'));
  if (built.id !== pluginId) throw new Error('插件构建与当前 ID 不一致，请先运行 npm run build。');
  const target = join(configDir, 'plugins', pluginId);
  for (const file of ['manifest.json', 'main.js', 'styles.css']) {
    install.push({ artifact: join('dist', 'obsidian-plugin', file), target: join(target, file), backup: join(backup, 'plugin', file) });
  }
}
if (skillDir) {
  for (const file of ['SKILL.md', 'highlight-qa.cjs', 'agents/openai.yaml']) {
    install.push({ artifact: join('dist', 'skill', file), target: join(skillDir, file), backup: join(backup, 'skill', file) });
  }
}

for (const file of install) await stat(file.artifact);
for (const file of install) {
  if (await existing(file.target)) {
    await mkdir(dirname(file.backup), { recursive: true });
    await copyFile(file.target, file.backup);
  }
  await mkdir(dirname(file.target), { recursive: true });
  await copyFile(file.artifact, file.target);
}
if (enabledPath && (!enabled.includes(pluginId) || enabled.includes(legacyId))) {
  if (previousSettings) {
    await mkdir(backup, { recursive: true });
    await writeFile(join(backup, 'community-plugins.json'), previousSettings);
  }
  const latest = await existing(enabledPath);
  if ((latest?.toString() ?? '') !== (previousSettings?.toString() ?? '')) {
    throw new Error('Obsidian 插件列表刚刚更新。插件文件已安装，请重新运行以合并最新列表。');
  }
  // Both versions register the same sidebar and card links. Enable only one.
  const next = enabled.filter(id => id !== legacyId);
  if (!next.includes(pluginId)) next.push(pluginId);
  await writeFile(enabledPath, JSON.stringify(next, null, 2) + '\n');
}
console.log(JSON.stringify({ plugin: configDir ? join(configDir, 'plugins', pluginId) : null, skill: skillDir, enabled: Boolean(enabledPath) }));
