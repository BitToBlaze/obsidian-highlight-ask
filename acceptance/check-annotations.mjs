// Default to temporary copies. --live requires an explicitly prepared, disposable desktop fixture.
import { strict as assert } from 'node:assert';
import { mkdtempSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { basename, join } from 'node:path';
import { tmpdir } from 'node:os';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const vault = process.argv[2];
assert.ok(basename(vault).startsWith('hqa-check-'));
assert.ok(readFileSync(join(vault, 'fixture-only.txt'), 'utf8').trim());
const live = process.argv[3] === '--live';
const dir = mkdtempSync(join(tmpdir(), 'hqa-check-'));
const file = join(live ? vault : dir, '例子.md');
const cli = fileURLToPath(new URL('../dist/skill/highlight-qa.cjs', import.meta.url));
const call = (command, input) => JSON.parse(execFileSync(process.execPath, [cli, command, file], {
  input: JSON.stringify(input), encoding: 'utf8', stdio: 'pipe',
}));
try {
  const after = readFileSync(join(vault, '例子.md'), 'utf8');
  if (live) {
    assert.ok(readFileSync(join(vault, 'live-check.txt'), 'utf8').trim());
    assert.equal(after, readFileSync(join(vault, 'before-delete.txt'), 'utf8'));
  } else {
    const results = JSON.parse(readFileSync(join(vault, 'result.json'), 'utf8'));
    assert.ok(results.at(-1).startsWith('删除批注、问答'), JSON.stringify(results));
    writeFileSync(file, after);
    assert.deepEqual(call('list').pending, { highlights: [], followups: [] });
    writeFileSync(file, readFileSync(join(vault, 'before-delete.txt')));
  }
  const { entries, pending } = call('list');
  assert.deepEqual(pending.highlights, [0]);
  assert.equal(pending.followups.length, 1);
  const [entry, blue] = entries;
  assert.equal(entry.quote, '两次到账分别列出');
  assert.equal(entry.record.question, '哪两次？');
  assert.equal(new URL(entry.cardLink).searchParams.get('source'), entry.record.annotations[0].id);
  const input = { id: entry.record.id, question: entry.record.question, revision: entry.revision };
  const confirmation = call('confirm', input);
  input.revision = confirmation.entries[0].revision;
  const answer = '简单理解，批注指的是首付款到账和尾款到账。';
  const saved = call('answer', { ...input, answer });
  assert.equal(saved.entries[0].color, 'blue');
  assert.equal(saved.entries[0].record.answer, answer);
  assert.deepEqual(saved.entries[0].record.annotations, entry.record.annotations);
  assert.deepEqual(saved.entries[1].record, blue.record);
  assert.deepEqual(saved.pending.followups, pending.followups);
  assert.deepEqual(call('list').pending.highlights, []);
  if (!live) {
    writeFileSync(file, after);
    assert.throws(() => call('answer', { ...input, answer }));
    assert.equal(readFileSync(file, 'utf8'), after);
  }
  console.log('选文与来源匹配，仅写回首问。');
} finally {
  rmSync(dir, { recursive: true });
}
