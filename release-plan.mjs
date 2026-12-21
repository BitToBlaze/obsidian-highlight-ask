import assert from 'node:assert/strict';

// The desktop ZIP is for manual installation only. Never attach it to a release.
export function releasePlan(tag, manifest, pkg, versions) {
  const match = /^(skill-)?(\d+\.\d+\.\d+)$/.exec(tag);
  assert.ok(match, 'Expected x.y.z or skill-x.y.z');
  const [, prefix, version] = match;
  const isSkill = Boolean(prefix);
  if (isSkill) {
    assert.equal(version, pkg.skillVersion, 'Check package.json skillVersion');
  } else {
    assert.equal(version, manifest.version, 'Check manifest.json');
    assert.equal(version, pkg.version, 'Check package.json version');
    assert.ok(manifest.minAppVersion && versions[version] === manifest.minAppVersion, 'Check versions.json');
  }

  const assets = isSkill ? [`obsidian-ask-${version}.zip`] : ['main.js', 'manifest.json', 'styles.css'];
  const desktop = isSkill ? null : `highlight-ask-${version}-desktop.zip`;
  const title = isSkill ? 'obsidian-ask' : 'Highlight Ask';
  // Display this command for manual review only. No publishing credentials in CI.
  const command = [
    'gh release create', tag, '--repo BitToBlaze/obsidian-highlight-ask', '--verify-tag',
    `--latest=${!isSkill}`, `--title "${title} ${version}"`, ...assets,
  ].join(' ');
  return { assets, desktop, command };
}

export function workflowOutputs({ assets, desktop, command }) {
  const dir = desktop ? 'dist/obsidian-plugin/' : 'dist/';
  return [
    'attachments<<EOF', ...assets.map(file => dir + file), 'EOF',
    'subjects<<EOF', ...assets, ...(desktop ? [desktop] : []), 'EOF',
    'desktop=' + (desktop ?? ''), 'command=' + command, '',
  ].join('\n');
}
