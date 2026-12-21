import { fromMarkdown } from 'mdast-util-from-markdown';
import { gfmFromMarkdown } from 'mdast-util-gfm';
import { gfm } from 'micromark-extension-gfm';
import type { Nodes } from 'mdast';

// The CLI uses the default messages. The plugin displays the same errors in its UI language.
export const noteErrors = {
  annotationLimit: 'N 编号超出可分配范围。',
  invalidNumbers: '已有 Q 编号超出可分配范围，请核对原笔记中的编号。',
  overlap: '记录位置发生重叠，请重新读取笔记。',
};

export class NoteError extends Error {
  constructor(readonly key: keyof typeof noteErrors) { super(noteErrors[key]); }
}

export type Color = 'purple' | 'blue' | 'yellow';
export type Annotation = {
  id: string; number: number; created: number; quote: string; annotation: string; source?: QuoteSource;
};
export type Status = 'pending' | 'confirmed' | 'skipped' | 'answered';
export type Fields = { annotation: string; question: string; answer: string };
export type QuoteSource = {
  followupId?: string; annotationId?: string; rootId?: string;
  field: 'question' | 'answer' | 'excerpt' | 'annotation'; start: number; text: string; digest: string;
  unique?: boolean;
  context?: { before: string; after: string };
};
export type Followup = Omit<Fields, 'annotation'> & {
  id: string; revision: string; quote: string; annotation?: string; source?: QuoteSource; status: 'pending' | 'answered';
};
export type Record = Fields & {
  annotations?: Annotation[];
  source?: QuoteSource;
  qaColor?: 'blue' | 'purple';
  pendingRevision?: string;
  requireRevision?: boolean;
  id: string; number: number | null; status: Status; pendingQuestion?: string; pendingText?: string; followups?: Followup[];
};
export type Range = { start: number; end: number };
export type Edit = Range & { text: string };
type TableCell = { table: Range; row: number; column: number };
type Anchor = Range & { id: string };
type StoredRecord = Range & { record: Record; anchor?: Anchor };
type QuestionNumber = Range & { number: number; kind: 'seq' | 'nseq' };

export type Entry = Range & {
  color: Color;
  text: string;
  markerEnd: number;
  line: number;
  context: string;
  sourceContext: string;
  tableCell?: TableCell;
  stored?: StoredRecord;
};

type Pair = { anchor: Anchor; stored: StoredRecord };
export type Note = { entries: Entry[]; anchors: Anchor[]; records: StoredRecord[]; numbering: QuestionNumber[]; detached: Pair[] };

const protectedTypes = new Set(['code', 'inlineCode', 'html']);
export const cardAction = 'highlight-qa-card';
export const isRecordId = (id: unknown): id is string => typeof id === 'string' && /^[\da-f-]{36}$/i.test(id);

function markdownTree(source: string) {
  return fromMarkdown(source, { extensions: [gfm()], mdastExtensions: [gfmFromMarkdown()] });
}

export function inlineText(source: string): string {
  const prefix = '\uFFFC';
  const text = (node: Nodes): string => {
    if (node.type === 'break') return ' ';
    if ('value' in node) return node.value;
    if ('children' in node) return node.children.map(text).join('');
    return '';
  };
  // A prefix keeps inline content from being interpreted as a Markdown block.
  return text(markdownTree(prefix + source)).slice(prefix.length);
}

function isQuoteSource(value: unknown): value is QuoteSource {
  if (!value || typeof value !== 'object') return false;
  const source = value as QuoteSource;
  return (source.followupId === undefined || isRecordId(source.followupId))
    && (source.annotationId === undefined || isRecordId(source.annotationId))
    && (source.rootId === undefined || isRecordId(source.rootId))
    && [source.annotationId, source.followupId, source.rootId].filter(Boolean).length <= 1
    && (source.field === 'excerpt' || (source.annotationId ? source.field === 'annotation'
      : source.field === 'question' || source.field === 'answer')) && Number.isSafeInteger(source.start) && source.start >= 0
    && typeof source.text === 'string' && !!source.text.trim()
    && typeof source.digest === 'string' && /^[a-f\d]{64}$/.test(source.digest)
    && (source.unique === undefined || typeof source.unique === 'boolean')
    && (source.context === undefined || (source.context !== null
      && typeof source.context.before === 'string' && typeof source.context.after === 'string'));
}

function isAnnotation(value: unknown): value is Annotation {
  if (!value || typeof value !== 'object') return false;
  const item = value as Annotation;
  return isRecordId(item.id) && Number.isSafeInteger(item.number) && item.number > 0
    && Number.isSafeInteger(item.created) && typeof item.quote === 'string' && !!item.quote.trim()
    && typeof item.annotation === 'string' && (item.source === undefined || isQuoteSource(item.source));
}

function isFollowup(value: unknown): value is Followup {
  if (!value || typeof value !== 'object') return false;
  const item = value as Followup;
  return isRecordId(item.id) && isRecordId(item.revision) && typeof item.quote === 'string' && !!item.quote.trim()
    && typeof item.question === 'string' && typeof item.answer === 'string'
    && (item.annotation === undefined || typeof item.annotation === 'string')
    && (item.source === undefined || isQuoteSource(item.source))
    && (item.status === 'pending' || item.status === 'answered');
}

function frontmatterEnd(source: string) {
  const frontmatter = source.match(/^\uFEFF?---[ \t]*\r?\n[\s\S]*?^(?:---|\.\.\.)[ \t]*(?:\r?\n|$)/m);
  return frontmatter?.index === 0 ? frontmatter[0].length : 0;
}

function markdownRanges(source: string) {
  const blocks: Range[] = [];
  const inline: (Range & { context: Range; tableCell?: TableCell })[] = [];
  const frontmatter = frontmatterEnd(source);
  if (frontmatter) blocks.push({ start: 0, end: frontmatter });

  function visit(node: Nodes, row?: Range, tableCell?: TableCell) {
    const start = node.position?.start.offset;
    const end = node.position?.end.offset;
    if (protectedTypes.has(node.type) && start !== undefined && end !== undefined) {
      blocks.push({ start, end });
      return;
    }
    if (start !== undefined && end !== undefined) {
      if (node.type === 'table') {
        const table = { start, end };
        node.children.forEach((item, rowIndex) => {
          const rowStart = item.position?.start.offset;
          const rowEnd = item.position?.end.offset;
          const row = rowStart !== undefined && rowEnd !== undefined ? { start: rowStart, end: rowEnd } : undefined;
          item.children.forEach((cell, column) => visit(cell, row, { table, row: rowIndex, column }));
        });
        return;
      }
      if (node.type === 'paragraph' || node.type === 'heading' || node.type === 'tableCell') {
        inline.push({ start, end, context: row ?? { start, end }, tableCell });
      }
    }
    if ('children' in node) node.children.forEach((child) => visit(child, row, tableCell));
  }
  visit(markdownTree(source));
  return { blocks: blocks.sort((a, b) => a.start - b.start), inline };
}

function textWithoutComments(source: string, region: Range, comments: Range[]) {
  let cursor = region.start;
  let text = '';
  for (const { start, end } of comments) {
    if (end <= cursor) continue;
    if (start >= region.end) break;
    if (start > cursor) text += source.slice(cursor, start);
    cursor = Math.min(end, region.end);
  }
  return text + source.slice(cursor, region.end);
}

function isEscaped(source: string, offset: number) {
  let cursor = offset;
  while (source[cursor - 1] === '\\') cursor -= 1;
  return (offset - cursor) % 2 !== 0;
}

function decodeRecord(comment: string): Record | undefined {
  const encoded = comment.match(/^%%hqa:v1:([A-Za-z\d_-]+)%%$/)?.[1];
  if (!encoded) return undefined;
  try {
    const binary = atob(encoded.replace(/-/g, '+').replace(/_/g, '/'));
    const bytes = Uint8Array.from(binary, (character) => character.charCodeAt(0));
    const value: unknown = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
    if (!value || typeof value !== 'object') return undefined;
    const record = value as Record;
    if (!isRecordId(record.id)) return undefined;
    if (record.number !== null && (!Number.isSafeInteger(record.number) || record.number <= 0)) return undefined;
    if (!['pending', 'confirmed', 'skipped', 'answered'].includes(record.status)) return undefined;
    if (typeof record.annotation !== 'string' || typeof record.question !== 'string' || typeof record.answer !== 'string') return undefined;
    if (record.pendingQuestion !== undefined && typeof record.pendingQuestion !== 'string') return undefined;
    if (record.pendingText !== undefined && typeof record.pendingText !== 'string') return undefined;
    if (record.source !== undefined && (!isQuoteSource(record.source) || !record.source.annotationId)) return undefined;
    if (record.qaColor !== undefined && record.qaColor !== 'purple' && record.qaColor !== 'blue') return undefined;
    if (record.annotations !== undefined && (!Array.isArray(record.annotations) || !record.annotations.every(isAnnotation))) return undefined;
    if (record.followups !== undefined && (!Array.isArray(record.followups) || !record.followups.every(isFollowup))) return undefined;
    return record;
  } catch {
    return undefined;
  }
}

export function parseNote(source: string): Note {
  const initial = markdownRanges(source);
  const initialBlocks = initial.blocks;
  const comments: (Range & { numberingComment: boolean })[] = [];
  const anchors: Anchor[] = [];
  const records: StoredRecord[] = [];
  const markers: (Anchor | StoredRecord)[] = [];
  const numbering: QuestionNumber[] = [];
  let blockIndex = 0;
  for (let start = source.indexOf('%%'); start >= 0;) {
    const block = initialBlocks[blockIndex];
    if (block && (block.end <= start || comments.some((comment) => block.start >= comment.start && block.start < comment.end))) {
      blockIndex += 1;
      continue;
    }
    if (block && block.start <= start) {
      start = source.indexOf('%%', block.end);
      continue;
    }
    if (isEscaped(source, start)) {
      start = source.indexOf('%%', start + 2);
      continue;
    }
    const lineStart = source.lastIndexOf('\n', start - 1) + 1;
    const isBlock = source.slice(lineStart, start).trim() === '';
    const newline = source.indexOf('\n', start + 2);
    let close = source.indexOf('%%', start + 2);
    while (close >= 0 && isEscaped(source, close)) close = source.indexOf('%%', close + 2);
    if (!isBlock && (close < 0 || (newline >= 0 && close > newline))) {
      start = newline < 0 ? -1 : source.indexOf('%%', newline);
      continue;
    }
    const end = close < 0 ? source.length : close + 2;
    const comment = source.slice(start, end);
    const seq = comment.match(/^%%hqa:(n?seq):v1:([1-9]\d*)%%$/);
    const number = Number(seq?.[2]);
    const numberingComment = Number.isSafeInteger(number);
    comments.push({ start, end, numberingComment });
    const anchorId = comment.match(/^%%hqa:ref:v1:([\da-f-]{36})%%$/i)?.[1];
    if (numberingComment) {
      numbering.push({ start, end, number, kind: seq?.[1] === 'nseq' ? 'nseq' : 'seq' });
    } else if (anchorId) {
      const anchor = { start, end, id: anchorId };
      anchors.push(anchor);
      markers.push(anchor);
    } else {
      const record = decodeRecord(comment);
      if (record) {
        const stored = { start, end, record };
        records.push(stored);
        markers.push(stored);
      }
    }
    start = source.indexOf('%%', end);
  }

  const masked = source.split('');
  for (const { start, end, numberingComment } of comments) {
    const inlineComment = !numberingComment && !source.slice(start, end).includes('\n');
    for (let index = start; index < end; index += 1) {
      if (masked[index] !== '\n' && masked[index] !== '\r') masked[index] = inlineComment ? 'x' : ' ';
    }
  }
  const { blocks, inline } = comments.length ? markdownRanges(masked.join('')) : initial;
  for (const { start, end } of [...blocks, ...comments]) {
    for (let index = start; index < end; index += 1) {
      if (masked[index] !== '\n' && masked[index] !== '\r') masked[index] = ' ';
    }
  }
  for (const match of source.matchAll(/==/g)) {
    if (isEscaped(source, match.index)) masked[match.index] = ' ';
  }

  const searchable = masked.join('');
  // A broken opening delimiter must not borrow a closing delimiter across card boundaries.
  for (const marker of markers) masked[marker.start] = '\r';
  const scan = markers.length ? masked.join('') : searchable;
  const entries: Entry[] = [];
  let line = 1;
  let lineStart = 0;
  let lineEnd = source.indexOf('\n');
  for (const region of inline) {
    const text = scan.slice(region.start, region.end);
    let sourceContext: string | undefined;
    for (const match of text.matchAll(/==(?=🟣|🔵|🟡)[^\r\n]+?==/gu)) {
      const start = region.start + match.index;
      const end = start + match[0].length;
      const opening = source.slice(start + 2, end - 2).match(/^(🟣|🔵|🟡)\uFE0F?(?=\s*\S)/u);
      if (!opening) continue;
      while (lineEnd >= 0 && lineEnd < start) {
        line += 1;
        lineStart = lineEnd + 1;
        lineEnd = source.indexOf('\n', lineStart);
      }
      const markerEnd = start + 2 + opening[0].length;
      sourceContext ??= textWithoutComments(source, region.context, comments).replace(/(==)(?:🟣|🔵|🟡)\uFE0F?/gu, '$1');
      entries.push({
        start, end, markerEnd, line,
        color: opening[1] === '🟡' ? 'yellow' : opening[1] === '🟣' ? 'purple' : 'blue',
        text: source.slice(markerEnd, end - 2),
        context: searchable.slice(lineStart, lineEnd < 0 ? source.length : lineEnd).trimEnd(),
        sourceContext,
        tableCell: region.tableCell,
      });
    }
  }
  const paired = new Set<Anchor | StoredRecord>();
  const detached: Pair[] = [];
  const blocked = new Set<Entry>();
  let nextEntry = 0;
  for (let index = 1; index < markers.length; index += 1) {
    const anchor = markers[index - 1];
    const stored = markers[index];
    if (!('id' in anchor) || !('record' in stored) || anchor.id !== stored.record.id) continue;
    while (entries[nextEntry] && entries[nextEntry].start < anchor.end) nextEntry += 1;
    paired.add(anchor);
    paired.add(stored);
    const first = nextEntry;
    while (entries[nextEntry] && entries[nextEntry].start < stored.start) nextEntry += 1;
    const entry = entries[first];
    // Permit punctuation outside the highlight, but never bind a different highlight
    // inside damaged delimiters or create a second ID inside an existing pair.
    if (nextEntry === first + 1 && entry.end <= stored.start
      && !/[=\r\n]/.test(scan.slice(anchor.end, entry.start))
      && !/[=\r\n]/.test(scan.slice(entry.end, stored.start))) {
      stored.anchor = anchor;
      entry.stored = stored;
    } else {
      detached.push({ anchor, stored });
      for (let i = first; i < nextEntry; i++) blocked.add(entries[i]);
    }
  }
  // A missing or corrupt half of a pair must not make its highlight look new.
  for (const marker of markers) {
    if (paired.has(marker)) continue;
    const start = source.lastIndexOf('\n', marker.start - 1) + 1;
    const end = source.indexOf('\n', marker.end);
    for (const entry of entries) {
      if (!entry.stored && entry.start >= start && (end < 0 || entry.start < end)) blocked.add(entry);
    }
  }
  return { entries: entries.filter(entry => !blocked.has(entry)), anchors, records, numbering, detached };
}

export function newRecord(): Record {
  return { id: crypto.randomUUID(), number: null, status: 'pending', annotation: '', question: '', answer: '' };
}

export function newFollowup(quote: string, source: QuoteSource): Followup {
  return { id: crypto.randomUUID(), revision: crypto.randomUUID(), quote, annotation: '', question: '', answer: '', source, status: 'pending' };
}

export function followupById(record: Record, id: string): Followup | undefined {
  const matches = record.followups?.filter((item) => item.id === id);
  return matches?.length === 1 ? matches[0] : undefined;
}

export function writeRecord(entry: Entry, record: Record, markBlue = false): Edit[] {
  if (record.number !== null && (markBlue || entry.color !== 'yellow')) {
    record = { ...record, qaColor: markBlue ? 'blue' : entry.color === 'blue' ? 'blue' : 'purple' };
  }
  const bytes = new TextEncoder().encode(JSON.stringify(record));
  const binary = Array.from(bytes, (byte) => String.fromCharCode(byte)).join('');
  const payload = btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  const edits = [{ start: entry.stored?.start ?? entry.end, end: entry.stored?.end ?? entry.end, text: `%%hqa:v1:${payload}%%` }];
  if (!entry.stored) edits.push({ start: entry.start, end: entry.start, text: `%%hqa:ref:v1:${record.id}%%` });
  if (entry.stored?.anchor && entry.stored.record.id !== record.id) {
    const { start, end } = entry.stored.anchor;
    edits.push({ start, end, text: '%%hqa:ref:v1:' + record.id + '%%' });
  }
  if (markBlue && entry.color !== 'blue') edits.push({ start: entry.start + 2, end: entry.markerEnd, text: '🔵' });
  return edits;
}

export function highestQuestionNumber(source: string, note: Note) {
  let number = 0;
  for (const stored of note.numbering) if (stored.kind === 'seq') number = Math.max(number, stored.number);
  for (const { record } of note.records) number = Math.max(number, record.number ?? 0);
  for (const match of source.matchAll(/^\s*>\s*\[!\w+\][+-]?\s+Q(\d+)\b/gm)) {
    const historical = Number(match[1]);
    if (Number.isSafeInteger(historical)) number = Math.max(number, historical);
  }
  return number;
}

export function retainQuestionNumber(source: string, note: Note, number = highestQuestionNumber(source, note)): Edit[] {
  return retainNumber(source, note, 'seq', number);
}

function retainNumber(source: string, note: Note, kind: 'seq' | 'nseq', number: number): Edit[] {
  if (number === 0 || note.numbering.some((stored) => stored.kind === kind && stored.number >= number)) return [];
  const text = `%%hqa:${kind}:v1:${number}%%`;
  const stored = note.numbering.find((item) => item.kind === kind);
  if (stored) return [{ start: stored.start, end: stored.end, text }];
  const bom = source.startsWith('\uFEFF') ? 1 : 0;
  const start = frontmatterEnd(source) || bom;
  const eol = source.match(/\r?\n/)?.[0] ?? '\n';
  const separator = start > bom && source[start - 1] !== '\n' ? eol : '';
  return [{ start, end: start, text: separator + text + eol }];
}

export function nextAnnotationNumber(note: Note) {
  let max = 0;
  for (const seq of note.numbering) if (seq.kind === 'nseq') max = Math.max(max, seq.number);
  for (const { record } of note.records) {
    for (const item of record.annotations ?? []) max = Math.max(max, item.number);
  }
  return max + 1;
}

export function newAnnotation(number: number, quote: string, source?: QuoteSource): Annotation {
  if (!Number.isSafeInteger(number)) throw new NoteError('annotationLimit');
  return { id: crypto.randomUUID(), number, created: Date.now(), quote, annotation: '', source };
}

export function retainAnnotationNumber(source: string, note: Note, number: number) {
  return retainNumber(source, note, 'nseq', number);
}

export function assignQuestionNumbers(source: string, note: Note, entries: readonly Entry[]): Edit[] {
  if (!entries.length) return [];
  let number = highestQuestionNumber(source, note);
  let nextN = nextAnnotationNumber(note);
  const edits: Edit[] = [];
  for (const entry of entries) {
    const record = entry.stored?.record ?? newRecord();
    if (entry.color === 'yellow') {
      if (record.number !== null || !record.annotations?.length) {
        const annotations = [...(record.annotations ?? []), newAnnotation(nextN++, entry.text)];
        edits.push(...writeRecord(entry, { ...record, annotations }));
        if (record.number !== null) {
          const previous = record.qaColor ?? (record.status === 'answered' ? 'blue' : 'purple');
          edits.push({ start: entry.start + 2, end: entry.markerEnd, text: previous === 'blue' ? '🔵' : '🟣' });
        }
      }
      continue;
    }
    if (record.number !== null) {
      if (record.qaColor !== entry.color) edits.push(...writeRecord(entry, record));
      continue;
    }
    number += 1;
    if (!Number.isSafeInteger(number)) throw new NoteError('invalidNumbers');
    edits.push(...writeRecord(entry, { ...record, number }));
  }
  return [...retainQuestionNumber(source, note, number), ...retainAnnotationNumber(source, note, nextN - 1), ...edits];
}

export function applyEdits(source: string, edits: readonly Edit[]) {
  let offset = 0;
  const parts: string[] = [];
  for (const edit of [...edits].sort((left, right) => left.start - right.start || left.end - right.end)) {
    if (edit.start < offset) throw new NoteError('overlap');
    parts.push(source.slice(offset, edit.start), edit.text);
    offset = edit.end;
  }
  parts.push(source.slice(offset));
  return parts.join('');
}

// Only an explicit CLI reconcile or an editor transaction can request removal.
// A missing match alone is never evidence that the user removed a highlight.
export function cancellations(source: string, note: Note, previous?: {
  source: string; note: Note; retained: (old: Range, current: Range) => boolean;
}) {
  const removed: Record[] = [];
  const edits: Edit[] = [];
  for (const { anchor, stored } of note.detached) {
    const id = anchor.id;
    if (note.anchors.filter(a => a.id === id).length !== 1
      || note.records.filter(r => r.record.id === id).length !== 1) continue;
    const body = source.slice(anchor.end, stored.start);
    const otherColor = /^==(?:🔴|🟠|🟢|🟤|⚫|⚪)\uFE0F?([^=\r\n]+)==$/u;
    if (previous) {
      const entry = entryById(previous.note, id);
      const old = entry?.stored;
      if (!entry || !old?.anchor || !previous.retained(old.anchor, anchor) || !previous.retained(old, stored)
        || source.slice(stored.start, stored.end) !== previous.source.slice(old.start, old.end)) continue;
      const prefix = previous.source.slice(old.anchor.end, entry.start);
      const suffix = previous.source.slice(entry.end, old.start);
      if (body.length < prefix.length + suffix.length || !body.startsWith(prefix) || !body.endsWith(suffix)) continue;
      const replacement = body.slice(prefix.length, body.length - suffix.length);
      if (replacement && replacement !== entry.text && replacement.match(otherColor)?.[1] !== entry.text) continue;
    } else if (!otherColor.test(body) && /[=%\r\n]|🟣|🔵|🟡/u.test(body)) {
      // The CLI has no before-image. Keep partial delimiters and unfamiliar syntax.
      continue;
    }
    removed.push(stored.record);
    for (const { start, end } of [anchor, stored]) edits.push({ start, end, text: '' });
  }
  if (removed.length) {
    edits.unshift(...retainQuestionNumber(source, note), ...retainAnnotationNumber(source, note, nextAnnotationNumber(note) - 1));
  }
  return { edits, removed };
}

export function entryById(note: Note, id: string): Entry | undefined {
  const candidates = note.records.filter((stored) => stored.record.id === id);
  if (candidates.length !== 1 || note.anchors.filter((anchor) => anchor.id === id).length !== 1) return undefined;
  return note.entries.find((entry) => entry.stored === candidates[0]);
}

export function updateFields(previous: Record, fields: Fields): Record {
  const current = { ...previous, ...fields };
  if (fields.question === previous.question && fields.answer === previous.answer) return current;
  return { ...current, status: 'pending', pendingQuestion: undefined, pendingText: undefined, pendingRevision: undefined, requireRevision: undefined };
}

export function annotationById(record: Record, id: string) {
  const matches = record.annotations?.filter((item) => item.id === id);
  return matches?.length === 1 ? matches[0] : undefined;
}

export function sourceId(source?: QuoteSource) {
  return source?.annotationId ?? source?.followupId;
}

export function sourceCard(record: Record, source: QuoteSource) {
  if (source.annotationId) return annotationById(record, source.annotationId);
  if (source.followupId) return followupById(record, source.followupId);
  if (record.number !== null && (!source.rootId || source.rootId === record.id)) return record;
}

export function sourceValue(entry: Entry, source: QuoteSource) {
  const record = entry.stored?.record;
  const card = record && sourceCard(record, source);
  if (!card) return;
  if (source.field === 'excerpt') return 'quote' in card ? card.quote : card.source?.text ?? entry.text;
  if (source.field === 'annotation') return card.annotation;
  return 'question' in card ? card[source.field] : undefined;
}
