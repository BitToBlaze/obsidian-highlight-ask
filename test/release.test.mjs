import assert from 'node:assert/strict';
import { test } from 'node:test';
import { releasePlan, workflowOutputs } from '../release-plan.mjs';

const manifest = { version: '1.2.3', minAppVersion: '1.14.4' };
const pkg = { version: '1.2.3', skillVersion: '2.0.10' };
const versions = { '1.2.3': '1.14.4' };
const plan = tag => releasePlan(tag, manifest, pkg, versions);

test('plugin release marks Latest and excludes the desktop ZIP from attachments', () => {
  const result = plan('1.2.3');
  assert.deepEqual(result.assets, ['main.js', 'manifest.json', 'styles.css']);
  assert.match(result.command, /^gh release create 1\.2\.3 .* --verify-tag --latest=true .* main\.js manifest\.json styles\.css$/);
  assert.doesNotMatch(result.command, /zip/);
  const outputs = workflowOutputs(result);
  assert.ok(outputs.startsWith('attachments<<EOF\ndist/obsidian-plugin/main.js\ndist/obsidian-plugin/manifest.json\ndist/obsidian-plugin/styles.css\nEOF\n'));
  assert.ok(outputs.includes('subjects<<EOF\nmain.js\nmanifest.json\nstyles.css\nhighlight-ask-1.2.3-desktop.zip\nEOF\n'));
});

test('independent skill release preserves Latest and attests only its ZIP', () => {
  const result = plan('skill-2.0.10');
  assert.deepEqual(result.assets, ['obsidian-ask-2.0.10.zip']);
  assert.equal(result.desktop, null);
  assert.match(result.command, /^gh release create skill-2\.0\.10 .* --verify-tag --latest=false .* obsidian-ask-2\.0\.10\.zip$/);
  const outputs = workflowOutputs(result);
  assert.ok(outputs.startsWith('attachments<<EOF\ndist/obsidian-ask-2.0.10.zip\nEOF\nsubjects<<EOF\nobsidian-ask-2.0.10.zip\nEOF\ndesktop=\n'));
});

test('reject incorrect tags, cross-target versions and inconsistent plugin metadata', () => {
  for (const tag of ['v1.2.3', '2.0.10', 'skill-1.2.3', 'skill-2.0', '1.2.3-beta', '']) {
    assert.throws(() => plan(tag));
  }
  assert.throws(() => releasePlan('1.2.3', manifest, { ...pkg, version: '1.2.2' }, versions));
  assert.throws(() => releasePlan('1.2.3', manifest, pkg, {}));
});
