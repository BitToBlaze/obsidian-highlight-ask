import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const binary = fileURLToPath(new URL('../dist/skill/highlight-qa.cjs', import.meta.url));
const withoutQaMetadata = (source) => source.replace(/^%%hqa:seq:v1:\d+%%\r?\n/gm, '')
  .replace(/%%hqa:(?:ref:)?v1:[A-Za-z\d_-]+%%/g, '');
function testNote(t, source) {
  const vault = mkdtempSync(join(tmpdir(), 'highlight-qa-vault-'));
  const file = join(vault, '阅读 笔记.md');
  writeFileSync(file, source);
  t.after(() => rmSync(vault, { recursive: true, force: true }));
  return {
    file,
    read: () => readFileSync(file, 'utf8'),
    write: (text) => writeFileSync(file, text),
    call(command, input, status = 0) {
      const result = spawnSync(process.execPath, [binary, command, file], {
        encoding: 'utf8', input: input === undefined ? undefined : JSON.stringify(input),
      });
      assert.equal(result.status, status, result.stderr || result.stdout || String(result.error));
      return JSON.parse(result.stdout || result.stderr);
    },
  };
}

test('lists two identical highlights at distinct positions and excludes examples', (t) => {
  const source = [
    '---', 'title: "==🟣属性=="', '---', '# 原文',
    '两处 ==🟣同一句话==。`==🟣示例==`',
    '```md', '%%', '==🟣代码块==', '```',
    '%% 私有 ==🟣批注== %%',
    '| 项目 | 原文 |', '| --- | --- |', '| 回款 | ==🔵同一句话== |',
    '==🔴红色==、==普通==、\\==🟣转义==', '',
  ].join('\n');
  const note = testNote(t, source);
  assert.deepEqual(note.call('list').entries.map(({ text, color, line }) => ({ text, color, line })), [
    { text: '同一句话', color: 'purple', line: 5 },
    { text: '同一句话', color: 'blue', line: 13 },
  ]);
  assert.equal(note.read(), source);
});

test('saves chat answers to the pinned occurrence and preserves the original note', (t) => {
  const note = testNote(t, '段落 ==🟣同文==。\r\n| 表格 | ==🟣同文== |\r\n');
  const { revision } = note.call('list');
  const { entries } = note.call('track', { revision, indexes: [1] });
  const id = entries[1].record.id;
  const before = note.read();
  const confirmed = note.call('confirm', { id, question: '是什么？' });
  assert.equal(confirmed.entries[1].color, 'purple');
  const answer = '正文。\n\n[来源](https://example.com) | %%';
  const saved = note.call('answer', { id, question: '是什么？', answer });
  assert.equal(saved.entries[0].record, null);
  assert.equal(saved.entries[0].color, 'purple');
  assert.equal(saved.entries[1].color, 'blue');
  assert.equal(saved.entries[1].record.answer, answer);
  assert.equal(saved.entries[1].record.number, entries[1].record.number);
  assert.equal(withoutQaMetadata(note.read()), '段落 ==🟣同文==。\r\n| 表格 | ==🔵同文== |\r\n');
  note.call('track', { revision, indexes: [0] }, 1);
  assert.notEqual(note.read(), before);
});

function pin(note, indexes) {
  const { revision } = note.call('list');
  return note.call('track', { revision, indexes }).entries.map(({ record }) => record);
}

test('saving an English answer keeps the handwritten question, Chinese history and card numbers', (t) => {
  const note = testNote(t, '==🟣Delivery== 和 ==🟣付款==。');
  const [first, second] = pin(note, [0, 1]);
  const save = (id, question, answer) => {
    const current = () => note.call('list').entries.find(e => e.record.id === id);
    note.call('confirm', { id, revision: current().revision, question });
    note.call('answer', { id, revision: current().revision, question, answer });
    return current().record;
  };
  const previous = save(first.id, '何时交付？', '**简单理解**\n\n周五交付。');
  const saved = save(second.id, '哪天付款？', '**In simple terms**\n\nPayment is due on Friday.');
  assert.deepEqual(note.call('list').entries.map(e => e.record), [previous, saved]);
  assert.deepEqual([previous.number, saved.number], [first.number, second.number]);
  assert.equal(saved.question, '哪天付款？');
  assert.equal(saved.answer, '**In simple terms**\n\nPayment is due on Friday.');
  assert.equal(withoutQaMetadata(note.read()), '==🔵Delivery== 和 ==🔵付款==。');
});

function followup(quote, question = '') {
  return { id: randomUUID(), revision: randomUUID(), quote, question, answer: '', status: 'pending' };
}

function withFollowups(note, id, followups) {
  changeRecord(note, id, { followups });
}

function changeRecord(note, id, fields) {
  let found = false;
  const updated = note.read().replace(/%%hqa:v1:([A-Za-z\d_-]+)%%/g, (comment, encoded) => {
    const record = JSON.parse(Buffer.from(encoded, 'base64url'));
    if (record.id !== id) return comment;
    found = true;
    const payload = Buffer.from(JSON.stringify({ ...record, ...fields })).toString('base64url');
    return `%%hqa:v1:${payload}%%`;
  });
  assert.ok(found);
  note.write(updated);
}

test('scans ordinary highlights and independent pending follow-ups, then saves one supplement', (t) => {
  const note = testNote(t, '一 ==🟣同文==\n二 ==🔵同文==\n');
  const [first, second] = pin(note, [0, 1]);
  note.call('confirm', { id: second.id, question: '什么时候发货？' });
  const owner = note.call('answer', { id: second.id, question: '什么时候发货？', answer: '一月发货。二月收款。' })
    .entries[1].record;
  const filled = followup('一月发货', '为什么是一月？');
  const blank = followup('二月收款');
  withFollowups(note, owner.id, [filled, blank]);
  const otherNote = testNote(t, '另一篇 ==🟣待处理==\n');
  const scan = note.call('list');
  assert.deepEqual(scan.pending.highlights, [0]);
  assert.deepEqual(scan.pending.followups.map(({ index, id }) => [index, id]), [[1, filled.id], [1, blank.id]]);
  assert.deepEqual(otherNote.call('list').pending.followups, []);
  const link = new URL(scan.entries[1].cardLink);
  assert.equal(link.protocol, 'obsidian:');
  assert.equal(link.searchParams.get('card'), second.id);
  assert.notEqual(link.searchParams.get('card'), first.id);
  assert.equal(link.searchParams.get('path'), note.file);

  const answer = '依据合同。\n\n- 一月完成交付';
  const saved = note.call('answer-followup', {
    id: second.id, followupId: filled.id, revision: scan.pending.followups[0].revision, question: filled.question, answer,
  });
  assert.deepEqual(saved.pending.highlights, [0]);
  assert.deepEqual(saved.pending.followups.map(({ id }) => id), [blank.id]);
  assert.equal(saved.entries[1].record.answer, owner.answer);
  assert.equal(saved.entries[1].record.number, second.number);
  assert.equal(saved.entries[1].record.followups[0].answer, answer);
  assert.equal(saved.entries[1].record.followups[0].status, 'answered');
  assert.deepEqual(saved.entries[1].record.followups[1], blank);
  assert.equal(saved.entries[1].color, 'blue');
});

test('rejects stale and ambiguous follow-up answers after an edit, removal or re-marking', (t) => {
  const note = testNote(t, '一 ==🟣同文==\n二 ==🟣同文==\n');
  const [first, second] = pin(note, [0, 1]);
  const removed = followup('同一引用', '原来的问法？');
  const sibling = followup('隔壁卡片的引用');
  withFollowups(note, first.id, [removed]);
  withFollowups(note, second.id, [sibling]);
  const scanned = note.call('list');
  const input = {
    id: first.id, followupId: removed.id, revision: scanned.pending.followups[0].revision,
    question: '原来的问法？', answer: '迟到的回答。',
  };

  const edited = { ...removed, question: '改过的问法？', revision: randomUUID() };
  withFollowups(note, first.id, [edited]);
  assert.match(note.call('answer-followup', input, 1).error, /来源内容已变化/);
  assert.deepEqual(note.call('list').entries[0].record.followups, [edited]);

  withFollowups(note, first.id, [edited, edited]);
  assert.match(note.call('answer-followup', input, 1).error, /无法唯一定位/);

  const replacement = followup(removed.quote, removed.question);
  withFollowups(note, first.id, [replacement]);
  assert.match(note.call('answer-followup', input, 1).error, /追问已删除/);
  const beforeRemoval = note.call('list');
  const active = beforeRemoval.pending.followups[0];
  note.write(note.read().replace('==🟣同文==', '==🔴同文=='));
  const reconciled = note.call('reconcile');
  assert.deepEqual(reconciled.pending.followups.map(({ id }) => id), [sibling.id]);
  note.write(note.read().replace('==🔴同文==', '==🟣同文=='));
  assert.notEqual(pin(note, [0])[0].id, first.id);
  const current = note.read();
  assert.match(note.call('answer-followup', { ...input, followupId: active.id, revision: active.revision }, 1).error, /高亮已取消/);
  assert.equal(note.read(), current);
});

test('rechecks the source paragraph but allows unrelated edits and sibling answers', (t) => {
  const note = testNote(t, '第一行：适用于欧洲。\n第二行：==🟣发货时间==。\n\n另一段。\n');
  const [owner] = pin(note, [0]);
  const first = followup('一月', '为什么？');
  const second = followup('二月');
  withFollowups(note, owner.id, [first, second]);
  const scan = note.call('list');
  const answer = (pending, question, status = 0) => note.call('answer-followup', {
    id: owner.id, followupId: pending.id, revision: pending.revision, question, answer: '按合同约定。',
  }, status);
  note.write(note.read().replace('欧洲', '亚洲'));
  assert.match(answer(scan.pending.followups[0], first.question, 1).error, /来源内容已变化/);
  const latest = note.call('list');
  note.write(note.read().replace('另一段。', '另一段已编辑。'));
  answer(latest.pending.followups[0], first.question);
  const saved = answer(latest.pending.followups[1], '何时收款？');
  assert.equal(saved.entries[0].color, 'purple');
  assert.deepEqual(saved.pending.followups, []);
  assert.match(note.read(), /另一段已编辑。/);
});

test('keeps the follow-up annotation and links to the card that supplied the quote', (t) => {
  const note = testNote(t, '第一处 ==🔵同文==\n第二处 ==🔵同文==\n');
  const [owner, other] = pin(note, [0, 1]);
  const original = { ...followup('交付', '什么时候交付？'), answer: '一月交付，二月收款。', status: 'answered' };
  const nested = {
    ...followup('二月收款', '为什么分开？'), annotation: '结合合同里的收款条件',
    source: { followupId: original.id, field: 'answer', start: 5, text: '二月收款', digest: createHash('sha256').update(original.answer).digest('hex') },
  };
  withFollowups(note, owner.id, [original, nested]);
  const pending = note.call('list').pending.followups[0];
  const link = new URL(pending.cardLink);
  assert.equal(link.searchParams.get('card'), owner.id);
  assert.equal(link.searchParams.get('source'), original.id);
  assert.equal(link.searchParams.get('followup'), nested.id);
  assert.notEqual(link.searchParams.get('card'), other.id);

  const changed = { ...original, answer: '一月交付，三月收款。' };
  withFollowups(note, owner.id, [changed, nested]);
  const input = { id: owner.id, followupId: nested.id, revision: pending.revision, question: nested.question, answer: '按照合同约定。' };
  assert.match(note.call('answer-followup', input, 1).error, /来源内容已变化/);
  const latest = note.call('list').pending.followups[0];
  const saved = note.call('answer-followup', { ...input, revision: latest.revision });
  assert.equal(saved.entries[0].record.followups[1].annotation, nested.annotation);
  assert.equal(saved.entries[0].record.followups[1].answer, input.answer);
  assert.deepEqual(saved.entries[0].record.followups[0], changed);
});

test('comparison operators cannot steal a highlight in prose or a table, including linked records', (t) => {
  const note = testNote(t, '正文 ==🔵同文==\n\n| 对照 |\n| --- |\n| 表格 ==🔵同文== |\n');
  const [first, second] = pin(note, [0, 1]);
  const parent = followup('第一层');
  const child = { ...followup('第二层'), source: { field: 'answer', followupId: parent.id,
    start: 0, text: '第二层', digest: 'a'.repeat(64) } };
  changeRecord(note, first.id, { question: '问题', answer: '第一层', followups: [{ ...parent, answer: '第二层' }, child],
    annotations: [{ id: randomUUID(), number: 1, created: 1, quote: '同文', annotation: '保留批注' }] });
  const records = note.call('list').entries.map(e => e.record);
  const before = note.read().replaceAll(' %%hqa:ref:', ' a==b ，%%hqa:ref:');
  note.write(before);
  assert.deepEqual(note.call('reconcile').entries.map(e => e.record), records);
  assert.equal(note.read(), before);
  assert.equal(records[1].id, second.id);
});

test('reconcile preserves uncertain records byte for byte and never tracks an ambiguous replacement', (t) => {
  const note = testNote(t, '正文 ==🔵原文==。\n');
  const [{ id }] = pin(note, [0]);
  changeRecord(note, id, { question: '问题', answer: '保留答案', status: 'answered' });
  const saved = note.read();
  for (const text of ['==🔵原\n文==', '==🔵原文=', '==🔵原文', '原文==', '==原文==', '==🔵==',
    '==🔵甲==和==🟣乙==', '==🔵原文==另一段==', '==🔵原文\n==🟣另一个==', '==🔵原文==🟣尾部==']) {
    const broken = saved.replace('==🔵原文==', text);
    note.write(broken);
    const scan = note.call('reconcile');
    assert.equal(note.read(), broken, text);
    assert.deepEqual(scan.entries, [], text);
    note.call('track', { revision: scan.revision, indexes: [0] }, 1);
    note.call('confirm', { id, question: '不可写' }, 1);
    assert.equal(note.read(), broken);
  }
  for (const broken of [saved.replace(/%%hqa:ref:.*?%%/, ''), saved.replace(/%%hqa:v1:.*?%%/, ''),
    saved.replace('%%hqa:v1:', '%%hqa:v1:!'), saved.replace(id, randomUUID()), saved.replace('正文 ', '正文 \x60').replace('。', '\x60。')]) {
    note.write(broken);
    assert.deepEqual(note.call('reconcile').entries, []);
    assert.equal(note.read(), broken);
  }
  note.write(saved);
  assert.equal(note.call('list').entries[0].record.answer, '保留答案');
});

test('a cancelled highlight loses its record and a later answer cannot reach a new occurrence', (t) => {
  const note = testNote(t, '一 ==🟣同文==\n二 ==🟣同文==\n');
  const [first, second] = pin(note, [0, 1]);
  note.call('confirm', { id: first.id, question: '第一处？' });
  note.call('confirm', { id: second.id, question: '第二处？' });
  note.call('answer', { id: second.id, question: '第二处？', answer: '应保留。' });
  note.write(note.read().replace('==🟣同文==', '同文'));
  const cancelled = note.call('reconcile');
  assert.equal(cancelled.entries.length, 1);
  assert.equal(cancelled.entries[0].record.answer, '应保留。');
  assert.match(withoutQaMetadata(note.read()), /^一 同文\n/);

  note.write(note.read().replace('一 同文', '一 ==🟣同文=='));
  const [replacement] = pin(note, [0]);
  assert.notEqual(replacement.id, first.id);
  const before = note.read();
  note.call('answer', { id: first.id, question: '第一处？', answer: '迟到的答案。' }, 1);
  assert.equal(note.read(), before);
});

test('question numbers advance after the newest and last highlights are removed', (t) => {
  const legacy = '> [!info]- Q4｜历史问题\r\n> 旧记录留在正文。\r\n';
  const note = testNote(t, `${legacy}\r\n句子 ==🟣同文==\r\n`);
  const [original] = pin(note, [0]);
  assert.equal(original.number, 5);
  note.call('confirm', { id: original.id, question: '之前的问题' });

  note.write('补充正文。' + note.read().replace('==🟣同文==', '同文'));
  assert.deepEqual(note.call('reconcile').entries, []);
  note.write(note.read().replace('句子 同文', '句子 ==🔵同文=='));
  const [replacement] = pin(note, [0]);
  assert.equal(replacement.number, 6);
  assert.notEqual(replacement.id, original.id);
  const before = note.read();
  note.call('answer', { id: original.id, question: '之前的问题', answer: '迟到的答案' }, 1);
  assert.equal(note.read(), before);

  note.write(note.read().replace('==🔵同文==', '==🔴同文=='));
  assert.deepEqual(note.call('reconcile').entries, []);
  note.write(note.read().replace('==🔴同文==', '==🟣同文=='));
  assert.equal(pin(note, [0])[0].number, 7);
  assert.ok(note.read().startsWith('补充正文。'));
  assert.ok(note.read().includes(legacy));
  assert.equal(note.read().replace(/\r\n/g, '').includes('\n'), false);
  assert.equal(pin(testNote(t, '另一篇 ==🟣同文=='), [0])[0].number, 1);
});

test('changing purple to blue preserves fields, changing to red removes only that record', (t) => {
  const legacy = '> [!info]- Q3｜历史问题\n> 这条保持原样。\n';
  const note = testNote(t, `${legacy}\n==🟣甲==\n==🟣乙==\n`);
  const [first, second] = pin(note, [0, 1]);
  assert.equal(first.number, 4);
  note.call('confirm', { id: first.id, question: '甲？' });
  note.write(note.read().replace('🟣甲', '🔵甲'));
  assert.equal(note.call('reconcile').entries[0].record.id, first.id);
  note.call('answer', { id: first.id, question: '甲？', answer: '回答甲。' });
  note.write(note.read().replace('🔵甲', '🔴甲'));
  const { entries } = note.call('reconcile');
  assert.equal(entries.length, 1);
  assert.equal(entries[0].record.id, second.id);
  assert.ok(note.read().includes(legacy));
  assert.match(note.read(), /==🔴甲==\n/);
});

test('a follow-up keeps the previous answer visible until a replacement is committed', (t) => {
  const note = testNote(t, '==🟣原文==\n');
  const [{ id, number }] = pin(note, [0]);
  note.call('confirm', { id, question: '原问题' });
  note.call('answer', { id, question: '原问题', answer: '原答案' });
  const state = note.call('confirm', { id, question: '追问' }).entries[0].record;
  assert.equal(state.question, '原问题');
  assert.equal(state.answer, '原答案');
  const before = note.read();
  note.call('answer', { id, question: '原问题', answer: '迟到的旧答案' }, 1);
  assert.equal(note.read(), before);
  const updated = note.call('answer', { id, question: '追问', answer: '补充答案' }).entries[0].record;
  assert.equal(updated.number, number);
  assert.equal(updated.answer, '补充答案');
});

test('refuses to write to a duplicated record identifier', (t) => {
  const note = testNote(t, '==🟣复制卡片==\n');
  const [{ id }] = pin(note, [0]);
  note.call('confirm', { id, question: '问题' });
  note.write(note.read().repeat(2));
  const before = note.read();
  note.call('answer', { id, question: '问题', answer: '保持待回答。' }, 1);
  assert.equal(note.read(), before);
});

test('an orphaned record never moves to an adjacent identical highlight', (t) => {
  const mark = '==🟣同词==';
  const note = testNote(t, `${mark}${mark}\n`);
  const [, second] = pin(note, [1]);
  note.call('confirm', { id: second.id, question: '只问第二处。' });
  const saved = note.read();
  const offset = saved.lastIndexOf(mark);
  note.write(saved.slice(0, offset) + saved.slice(offset + mark.length));
  const before = note.read();
  assert.equal(note.call('list').entries[0].record, null);
  note.call('answer', { id: second.id, question: '只问第二处。', answer: '不能写到第一处。' }, 1);
  assert.equal(note.read(), before);
  const reconciled = note.call('reconcile');
  assert.deepEqual(reconciled.entries.map(({ text, record }) => [text, record]), [['同词', null]]);
  assert.equal(withoutQaMetadata(note.read()), `${mark}\n`);
});

test('punctuation after an intact highlight preserves its confirmed record', (t) => {
  const note = testNote(t, '==🟣原文==\n');
  const [{ id }] = pin(note, [0]);
  note.call('confirm', { id, question: '确认的问题' });
  note.write(note.read().replace('原文==', '原文==，'));
  assert.equal(note.call('reconcile').entries[0].record.id, id);
  note.call('answer', { id, question: '确认的问题', answer: '回答。' });
  assert.match(note.read(), /原文==，/);
});

test('ignores highlight delimiters across table cells and code fences inside comments', (t) => {
  const note = testNote(t, '%% hidden\n```\n%%\n==🔵可见==\n\n| 甲 | 乙 |\n| --- | --- |\n| ==🟣打开 | 结束== |\n');
  assert.deepEqual(note.call('list').entries.map(({ text }) => text), ['可见']);
});

test('pins both adjacent occurrences in one operation and refuses an answer after the text changes', (t) => {
  const note = testNote(t, '==🟣邻近一====🟣邻近二==\n');
  const [first, second] = pin(note, [0, 1]);
  assert.notEqual(first.id, second.id);
  note.call('confirm', { id: second.id, question: '原问题' });
  note.write(note.read().replace('邻近二', '修改后的第二处'));
  const before = note.read();
  note.call('answer', { id: second.id, question: '原问题', answer: '过期答案' }, 1);
  assert.equal(note.read(), before);
  assert.equal(note.call('list').entries[1].record.id, second.id);
});

test('concurrent commands either commit independently or return a safe retry', async (t) => {
  const note = testNote(t, '==🟣甲==\n==🟣乙==\n');
  const [first, second] = pin(note, [0, 1]);
  const inputs = [
    { id: first.id, question: '问题甲', answer: '答案甲' },
    { id: second.id, question: '问题乙', answer: '答案乙' },
  ];
  for (const input of inputs) note.call('confirm', input);
  const results = await Promise.all(inputs.map((input) => new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [binary, 'answer', note.file], { stdio: ['pipe', 'ignore', 'pipe'] });
    let error = '';
    child.stderr.setEncoding('utf8').on('data', (chunk) => { error += chunk; });
    child.once('error', reject);
    child.once('close', (status) => resolve({ status, error, input }));
    child.stdin.end(JSON.stringify(input));
  })));
  const beforeRetry = note.call('list').entries;
  assert.ok(results.some(({ status }) => status === 0));
  for (const { status, error, input } of results) {
    const current = beforeRetry.find(({ record }) => record.id === input.id);
    if (status === 0) assert.equal(current.record.answer, input.answer);
    else {
      assert.match(error, /另一项操作正在保存/);
      assert.equal(current.color, 'purple');
      note.call('answer', input);
    }
  }
  assert.deepEqual(note.call('list').entries.map(({ record }) => record.answer), ['答案甲', '答案乙']);
});

test('yellow annotations are independent of pending questions and never consume Q numbers', (t) => {
  const note = testNote(t, '==🟡同文==、==同文==、==🟣同文==');
  const scan = note.call('list');
  assert.deepEqual(scan.entries.map(item => item.color), ['yellow', 'purple']);
  assert.deepEqual(scan.pending, { highlights: [1], followups: [] });
  const [yellow, purple] = pin(note, [0, 1]);
  assert.equal(yellow.number, null);
  assert.equal(yellow.annotations[0].number, 1);
  assert.equal(purple.number, 1);
  note.call('confirm', { id: yellow.id, question: '误写？' }, 1);
  const saved = note.call('list').entries[0].record;
  assert.deepEqual(saved, yellow);
});

test('a question quoting a memo links to the selected words and rejects a stale source', t => {
  const note = testNote(t, '==🟡两个季度==');
  const [{ id, annotations: [memo] }] = pin(note, [0]);
  memo.annotation = '两次到账分别列出';
  const source = { annotationId: memo.id, field: 'annotation', start: 0, text: '两次到账',
    digest: createHash('sha256').update(memo.annotation).digest('hex') };
  note.write(note.read().replace('🟡', '🟣'));
  pin(note, [0]);
  changeRecord(note, id, { source, annotations: [memo] });
  const { entries: [entry] } = note.call('list');
  assert.equal(entry.quote, '两次到账');
  assert.equal(new URL(entry.cardLink).searchParams.get('source'), memo.id);
  const input = { id, question: '哪两次？', revision: entry.revision };
  const original = note.call('confirm', input).entries[0];
  changeRecord(note, id, { annotations: [{ ...memo, annotation: '另一个想法' }] });
  const before = note.read();
  note.call('answer', { ...input, answer: '不应写入' }, 1);
  note.call('confirm', input, 1);
  assert.equal(note.read(), before);
  const updated = note.call('list').entries[0];
  const confirmed = note.call('confirm', { ...input, revision: updated.revision }).entries[0];
  const latest = note.read();
  note.call('answer', { ...input, revision: original.revision, answer: '另一个会话的旧答案' }, 1);
  assert.equal(note.read(), latest);
  note.write('新段落。\n\n' + note.read());
  const saved = note.call('answer', { ...input, revision: confirmed.revision, answer: '首付款和尾款' });
  assert.equal(saved.entries[0].color, 'blue');
  assert.deepEqual(saved.entries[0].record.annotations, updated.record.annotations);
});

test('yellow over a question adds a memo while retaining the Q number, state and followups', t => {
  const note = testNote(t, '==🔵交付==');
  const [first] = pin(note, [0]);
  const child = followup('交付');
  withFollowups(note, first.id, [child]);
  note.write(note.read().replace('🔵', '🟡'));
  const [saved] = pin(note, [0]);
  assert.equal(saved.annotations[0].number, 1);
  assert.equal(saved.number, first.number);
  assert.deepEqual(saved.followups, [child]);
  assert.match(note.read(), /==🔵交付==/);
});
