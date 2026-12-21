import type { Range } from './note';

export function searchPattern(query: string) {
  const literal = query.trim();
  return literal ? new RegExp(literal.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'giu') : undefined;
}

export function firstMatch(text: string, pattern: RegExp) {
  const match = text.matchAll(pattern).next().value;
  return match && { start: match.index, end: match.index + match[0].length };
}

export function previewOf(text: string, match: Range) {
  const start = Math.max(0, match.start - 18);
  const end = Math.min(text.length, match.end + 24);
  return {
    before: (start ? '…' : '') + text.slice(start, match.start),
    match: text.slice(match.start, match.end),
    after: text.slice(match.end, end) + (end < text.length ? '…' : ''),
  };
}

type TextPart = Range & { node: Text; offset: number; foldedLength?: number };
const block = /^(ADDRESS|ARTICLE|ASIDE|BLOCKQUOTE|BR|DD|DETAILS|DIV|DL|DT|FIGCAPTION|FIGURE|FOOTER|H[1-6]|HEADER|HR|LI|MAIN|OL|P|PRE|SECTION|TABLE|TBODY|TD|TH|THEAD|TR|UL)$/;
const hidden = '[hidden], [aria-hidden="true"], style, script, .internal-embed, .markdown-embed, .footnote-backref';

// Project the rendered answer and keep the offsets of its actual text nodes.
// Line and cell boundaries separate matches. Inline styles retain continuity.
function project(body: HTMLElement, markdown: boolean) {
  const parts: TextPart[] = [];
  let text = '';
  const boundary = () => {
    if (text && !text.endsWith('\n')) text += '\n';
  };
  const append = (node: Text, data: string, offset: number, foldedLength?: number) => {
    const start = text.length;
    text += data;
    parts.push({ node, offset, start, end: text.length, foldedLength });
  };
  const visit = (node: Node, preserve: boolean) => {
    if (node.nodeType === 3) {
      const leaf = node as Text;
      if (preserve) {
        if (leaf.data) append(leaf, leaf.data, 0);
        return;
      }
      for (const token of leaf.data.matchAll(/[^ \t\r\n\f]+|[ \t\r\n\f]+/g)) {
        if (/[ \t\r\n\f]/.test(token[0][0])) {
          if (text && !/[ \n]$/.test(text)) append(leaf, ' ', token.index, token[0].length);
        } else append(leaf, token[0], token.index);
      }
      return;
    }
    if (node.nodeType !== 1) return;
    const element = node as HTMLElement;
    if (markdown && (element.matches(hidden) || element.style?.display === 'none' || element.style?.visibility === 'hidden')) {
      if (element.matches('.internal-embed, .markdown-embed')) boundary();
      return;
    }
    const breaks = markdown && block.test(element.tagName);
    if (breaks) boundary();
    const children = markdown && element.tagName === 'DETAILS' && !element.hasAttribute('open')
      ? Array.from(element.children).filter((child) => child.tagName === 'SUMMARY').slice(0, 1)
      : Array.from(element.childNodes);
    children.forEach((child) => visit(child, preserve || element.tagName === 'PRE'));
    if (breaks) boundary();
  };
  body.childNodes.forEach((child) => visit(child, !markdown));
  return { text, parts };
}

export function visibleAnswer(body: HTMLElement) {
  return project(body, true).text.trim();
}

export function highlightMatches(body: HTMLElement, pattern: RegExp | undefined, markdown = false) {
  const changed = new Set<Node>();
  body.querySelectorAll('mark.hqa-search-match').forEach((mark) => {
    if (mark.parentNode) changed.add(mark.parentNode);
    mark.replaceWith(...Array.from(mark.childNodes));
  });
  changed.forEach((parent) => parent.normalize());
  if (!pattern) return;

  const { text, parts } = project(body, markdown);
  const matches = Array.from(text.matchAll(pattern), (match) => ({
    start: match.index, end: match.index + match[0].length,
  }));
  const selections = new Map<Text, (Range & { matchIndex: number })[]>();
  let first = 0;
  for (const { node, start, end, offset, foldedLength } of parts) {
    while (matches[first]?.end <= start) first++;
    for (let i = first; matches[i]?.start < end; i++) {
      const match = matches[i];
      const from = offset + Math.max(start, match.start) - start;
      const to = offset + (foldedLength ?? Math.min(end, match.end) - start);
      const ranges = selections.get(node) ?? [];
      const previous = ranges.at(-1);
      if (previous?.end === from && previous.matchIndex === i) previous.end = to;
      else ranges.push({ start: from, end: to, matchIndex: i });
      selections.set(node, ranges);
    }
  }
  const doc = body.ownerDocument;
  for (const [node, ranges] of selections) {
    const fragment = doc.createDocumentFragment();
    let cursor = 0;
    for (const { start, end } of ranges) {
      fragment.append(node.data.slice(cursor, start));
      const mark = doc.createElement('mark');
      mark.className = 'hqa-search-match';
      mark.textContent = node.data.slice(start, end);
      fragment.append(mark);
      cursor = end;
    }
    fragment.append(node.data.slice(cursor));
    node.replaceWith(fragment);
  }
}
