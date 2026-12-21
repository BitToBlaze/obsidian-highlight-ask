import type { QuoteSource } from './note';

function uniqueOffset(text: string, excerpt: string) {
  const offset = text.indexOf(excerpt);
  return offset >= 0 && offset === text.lastIndexOf(excerpt) ? offset : -1;
}

export function selectedQuote(body: HTMLElement) {
  const selection = body.ownerDocument.getSelection();
  if (!selection || selection.rangeCount !== 1 || selection.isCollapsed
    || !body.contains(selection.anchorNode) || !body.contains(selection.focusNode)) return undefined;
  const range = selection.getRangeAt(0);
  const selected = range.toString();
  const text = selected.trim();
  if (!text) return undefined;
  const prefix = body.ownerDocument.createRange();
  prefix.selectNodeContents(body);
  prefix.setEnd(range.startContainer, range.startOffset);
  const start = prefix.toString().length + selected.length - selected.trimStart().length;
  const fieldText = body.textContent ?? '';
  if (fieldText.slice(start, start + text.length) !== text) return undefined;
  const before = fieldText.slice(Math.max(0, start - 24), start);
  const after = fieldText.slice(start + text.length, start + text.length + 24);
  const context = uniqueOffset(fieldText, before + text + after) >= 0 ? { before, after } : undefined;
  return { start, text, fieldText, context, unique: uniqueOffset(fieldText, text) >= 0 };
}

export async function textDigest(value: string) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

function quoteOffset(source: QuoteSource, fieldText: string, digest: string) {
  if (source.digest === digest) return source.start;
  const unique = source.unique ? uniqueOffset(fieldText, source.text) : -1;
  if (unique >= 0 || !source.context) return unique;
  const { before, after } = source.context;
  const contextOffset = uniqueOffset(fieldText, before + source.text + after);
  return contextOffset < 0 ? -1 : contextOffset + before.length;
}

export async function markQuotes(body: HTMLElement, references: readonly { id: string; source?: QuoteSource }[]) {
  if (!references.length) return;
  const fieldText = body.textContent ?? '';
  const digest = await textDigest(fieldText);
  if (!body.isConnected || body.textContent !== fieldText) return;

  const ranges = references.flatMap(({ id, source }) => {
    if (!source) return [];
    const start = quoteOffset(source, fieldText, digest);
    if (start < 0) return [];
    const { text } = source;
    const end = start + text.length;
    return fieldText.slice(start, end) === text ? [{ id, start, end }] : [];
  });
  const boundaries = [...new Set(ranges.flatMap(({ start, end }) => [start, end]))].sort((a, b) => a - b);
  const spans = boundaries.slice(1).flatMap((end, index) => {
    const start = boundaries[index];
    const ids = ranges.filter((range) => range.start <= start && range.end >= end).map((range) => range.id);
    return ids.length ? [{ start, end, ids }] : [];
  });
  if (!spans.length) return;

  const doc = body.ownerDocument;
  const walker = doc.createTreeWalker(body, NodeFilter.SHOW_TEXT);
  const nodes: Text[] = [];
  for (let node = walker.nextNode(); node; node = walker.nextNode()) nodes.push(node as Text);
  const focusable = new Set<string>();
  let start = 0;
  let spanIndex = 0;
  for (const node of nodes) {
    const end = start + node.length;
    while (spans[spanIndex] && spans[spanIndex].end <= start) spanIndex += 1;
    if (spans[spanIndex] && spans[spanIndex].start < end) {
      const fragment = doc.createDocumentFragment();
      let cursor = 0;
      for (let i = spanIndex; spans[i] && spans[i].start < end; i += 1) {
        const span = spans[i];
        const from = Math.max(0, span.start - start);
        const to = Math.min(node.length, span.end - start);
        fragment.append(node.data.slice(cursor, from));
        const mark = doc.createElement('mark');
        mark.className = 'hqa-quote-mark';
        mark.dataset.referenceIds = span.ids.join(' ');
        mark.textContent = node.data.slice(from, to);
        const targetId = mark.dataset.referenceIds;
        if (!focusable.has(targetId)) {
          mark.tabIndex = 0;
          mark.setAttribute('role', 'link');
          focusable.add(targetId);
        }
        fragment.append(mark);
        cursor = to;
      }
      fragment.append(node.data.slice(cursor));
      node.replaceWith(fragment);
    }
    start = end;
  }
}
