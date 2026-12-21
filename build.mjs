import { build } from 'esbuild';
import { copyFile, mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';

// Obsidian downloads main.js individually, so the notices must travel with the code.
const license = (await readFile('LICENSE', 'utf8')).trim();

async function bundle(options) {
  const { metafile, outputFiles } = await build({ ...options, metafile: true, write: false });
  const inputs = Object.values(metafile.outputs)[0].inputs;
  const packages = new Set();
  for (const path of Object.keys(inputs)) {
    const dir = path.match(/^(?:.*\/)?node_modules\/(?:@[^/]+\/)?[^/]+/)?.[0];
    if (dir) packages.add(dir);
  }

  const notices = new Map();
  for (const dir of [...packages].sort()) {
    const pkg = JSON.parse(await readFile(join(dir, 'package.json'), 'utf8'));
    const files = (await readdir(dir)).filter(name => /^(licen[cs]e|notice)(\.(md|txt))?$/i.test(name)).sort();
    if (!files.some(name => /^licen[cs]e/i.test(name))) throw new Error('缺少许可文件：' + dir);
    const texts = await Promise.all(files.map(name => readFile(join(dir, name), 'utf8')));
    const text = texts.join('\n\n').trim();
    if (!notices.has(text)) notices.set(text, []);
    notices.get(text).push(pkg.name + '@' + pkg.version);
  }

  const sections = [license, 'Third-party licenses'];
  for (const [text, names] of notices) sections.push(names.join('\n') + '\n\n' + text);
  const footer = sections.join('\n\n').replaceAll('*/', '* /');
  await mkdir(dirname(options.outfile), { recursive: true });
  await writeFile(options.outfile, outputFiles[0].text + '\n/*!\n' + footer + '\n*/\n');
}

await Promise.all([
  bundle({ entryPoints: ['src/cli.ts'], outfile: 'dist/skill/highlight-qa.cjs',
    platform: 'node', target: 'node22', format: 'cjs', bundle: true }),
  bundle({ entryPoints: ['src/main.ts'], outfile: 'dist/obsidian-plugin/main.js',
    // proper-lockfile uses synchronous fs methods here. Do not patch Electron's
    // shared fs or process. The standalone CLI retains the upstream defaults.
    alias: { 'graceful-fs': 'node:fs', 'signal-exit': './src/desktop-lock-exit.cts' },
    platform: 'node', target: 'es2022', format: 'cjs', bundle: true, external: ['obsidian', '@codemirror/state', '@codemirror/view'] }),
]);
await mkdir('dist/skill/agents', { recursive: true });
await Promise.all([
  ...['manifest.json', 'styles.css'].map((file) => copyFile(file, `dist/obsidian-plugin/${file}`)),
  ...['SKILL.md', 'agents/openai.yaml'].map((file) => copyFile(`skill/${file}`, `dist/skill/${file}`)),
]);
