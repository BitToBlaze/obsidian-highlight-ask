import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { runInNewContext } from 'node:vm';
import { buildSync } from 'esbuild';

const compiled = buildSync({
  stdin: {
    contents: "export { bodyClickHandler, liveEntry, readingEntry } from './src/body-navigation'; export { parseNote } from './src/note';",
    resolveDir: fileURLToPath(new URL('..', import.meta.url)),
  },
  bundle: true, platform: 'node', format: 'cjs', write: false,
  external: ['@codemirror/view'],
}).outputFiles[0].text;
const module = { exports: {} };
runInNewContext(compiled, {
  module, exports: module.exports, require: createRequire(import.meta.url), TextEncoder, TextDecoder, atob,
  window: { setTimeout: (...args) => setTimeout(...args), clearTimeout: (...args) => clearTimeout(...args) },
});
const { bodyClickHandler, liveEntry, parseNote, readingEntry } = module.exports;

function renderedMark(textContent, color = null, embedded = false) {
  return { textContent, getAttribute: () => color, closest: () => embedded ? {} : null };
}

test('reading view locates the second same-color, same-line highlight by position', () => {
  const source = '# 笔记\n\n前段 ==🟣交付==。\n\n第一处 ==🟣交付==，第二处 ==🟣交付==。';
  const { entries } = parseNote(source);
  const first = renderedMark('交付', 'purple');
  const second = renderedMark('交付', 'purple');
  const section = { querySelectorAll: () => [renderedMark('黄色高亮'), first, renderedMark('交付', 'purple', true), second] };
  const info = { text: source, lineStart: 4, lineEnd: 4 };

  assert.equal(readingEntry(section, second, info, source, entries)?.start, source.lastIndexOf('==🟣'));
  assert.equal(readingEntry(section, first, info, source, entries)?.start, source.indexOf('==🟣', source.indexOf('第一处')));
});

test('reading view declines a stale section and mismatched rendered order', () => {
  const source = '==🟣**交付**==，==🟣**回款**==。';
  const { entries } = parseNote(source);
  const first = renderedMark('🟣交付');
  const second = renderedMark('🟣回款');
  const section = { querySelectorAll: () => [first, second] };
  const bounds = { lineStart: 0, lineEnd: 0 };

  assert.equal(readingEntry(section, first, { ...bounds, text: source }, source, entries)?.start, 0);
  assert.equal(readingEntry(section, first, { ...bounds, text: '旧版' }, source, entries), undefined);
  assert.equal(readingEntry({ querySelectorAll: () => [second, first] }, first, { ...bounds, text: source }, source, entries), undefined);
});

test('live preview distinguishes matching text in separate table cells and inside the active cell', () => {
  const source = '| ==🟣交付== | 标题 |\n| --- | --- |\n| ==🟣交付== | ==🟣交付== 与 ==🟣交付== |';
  const { entries } = parseNote(source);
  const marks = [renderedMark('交付', 'purple'), renderedMark('交付', 'purple')];
  const table = { position: 0, row: 1, column: 1 };
  const activeCell = '==🟣交付== 与 ==🟣交付==';
  const expected = source.lastIndexOf('==🟣');

  assert.equal(liveEntry({ ...table, cell: { marks, mark: marks[1] } }, entries)?.start, expected);
  assert.equal(liveEntry({ ...table, cell: { source: activeCell, offset: activeCell.lastIndexOf('交付') } }, entries)?.start, expected);
  assert.equal(liveEntry({ ...table, cell: { source: activeCell.replaceAll('交付', '旧文'), offset: activeCell.lastIndexOf('交付') } }, entries), undefined);
  assert.equal(liveEntry({ ...table, position: source.length, cell: { marks, mark: marks[1] } }, entries), undefined);
});

test('a single click with no text selected opens the card after the double-click window', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const clicks = bodyClickHandler((error) => { throw error; });
  const target = { ownerDocument: { getSelection: () => ({ isCollapsed: true }) }, closest: () => null };
  const opened = [];
  clicks.enqueue({ target, detail: 1, button: 0 }, async (isLatest) => { if (isLatest()) opened.push('blue card'); });

  t.mock.timers.tick(499);
  assert.deepEqual(opened, []);
  t.mock.timers.tick(1);
  assert.deepEqual(opened, ['blue card']);
});

test('a double-click or a selection made before the timer ends leaves the sidebar alone', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const clicks = bodyClickHandler((error) => { throw error; });
  const selection = { isCollapsed: true };
  const target = { ownerDocument: { getSelection: () => selection }, closest: () => null };
  const opened = [];
  const locate = async () => { opened.push('blue card'); };
  clicks.enqueue({ target, detail: 1, button: 0 }, locate);
  t.mock.timers.tick(150);
  clicks.enqueue({ target, detail: 2, button: 0 }, locate);
  t.mock.timers.tick(500);
  assert.deepEqual(opened, []);

  clicks.enqueue({ target, detail: 1, button: 0 }, locate);
  selection.isCollapsed = false;
  t.mock.timers.tick(500);
  assert.deepEqual(opened, []);
});

test('links, modifiers and an existing selection do not start sidebar navigation', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const clicks = bodyClickHandler((error) => { throw error; });
  const selection = { isCollapsed: true };
  const target = { ownerDocument: { getSelection: () => selection }, closest: () => null };
  let opened = 0;
  const click = (options) => {
    clicks.enqueue({ target, detail: 1, button: 0, ...options }, async () => { opened++; });
    selection.isCollapsed = true;
    t.mock.timers.tick(500);
    assert.equal(opened, 0);
  };
  for (const key of ['shiftKey', 'ctrlKey', 'metaKey', 'altKey']) click({ [key]: true });
  selection.isCollapsed = false;
  click({});
  target.closest = selector => selector.split(', ').includes('a') ? target : null;
  click({});
});

test('reading view distinguishes a yellow annotation and a blue question with identical text', () => {
  const source = '==🟡交付==，==🔵交付==。';
  const { entries } = parseNote(source);
  const marks = [renderedMark('🟡交付'), renderedMark('交付', 'blue')];
  for (const [i, mark] of marks.entries()) {
    assert.equal(readingEntry({querySelectorAll: () => marks}, mark,
      {text: source, lineStart: 0, lineEnd: 0}, source, entries), entries[i]);
  }
});
