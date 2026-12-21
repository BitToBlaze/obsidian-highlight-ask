import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { runInNewContext } from 'node:vm';
import { test } from 'node:test';
const require = createRequire(import.meta.url);
const { EditorState, StateEffect, StateField, Transaction } = require('@codemirror/state');
const { EditorView } = require('@codemirror/view');

const toggle = StateEffect.define();
const livePreview = StateField.define({
  create: () => true,
  update: (value, transaction) => transaction.effects.find((effect) => effect.is(toggle))?.value ?? value,
});

function builtEditorExtensions(confirm = () => false, language = 'zh', commands = [], documentLanguage = '') {
  const extensions = [];
  const events = { on() {} };
  class Plugin {
    app = { workspace: { ...events, onLayoutReady() {} }, vault: events };
    registerEditorExtension(extension) { extensions.push(extension); }
    registerView() {}
    registerMarkdownPostProcessor() {}
    registerObsidianProtocolHandler() {}
    addRibbonIcon() {}
    addCommand(command) { commands.push([command.id, command.name]); }
    registerEvent() {}
    register() {}
  }
  const obsidian = { Plugin, ItemView: class {}, editorLivePreviewField: livePreview,
    getLanguage: language === null ? undefined : () => language };
  const module = { exports: {} };
  const bundle = readFileSync(new URL('../dist/obsidian-plugin/main.js', import.meta.url), 'utf8');
  const context = {
    module, window: {}, activeWindow: { confirm }, activeDocument: { documentElement: { lang: documentLanguage } },
    exports: module.exports,
    require: (id) => id === 'obsidian' ? obsidian : require(id),
    document: { documentElement: { lang: documentLanguage }, createElement: () => ({ set innerHTML(value) { this.textContent = value; } }) },
    TextEncoder, TextDecoder, atob, setTimeout, clearTimeout,
    // Each simulated Obsidian instance owns its process listeners.
    process: Object.assign(new EventEmitter(), {
      platform: process.platform, env: process.env, versions: process.versions,
      version: process.version, pid: process.pid, cwd: process.cwd, nextTick: process.nextTick,
    }),
  };
  context.global = context;
  // CommonJS locals (including the Markdown parser's "document") must not replace DOM globals.
  runInNewContext(`(function (exports, require, module) {\n${bundle}\n})(exports, require, module);`, context);
  new module.exports.default().onload();
  return [livePreview, ...extensions];
}

const extensions = builtEditorExtensions();
const id = 'cc2ce8b3-c34f-4a7a-ad05-557bd803ffda';
const anchor = '%%hqa:ref:v1:' + id + '%%';
const record = '%%hqa:v1:' + Buffer.from(JSON.stringify({
  id, number: 3, status: 'pending', annotation: '', question: '', answer: '',
})).toString('base64url') + '%%';
const source = '正文' + anchor + '==🟣逆周期调节==' + record + '。';
const numbering = '%%hqa:seq:v1:3%%';

test('command names follow Obsidian while IDs and stored Markdown stay unchanged', () => {
  const en = [['annotate', 'Add yellow annotation'], ['open', 'Open Highlight Ask']];
  const zh = [['annotate', '添加黄色批注'], ['open', '打开高亮问答']];
  const tw = [['annotate', '新增黃色批註'], ['open', '開啟高亮問答']];
  for (const [language, fallback, expected] of [
    ['zh', 'en', zh], ['zh-CN', 'en', zh], ['zh-TW', 'en', tw], ['zh_Hant', '', tw],
    ['en', 'zh', en], ['de', 'zh', en], [null, 'zh-TW', tw], [null, '', en],
  ]) {
    const commands = [];
    const doc = numbering + '\n' + source;
    const state = EditorState.create({ doc, extensions: builtEditorExtensions(undefined, language, commands, fallback) });
    assert.deepEqual(commands, expected, `language=${language}, document=${fallback}`);
    assert.equal(state.doc.toString(), doc);
    assert.deepEqual(ranges(state), [numbering, anchor, record]);
  }
});

function ranges(state) {
  const found = [];
  for (const decorations of state.facet(EditorView.decorations)) {
    if (typeof decorations === 'function') continue;
    decorations.between(0, state.doc.length, (from, to) => found.push(state.sliceDoc(from, to)));
  }
  return found;
}

test('live preview hides only QA metadata and keeps it hidden when the cursor enters the line', () => {
  const doc = numbering + '\n' + source + '\n普通注释 %%说明%%\n`' + anchor + '`\n```md\n' + numbering + '\n' + source + '\n```';
  let state = EditorState.create({ doc, extensions });
  assert.deepEqual(ranges(state), [numbering, anchor, record]);
  state = state.update({ selection: { anchor: doc.indexOf('逆周期') } }).state;
  assert.deepEqual(ranges(state), [numbering, anchor, record]);
  assert.equal(state.doc.toString(), doc);
  state = state.update({ changes: { from: 0, insert: '补充正文。' } }).state;
  assert.deepEqual(ranges(state), [numbering, anchor, record]);
  assert.equal(state.doc.toString(), '补充正文。' + doc);
});

test('metadata hiding follows document edits and toggling between source mode and live preview', () => {
  let state = EditorState.create({ doc: source, extensions });
  state = state.update({ changes: { from: 0, insert: '新增一段。\n' } }).state;
  assert.deepEqual(ranges(state), [anchor, record]);
  const doc = state.doc.toString();
  state = state.update({ effects: toggle.of(false) }).state;
  assert.deepEqual(ranges(state), []);
  state = state.update({ effects: toggle.of(true) }).state;
  assert.deepEqual(ranges(state), [anchor, record]);
  assert.equal(state.doc.toString(), doc);
});

test('an explicit unhighlight is a single reversible edit, leaving the adjacent identical card untouched', () => {
  const mark = '==🟣逆周期调节==';
  const doc = numbering + '\n' + source + mark;
  const before = EditorState.create({ doc, extensions });
  const from = doc.indexOf(mark);
  const tr = before.update({ changes: { from, to: from + mark.length, insert: '逆周期调节' } });
  assert.equal(tr.newDoc.toString(), numbering + '\n正文逆周期调节。' + mark);
  const undo = tr.state.update({ changes: tr.changes.invert(before.doc), userEvent: 'undo' });
  assert.equal(undo.newDoc.toString(), doc);
  assert.equal(undo.state.update({ changes: tr.changes, userEvent: 'redo' }).newDoc.toString(), tr.newDoc.toString());
  const reloaded = doc.replace(mark, '逆周期调节');
  assert.equal(before.update({ changes: { from: 0, to: doc.length, insert: reloaded } }).newDoc.toString(), reloaded);
  for (const annotations of [Transaction.remote.of(true), Transaction.addToHistory.of(false)]) {
    const remote = before.update({ changes: { from, to: from + mark.length, insert: '逆周期调节' }, annotations });
    assert.equal(remote.newDoc.toString(), doc.replace(mark, '逆周期调节'));
  }
});

test('a color change with adjacent punctuation keeps punctuation and removes only the recolored record', () => {
  const doc = numbering + '\n' + source.replace('调节==', '调节==，').replace('。', '再核对。');
  const state = EditorState.create({ doc, extensions });
  const from = doc.indexOf('🟣');
  const changed = state.update({ changes: { from, to: from + 2, insert: '🔴' } });
  assert.equal(changed.newDoc.toString(), numbering + '\n正文==🔴逆周期调节==，再核对。');
});

test('temporary syntax damage does not prompt for deletion or invalidate a recovered record', () => {
  const extra = JSON.parse(Buffer.from(record.slice(9, -2), 'base64url'));
  extra.annotations = [{ id: 'c75249ef-dd18-484f-aaf5-5c9817088009', number: 4, created: 1, quote: '逆', annotation: '备注' }];
  const doc = source.replace(record, '%%hqa:v1:' + Buffer.from(JSON.stringify(extra)).toString('base64url') + '%%');
  const state = EditorState.create({ doc, extensions: builtEditorExtensions(() => assert.fail('unexpected deletion')) });
  const from = doc.indexOf('==🟣');
  for (const insert of ['==🟣逆周\n期调节==', '==🟣逆周期调节=', '==逆周期调节==', '==🟣甲== ==🔵乙==']) {
    const changed = state.update({ changes: { from, to: doc.indexOf('%%hqa:v1:'), insert } });
    assert.equal(changed.newDoc.toString(), doc.replace('==🟣逆周期调节==', insert));
    assert.equal(changed.state.update({ changes: changed.changes.invert(state.doc) }).newDoc.toString(), doc);
  }
});

test('canceling removal of an annotated question leaves the editor unchanged and its counters hidden', () => {
  const note = { id: 'c75249ef-dd18-484f-aaf5-5c9817088009', number: 4, created: 1, quote: '逆周期调节', annotation: '备忘' };
  const annotated = '%%hqa:v1:' + Buffer.from(JSON.stringify({
    id, number: 3, annotations: [note], status: 'pending', question: '', answer: '', annotation: '',
  })).toString('base64url') + '%%';
  const nseq = '%%hqa:nseq:v1:4%%';
  const doc = nseq + '\n' + source.replace(record, annotated);
  for (const [language, expected] of [
    ['zh', /2 张卡片.*\n.*Q3 问答、N4 批注/],
    ['zh-TW', /2 張卡片.*\n.*Q3 問答、N4 批註/],
    ['en', /Delete these 2 cards\?\nQ3 Q&A, N4 Annotation/],
  ]) for (const approve of [false, true]) {
    let shown;
    const state = EditorState.create({ doc, extensions: builtEditorExtensions(message => { shown = message; return approve; }, language) });
    assert.deepEqual(ranges(state), [nseq, anchor, annotated]);
    const from = doc.indexOf('🟣');
    const result = state.update({ changes: { from, to: from + 2, insert: '🔴' } }).state;
    assert.match(shown, expected);
    assert.equal(result.doc.toString(), approve ? numbering + '\n' + nseq + '\n正文==🔴逆周期调节==。' : doc);
  }
});
