import { editorLivePreviewField, FileSystemAdapter, MarkdownRenderChild, MarkdownView, Notice, Plugin, TFile } from 'obsidian';
import type { Editor, MarkdownPostProcessorContext, ObsidianProtocolData, WorkspaceLeaf } from 'obsidian';
import { bodyClickHandler, inEmbed, liveBodyClicks, liveEntry, readingEntry, renderedHighlightColor } from './body-navigation';
import { EditorView } from '@codemirror/view';
import { EditorState } from '@codemirror/state';
import { annotationById, highestQuestionNumber, newAnnotation, nextAnnotationNumber, retainAnnotationNumber, sourceId, sourceValue } from './note';
import { applyEdits, assignQuestionNumbers, cardAction, entryById, followupById, isRecordId, newFollowup, newRecord, parseNote, retainQuestionNumber, updateFields, writeRecord } from './note';
import type { Annotation, Edit, Entry, Fields, Followup, Note, QuoteSource, Record as HighlightRecord } from './note';
import { HighlightView, report, viewType } from './view';
import { applyMetadataEdits, filterCancellation, metadataHiding, noteForEditor } from './editor';
import { isNoteLocked, lockDesktopNote } from './note-lock';
import { ui } from './i18n';

export type Snapshot = { file: TFile; source: string; note: Note };
export type Target = { snapshot: Snapshot; entry: Entry };

class NoteChanged extends Error {
  constructor(message = ui.noteChanged) { super(message); }
}

const equalText = (left: string | null, right: string) => left !== null && left.replace(/\r\n/g, '\n') === right.replace(/\r\n/g, '\n');

function approveDeletion(records: HighlightRecord[], includeNotes: boolean) {
  const labels = records.flatMap(record => [
    ...(record.number ? ['Q' + record.number + ' ' + ui.qa] : []),
    ...(record.followups ?? []).map(() => 'Q' + record.number + ' ' + ui.followup),
    ...(includeNotes ? (record.annotations ?? []).map(item => 'N' + item.number + ' ' + ui.annotation) : []),
  ]);
  // The editor filter must decide synchronously, including in pop-out windows.
  return labels.length < 2 || activeWindow.confirm(ui.confirmDelete(labels));
}

export default class HighlightAskPlugin extends Plugin {
  private refreshNumber = 0;
  private refreshTimer: number | undefined;
  private bodyClick = bodyClickHandler(report);
  private openTimer: number | undefined;
  private writing = new Set<TFile>();
  private newMemo = new WeakMap<TFile, string>();

  onload() {
    this.registerEditorExtension(metadataHiding(editorLivePreviewField));
    this.registerEditorExtension(EditorState.transactionFilter.of(transaction => {
      if (!transaction.docChanged || (this.writing.size && this.writing.has(this.currentFile()!))) return transaction;
      return filterCancellation(transaction, records => approveDeletion(records, true));
    }));
    // A highlighter may replace the same yellow marker, leaving no difference in the saved text.
    this.registerEditorExtension(EditorView.updateListener.of(update => {
      if (!update.docChanged || update.transactions.some(t => t.isUserEvent('undo') || t.isUserEvent('redo'))) return;
      const replacements: number[] = [];
      update.changes.iterChanges((a, b, from, _to, insert) => {
        const text = insert.toString();
        if (!text.includes('🟡') || text !== update.startState.doc.sliceString(a, b)) return;
        if (/^🟡\uFE0F?$/u.test(text)) replacements.push(from);
        else if (/^==🟡[^\n]+==$/u.test(text)) replacements.push(from + 2);
      });
      if (!replacements.length) return;
      const view = this.currentMarkdownView();
      const file = view?.file;
      if (!file || this.writing.has(file) || !view.containerEl.contains(update.view.dom)) return;
      const source = update.state.doc.toString();
      if (source !== view.editor.getValue()) return;
      const note = parseNote(source);
      const entry = note.entries.find(e => replacements.includes(e.start + 2) && e.color === 'yellow'
        && e.stored?.record.annotations?.length);
      if (entry) queueMicrotask(() => {
        if (file !== this.currentFile()) return;
        void this.capture({ snapshot: { source, note, file }, entry }, 'annotation').then(async id => {
          if (file === this.currentFile()) await (await this.open()).editCreated(id);
        }).catch(report);
      });
    }));
    this.addCommand({ id: 'annotate', name: ui.addYellow, editorCallback: (editor, ctx) => {
      if (ctx.file) void this.annotate(editor, ctx.file).catch(report);
    } });
    this.registerView(viewType, (leaf) => new HighlightView(leaf, this));
    this.registerMarkdownPostProcessor((section, context) => this.watchReadingHighlights(section, context));
    this.registerEditorExtension(liveBodyClicks(editorLivePreviewField, (event, editor, hit, target) => {
      const view = this.currentMarkdownView();
      const file = view?.file;
      if (!view || !file || !view.containerEl.contains(editor.dom)) return;
      const document = editor.state.doc;
      // Embedded editors, including an active table cell, have their own document and offsets.
      if (document.toString() !== view.editor.getValue()) return;
      this.bodyClick.enqueue(event, async (isLatest) => {
        const isEditing = () => isLatest()
          && this.currentMarkdownView() === view && view.file === file && view.getMode() === 'source'
          && editor.state.doc === document && !!editor.state.field(editorLivePreviewField, false);
        if (!isEditing()) return;
        const source = document.toString();
        const note = parseNote(source);
        const entry = liveEntry(hit, note.entries);
        if (!entry && 'offset' in hit) return;
        const active = editor.dom.ownerDocument.activeElement as HTMLElement | null;
        const focus = active && editor.dom.contains(active) ? active : editor.contentDOM;
        await this.revealBodyCard({ file, source, note }, entry, focus, isEditing, isLatest);
      }, target);
    }));
    this.addRibbonIcon('highlighter', ui.open, () => void this.open().catch(report));
    this.addCommand({ id: 'open', name: ui.open, callback: () => void this.open().catch(report) });
    const workspace = this.app.workspace;
    this.registerObsidianProtocolHandler(cardAction, (params) => {
      workspace.onLayoutReady(() => void this.openSourceCard(params).catch(report));
    });
    this.registerEvent(workspace.on('active-leaf-change', () => this.scheduleRefresh()));
    this.registerEvent(workspace.on('layout-change', () => this.scheduleRefresh()));
    this.registerEvent(workspace.on('file-open', () => this.scheduleRefresh()));
    this.registerEvent(workspace.on('editor-change', (editor, info) => {
      if (info.file) this.observeEdit(info.file, editor);
      this.scheduleRefresh();
    }));
    this.registerEvent(this.app.vault.on('modify', (file) => {
      if (!(file instanceof TFile)) return;
      if (file === workspace.getActiveFile()) this.scheduleRefresh();
    }));
    this.register(() => {
      window.clearTimeout(this.refreshTimer);
      this.bodyClick.cancel();
      window.clearTimeout(this.openTimer);
      this.refreshNumber += 1;
    });
    workspace.onLayoutReady(() => this.scheduleRefresh());
  }

  private async sidebarLeaf() {
    const workspace = this.app.workspace;
    const leaf = workspace.getLeavesOfType(viewType)[0] ?? workspace.getRightLeaf(false);
    if (!leaf) throw new Error(ui.sidebarUnavailable);
    if (leaf.getViewState().type !== viewType) await leaf.setViewState({ type: viewType });
    return leaf;
  }

  private async open() {
    const leaf = await this.sidebarLeaf();
    await this.app.workspace.revealLeaf(leaf);
    await this.refresh();
    if (!(leaf.view instanceof HighlightView)) throw new Error(ui.sidebarUnavailable);
    return leaf.view;
  }

  private watchReadingHighlights(section: HTMLElement, context: MarkdownPostProcessorContext) {
    if (!section.querySelector('mark')) return;
    const child = new MarkdownRenderChild(section);
    child.registerDomEvent(section, 'click', (event) => {
      const target = event.target as Element | null;
      const mark = target?.closest?.('mark');
      const view = this.currentMarkdownView();
      const file = view?.file;
      if (!view || !file || !mark || !renderedHighlightColor(mark) || inEmbed(mark)
        || context.sourcePath !== file.path || !view.previewMode.containerEl.contains(mark)) return;

      this.bodyClick.enqueue(event, async (isLatest) => {
        const isReading = () => isLatest() && this.currentMarkdownView() === view
          && view.file === file && view.getMode() === 'preview';
        if (!isReading() || !mark.isConnected) return;
        const source = view.getViewData();
        const note = parseNote(source);
        const info = context.getSectionInfo(section);
        const entry = info ? readingEntry(section, mark, info, source, note.entries) : undefined;
        const preview = view.previewMode.containerEl;
        const active = preview.ownerDocument.activeElement as HTMLElement | null;
        if (!preview.hasAttribute('tabindex')) preview.tabIndex = -1;
        const focus = active && preview.contains(active) ? active : preview;
        await this.revealBodyCard({ file, source, note }, entry, focus, () => isReading() && view.getViewData() === source, isLatest);
      });
    });
    context.addChild(child);
  }

  private async revealBodyCard(snapshot: Snapshot, entry: Entry | undefined, focus: HTMLElement, isCurrent: () => boolean, isLatest: () => boolean) {
    if (!isCurrent()) return;
    if (!entry) {
      new Notice(ui.highlightMissing);
      return;
    }
    const markdown = this.currentMarkdownView();
    const mode = markdown?.getMode();
    const leaf = await this.sidebarLeaf();
    if (!isCurrent()) return;
    const opening = this.app.workspace.revealLeaf(leaf);
    // Obsidian focuses the sidebar as it reveals the leaf. Restore focus before the render finishes.
    if (focus.isConnected && focus.ownerDocument.activeElement !== focus) focus.focus({ preventScroll: true });
    await opening;
    if (!isCurrent()) return;
    const sidebar = leaf.view;
    if (!(sidebar instanceof HighlightView)) throw new Error(ui.sidebarUnavailable);
    const numbered = await this.numberSidebar(snapshot, isCurrent);
    const visible = numbered ?? snapshot;
    const latest = visible.source !== snapshot.source ? await this.read(snapshot.file) : undefined;
    const stillCurrent = () => isLatest() && this.currentMarkdownView() === markdown && markdown?.file === snapshot.file
      && markdown.getMode() === mode && (latest === undefined ? isCurrent() : equalText(markdown.getViewData(), visible.source));
    if (!stillCurrent() || (latest !== undefined && !equalText(latest, visible.source))) return;
    const target = visible.note.entries[snapshot.note.entries.indexOf(entry)];
    this.refreshNumber += 1;
    sidebar.show(visible);
    if ((!target || !await sidebar.revealBodyHighlight(target.start, stillCurrent)) && stillCurrent()) {
      new Notice(ui.highlightMissing);
    }
  }

  private async openSourceCard({ path, file: vaultPath, card, followup, source: sourceCard }: ObsidianProtocolData) {
    if (!isRecordId(card) || (followup && !isRecordId(followup)) || (sourceCard && !isRecordId(sourceCard))) {
      throw new Error(ui.invalidLink);
    }
    const { vault, workspace } = this.app;
    // Obsidian can route a URI's absolute path and supply a vault-relative file parameter.
    let notePath = vaultPath;
    if (path && vault.adapter instanceof FileSystemAdapter) {
      const base = vault.adapter.getBasePath().replace(/\\/g, '/').replace(/\/$/, '') + '/';
      const fullPath = path.replace(/\\/g, '/');
      const matchesBase = /^[a-z]:\//i.test(base) || base.startsWith('//')
        ? fullPath.toLowerCase().startsWith(base.toLowerCase()) : fullPath.startsWith(base);
      if (matchesBase) notePath = fullPath.slice(base.length);
    }
    const file = notePath && vault.getFileByPath(notePath);
    if (!file || file.extension !== 'md') throw new Error(ui.outsideVault);
    const leaf = this.noteLeaf(file) ?? workspace.getMostRecentLeaf(workspace.rootSplit) ?? workspace.getLeaf('tab');
    if (!(leaf.view instanceof MarkdownView) || leaf.view.file !== file) await leaf.openFile(file);
    workspace.setActiveLeaf(leaf, { focus: true });
    const view = await this.open();
    const source = await this.read(file);
    if (this.currentFile() !== file) return;
    const note = parseNote(source);
    view.show({ file, source, note });
    if (!note.entries.some((entry) => entry.stored?.record.id === card)) {
      new Notice(ui.cardRemoved);
      return;
    }
    const record = entryById(note, card)?.stored?.record;
    if (!record) throw new Error(ui.ambiguousCard);
    const item = followup ? followupById(record, followup) : undefined;
    if (followup && !item) throw new Error(ui.followupMissing);
    const quoted = item ? item.source : record.source;
    const from = sourceId(quoted) ?? (sourceCard || undefined);
    if (!await view.revealCard(card, from, quoted ? item?.id ?? card : undefined)) throw new Error(ui.sourceMissing);
  }

  private noteLeaf(file: TFile): WorkspaceLeaf | undefined {
    const workspace = this.app.workspace;
    const current = workspace.getMostRecentLeaf(workspace.rootSplit);
    if (current?.view instanceof MarkdownView && current.view.file === file) return current;
    return workspace.getLeavesOfType('markdown').find((leaf) => leaf.view instanceof MarkdownView && leaf.view.file === file);
  }

  private editor(file: TFile): Editor | undefined {
    const view = this.noteLeaf(file)?.view;
    return view instanceof MarkdownView && view.getMode() === 'source' ? view.editor : undefined;
  }

  private async read(file: TFile) {
    return this.editor(file)?.getValue() ?? this.app.vault.cachedRead(file);
  }

  private currentMarkdownView() {
    const workspace = this.app.workspace;
    const leaf = workspace.getMostRecentLeaf(workspace.rootSplit);
    return leaf?.view instanceof MarkdownView ? leaf.view : null;
  }

  private currentFile() {
    return this.currentMarkdownView()?.file ?? null;
  }

  private scheduleRefresh() {
    window.clearTimeout(this.refreshTimer);
    this.refreshTimer = window.setTimeout(() => void this.refresh().catch(report), 55);
  }

  async refresh() {
    const views = this.app.workspace.getLeavesOfType(viewType)
      .map((leaf) => leaf.view).filter((view): view is HighlightView => view instanceof HighlightView && view.containerEl.isShown());
    if (!views.length) return;
    const request = ++this.refreshNumber;
    const file = this.currentFile();
    if (!file || file.extension !== 'md') {
      views.forEach((view) => view.show(null));
      return;
    }
    if (this.writing.has(file)) return;
    const isCurrent = () => request === this.refreshNumber && file === this.currentFile()
      && views.some((view) => view.containerEl.isShown());
    const source = await this.read(file);
    if (!isCurrent()) return;
    const snapshot = await this.numberSidebar({ file, source, note: noteForEditor(this.editor(file), source) }, isCurrent);
    if (snapshot && isCurrent()) {
      views.forEach(view => view.show(snapshot));
      const id = this.newMemo.get(file);
      if (id) {
        this.newMemo.delete(file);
        await views[0].editCreated(id);
      }
    }
  }

  private async numberSidebar(snapshot: Snapshot, isCurrent: () => boolean): Promise<Snapshot | undefined> {
    const { file, source, note } = snapshot;
    const editsFor = (text: string, parsed: Note) => {
      const entries = parsed.entries.filter(({ stored }) => !stored || entryById(parsed, stored.record.id)?.stored === stored);
      return assignQuestionNumbers(text, parsed, entries);
    };
    const edits = editsFor(source, note);
    if (!edits.length) return snapshot;
    try {
      const numbered = await this.change(file, (current) => {
        if (!isCurrent() || !equalText(source, current)) throw new NoteChanged();
        return current === source ? edits : editsFor(current, parseNote(current));
      }, true);
      const updated = parseNote(numbered);
      const max = nextAnnotationNumber(updated) - 1;
      if (max >= nextAnnotationNumber(note)) {
        const item = updated.entries.flatMap(e => e.stored?.record.annotations ?? []).find(n => n.number === max);
        if (item) this.newMemo.set(file, item.id);
      }
      return { file, source: numbered, note: updated };
    } catch (error) {
      if (!(error instanceof NoteChanged)) throw error;
      if (file === this.currentFile()) this.scheduleRefresh();
      return undefined;
    }
  }

  private scheduleOpen(file: TFile) {
    window.clearTimeout(this.openTimer);
    this.openTimer = window.setTimeout(() => {
      if (this.currentFile() === file && !this.writing.has(file)) void this.open().catch(report);
    }, 80);
  }

  private observeEdit(file: TFile, editor: Editor) {
    const source = editor.getValue();
    if (!this.writing.has(file) && file === this.currentFile() && source.includes('==🟡')
        && !this.app.workspace.getLeavesOfType(viewType).some(leaf => leaf.view.containerEl.isShown())
        && noteForEditor(editor, source).entries.some(e => e.color === 'yellow'
          && (!e.stored?.record.annotations?.length || e.stored.record.number !== null))) {
      this.scheduleOpen(file);
    }
  }

  private async change(file: TFile, edit: (text: string) => Edit[], metadataOnly = false) {
    const { vault } = this.app;
    if (vault.getAbstractFileByPath(file.path) !== file) throw new Error(ui.noteMissing);
    if (this.writing.has(file)) throw new NoteChanged(ui.noteBusy);
    let unlock: (() => void) | undefined;
    try {
      const { adapter } = vault;
      if (adapter instanceof FileSystemAdapter) unlock = lockDesktopNote(adapter.getFullPath(file.path));
    } catch (error) {
      if (isNoteLocked(error)) throw new NoteChanged(ui.noteBusy);
      throw error;
    }
    this.writing.add(file);
    let updated: string | undefined;
    try {
      const view = this.noteLeaf(file)?.view;
      if (view instanceof MarkdownView && view.getMode() === 'source') {
        const disk = await vault.read(file);
        if (this.noteLeaf(file)?.view !== view || view.file !== file || view.getMode() !== 'source') throw new NoteChanged();
        const { editor } = view;
        const source = editor.getValue();
        // If a Skill save has reached disk first, let Obsidian reconcile the loaded editor before writing.
        if (!equalText(view.data, disk) && !equalText(source, disk)) throw new NoteChanged();
        const edits = edit(source).sort((left, right) => left.start - right.start || left.end - right.end);
        if (edits.length) {
          if (!metadataOnly || !applyMetadataEdits(editor, edits)) {
            editor.transaction({ changes: edits.map(({ start, end, text }) => ({
              from: editor.offsetToPos(start), to: editor.offsetToPos(end), text,
            })) });
          }
          const savedSource = editor.getValue();
          await view.save();
          updated = savedSource;
        } else {
          updated = source;
        }
      } else {
        updated = await vault.process(file, (source) => applyEdits(source, edit(source)));
      }
      return updated;
    } finally {
      this.writing.delete(file);
      unlock?.();
      if (updated !== undefined && file === this.currentFile()) this.scheduleRefresh();
    }
  }

  private resolve(target: Target, current: string, positionOnly = false): Entry {
    const note = parseNote(current);
    const id = target.entry.stored?.record.id;
    const entry = id ? entryById(note, id)
      : current === target.snapshot.source || positionOnly
      ? note.entries.find((candidate) => candidate.start === target.entry.start && candidate.text === target.entry.text) : undefined;
    if (!entry) throw new Error(ui.highlightChanged);
    return entry;
  }

  async save(target: Target, fields: Fields) {
    let savedId: string | undefined;
    await this.change(target.snapshot.file, (source) => {
      const entry = this.resolve(target, source);
      const original = target.entry.stored?.record ?? { annotation: '', question: '', answer: '' };
      const current = entry.stored?.record ?? newRecord();
      const merged = { annotation: current.annotation, question: current.question, answer: current.answer };
      for (const name of ['annotation', 'question', 'answer'] as const) {
        if (fields[name] === original[name]) continue;
        if (current[name] !== original[name] && current[name] !== fields[name]) {
          throw new Error(ui.recordChanged);
        }
        merged[name] = fields[name];
      }
      if (Object.entries(merged).every(([key, value]) => value === current[key as keyof Fields])) return [];
      savedId = current.id;
      return writeRecord(entry, updateFields(current, merged));
    });
    return savedId;
  }

  private async annotate(editor: Editor, file: TFile) {
    const source = editor.getValue();
    const start = editor.posToOffset(editor.getCursor('from'));
    const end = editor.posToOffset(editor.getCursor('to'));
    const note = parseNote(source);
    const entry = note.entries.find(e => start >= e.start && end <= e.end);
    if (entry) {
      const target = { snapshot: { file, source, note }, entry };
      const id = await this.capture(target, 'annotation');
      if (file === this.currentFile()) await (await this.open()).editCreated(id);
      return;
    }
    const selection = source.slice(start, end);
    if (!selection.trim() || /[\r\n]|==|%%/.test(selection)) throw new Error(ui.chooseText);
    const text = '==🟡' + selection + '==';
    const changed = parseNote(source.slice(0, start) + text + source.slice(end));
    if (!changed.entries.some(e => e.start === start && e.text === selection)) throw new Error(ui.cannotHighlight);
    await this.change(file, current => {
      if (current !== source) throw new NoteChanged();
      return [{ start, end, text }];
    });
    if (file === this.currentFile()) await this.open();
  }

  async capture(target: Target, kind: 'annotation' | 'question', quoted?: QuoteSource, repeat?: Annotation) {
    let created = '';
    await this.change(target.snapshot.file, source => {
      const entry = this.resolve(target, source);
      const record = entry.stored?.record ?? newRecord();
      if (entry.text !== target.entry.text || entry.color !== target.entry.color ||
          (quoted && (!sourceValue(entry, quoted) || sourceValue(entry, quoted) !== sourceValue(target.entry, quoted))) ||
          (repeat && !annotationById(record, repeat.id))) throw new NoteChanged(ui.selectAgain);
      const note = parseNote(source);
      if (kind === 'annotation') {
        const item = newAnnotation(nextAnnotationNumber(note), repeat?.quote ?? quoted?.text ?? entry.text, repeat?.source ?? quoted);
        created = item.id;
        return [...retainAnnotationNumber(source, note, item.number),
          ...writeRecord(entry, { ...record, annotations: [...(record.annotations ?? []), item] })];
      }
      if (!quoted) throw new Error(ui.selectFollowup);
      if (record.number === null) {
        if (!quoted.annotationId) throw new NoteChanged();
        const number = highestQuestionNumber(source, note) + 1;
        if (!Number.isSafeInteger(number)) throw new Error(ui.questionLimit);
        created = record.id;
        return [...retainQuestionNumber(source, note, number),
          ...writeRecord(entry, { ...record, number, qaColor: 'purple', source: quoted }),
          { start: entry.start + 2, end: entry.markerEnd, text: '🟣' }];
      }
      const item = newFollowup(quoted.text, quoted);
      created = item.id;
      return writeRecord(entry, { ...record, followups: [...(record.followups ?? []), item] });
    });
    return created;
  }

  async changeAnnotation(target: Target, original: Annotation, text?: string) {
    await this.change(target.snapshot.file, source => {
      const entry = this.resolve(target, source);
      const record = entry.stored?.record;
      if (!record || JSON.stringify(annotationById(record, original.id)) !== JSON.stringify(original)) throw new NoteChanged();
      const annotations = (record.annotations ?? []).flatMap(item => item.id !== original.id ? [item]
        : text === undefined ? [] : [{ ...item, annotation: text }]);
      if (!annotations.length && record.number === null) return this.removeHighlight(source, entry);
      return writeRecord(entry, { ...record, annotations });
    });
  }

  private async changeFollowup(target: Target, original: Followup, update: (record: HighlightRecord, item: Followup) => Followup[]) {
    await this.change(target.snapshot.file, (source) => {
      const entry = this.resolve(target, source);
      const record = entry.stored?.record;
      const item = record && followupById(record, original.id);
      if (!record || !item) throw new Error(ui.followupMissing);
      if (JSON.stringify(item) !== JSON.stringify(original)) throw new Error(ui.followupChanged);
      return writeRecord(entry, { ...record, followups: update(record, item) });
    });
  }

  async saveFollowup(target: Target, original: Followup, fields: Fields) {
    const { annotation, answer } = fields;
    const question = fields.question.trim();
    if (annotation === (original.annotation ?? '') && question === original.question && answer === original.answer) return;
    await this.changeFollowup(target, original, (record, item) => (record.followups ?? []).map((candidate) => candidate === item
      ? { ...item, annotation, question, answer, revision: crypto.randomUUID() } : candidate));
  }

  async deleteFollowup(target: Target, original: Followup) {
    await this.changeFollowup(target, original, (record, item) => (record.followups ?? []).filter((candidate) => candidate !== item));
  }

  private removeHighlight(source: string, entry: Entry) {
    const note = parseNote(source);
    const start = entry.stored?.anchor?.start ?? entry.start;
    const end = entry.stored?.end ?? entry.end;
    const text = source.slice(entry.stored?.anchor?.end ?? start, entry.start)
      + entry.text + source.slice(entry.end, entry.stored?.start ?? end);
    return [...retainQuestionNumber(source, note), ...retainAnnotationNumber(source, note, nextAnnotationNumber(note) - 1),
      { start, end, text }];
  }

  async deleteQuestion(target: Target) {
    const previous = target.entry.stored?.record;
    if (!previous || !approveDeletion([previous], false)) return false;
    await this.change(target.snapshot.file, source => {
      const entry = this.resolve(target, source);
      const record = entry.stored?.record;
      if (!record || JSON.stringify(record) !== JSON.stringify(previous)) throw new NoteChanged();
      if (!record.annotations?.length) return this.removeHighlight(source, entry);
      // Rotate the owner ID so a late answer cannot attach to a new question here.
      return [...retainQuestionNumber(source, parseNote(source)),
        ...writeRecord(entry, { ...newRecord(), annotations: record.annotations }),
        { start: entry.start + 2, end: entry.markerEnd, text: '🟡' }];
    });
    return true;
  }

  async jump(target: Target) {
    const file = target.snapshot.file;
    const leaf = this.noteLeaf(file);
    let view = leaf?.view;
    if (!leaf || !(view instanceof MarkdownView)) throw new Error(ui.openSource);
    const current = await this.read(file);
    const entry = this.resolve(target, current, true);
    await this.app.workspace.revealLeaf(leaf);
    if (view.getMode() === 'preview' && parseNote(current).entries.filter((item) => item.line === entry.line).length > 1) {
      const state = leaf.getViewState();
      await leaf.setViewState({ ...state, state: { ...state.state, mode: 'source' } });
      view = leaf.view;
      if (!(view instanceof MarkdownView)) throw new Error(ui.cannotLocate);
    }
    if (view.getMode() === 'preview') {
      view.previewMode.applyScroll(entry.line - 1);
    } else {
      const from = view.editor.offsetToPos(entry.markerEnd);
      const to = view.editor.offsetToPos(entry.end - 2);
      view.editor.setCursor(from);
      view.editor.scrollIntoView({ from, to }, true);
      view.editor.focus();
    }
  }
}
