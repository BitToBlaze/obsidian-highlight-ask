import { MapMode, StateField, Transaction } from '@codemirror/state';
import type { EditorState, Text } from '@codemirror/state';
import { Decoration, EditorView } from '@codemirror/view';
import type { DecorationSet } from '@codemirror/view';
import type { Editor } from 'obsidian';
import { cancellations, parseNote } from './note';
import type { Edit, Note, Record } from './note';

// CodeMirror's immutable document is shared by transaction filters and decorations.
const parsed = new WeakMap<Text, Note>();
function editorNote(doc: Text) {
  let note = parsed.get(doc);
  if (!note) {
    note = parseNote(doc.toString());
    parsed.set(doc, note);
  }
  return note;
}

export function filterCancellation(tr: Transaction, approve: (records: Record[]) => boolean) {
  if (!tr.docChanged || tr.annotation(Transaction.remote) || tr.annotation(Transaction.addToHistory) === false
    || tr.isUserEvent('undo') || tr.isUserEvent('redo')) return tr;
  const doc = tr.startState.doc;
  let touchesMarker = false;
  tr.changes.iterChangedRanges((from, to) => {
    if (to > from && /[=%]|🟣|🔵|🟡/u.test(doc.sliceString(from, to))) touchesMarker = true;
  });
  if (!touchesMarker) return tr;
  const source = doc.toString();
  if (!source.includes('%%hqa:ref:')) return tr;
  const before = editorNote(doc);
  const after = editorNote(tr.newDoc);
  const next = tr.newDoc.toString();
  const { removed, edits } = cancellations(next, after, {
    source, note: before,
    // Reloads and whole-document replacements can contain identical IDs. Require
    // both original boundaries to survive this edit at the expected positions.
    retained: (old, current) => tr.changes.mapPos(old.start, 1, MapMode.TrackAfter) === current.start
      && tr.changes.mapPos(old.end, -1, MapMode.TrackBefore) === current.end,
  });
  // A user can also select and delete the entire passage, including both comments.
  for (const { stored } of before.entries) {
    if (stored?.anchor && tr.changes.touchesRange(stored.anchor.start, stored.end)
      && !next.includes(stored.record.id) && !next.includes(source.slice(stored.start, stored.end))) {
      removed.push(stored.record);
    }
  }
  if (removed.length && !approve(removed)) return [];
  // Keep the text edit and its metadata in the same undo step.
  return edits.length ? [tr, { sequential: true, changes: edits.map(({ start, end, text }) =>
    ({ from: start, to: end, insert: text })) }] : tr;
}

type MarkdownEditor = Editor & { cm?: EditorView };

export function noteForEditor(editor: MarkdownEditor | undefined, source: string) {
  const doc = editor?.cm?.state.doc;
  return doc && doc.toString() === source ? editorNote(doc) : parseNote(source);
}

export function applyMetadataEdits(editor: MarkdownEditor, edits: readonly Edit[]) {
  const view = editor.cm;
  if (!view) return false;
  view.dispatch({
    changes: edits.map(({ start, end, text }) => ({ from: start, to: end, insert: text })),
    annotations: Transaction.addToHistory.of(false),
  });
  return true;
}

export function metadataHiding(livePreview: StateField<boolean>) {
  function decorations(state: EditorState): DecorationSet {
    if (!state.field(livePreview, false)) return Decoration.none;
    const source = state.doc.toString();
    if (!source.includes('%%hqa:')) return Decoration.none;
    const { anchors, records, numbering } = editorNote(state.doc);
    return Decoration.set([...anchors, ...records, ...numbering].map(({ start, end }) =>
      Decoration.replace({}).range(start, end)), true);
  }

  return StateField.define<DecorationSet>({
    create: decorations,
    update(value, transaction) {
      return transaction.docChanged ||
        transaction.startState.field(livePreview, false) !== transaction.state.field(livePreview, false)
        ? decorations(transaction.state) : value;
    },
    provide: (field) => [
      EditorView.decorations.from(field),
      EditorView.atomicRanges.of((view) => view.state.field(field)),
    ],
  });
}
