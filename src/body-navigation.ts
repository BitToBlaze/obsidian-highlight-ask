import type { StateField } from '@codemirror/state';
import { Decoration, EditorView, MatchDecorator, ViewPlugin } from '@codemirror/view';
import type { ViewUpdate } from '@codemirror/view';
import type { MarkdownSectionInformation } from 'obsidian';
import { inlineText, parseNote } from './note';
import type { Color, Entry } from './note';

const embedded = '.internal-embed, .markdown-embed';

export function inEmbed(element: Element) {
  return !!element.closest(embedded);
}

export function renderedHighlightColor(element: Element): Color | undefined {
  const color = element.getAttribute('data-highlight');
  if (color !== null) return color === 'purple' || color === 'blue' || color === 'yellow' ? color : undefined;
  const text = element.textContent?.trimStart();
  if (text?.startsWith('🟡')) return 'yellow';
  if (text?.startsWith('🟣')) return 'purple';
  if (text?.startsWith('🔵')) return 'blue';
}

function coloredMarks(container: Element) {
  return Array.from(container.querySelectorAll('mark')).filter((mark) => !inEmbed(mark) && renderedHighlightColor(mark));
}

function renderedEntry(marks: HTMLElement[], mark: HTMLElement, entries: Entry[]) {
  const index = marks.indexOf(mark);
  if (index < 0 || marks.length !== entries.length || entries.some((entry, position) => {
    const candidate = marks[position];
    if (entry.color !== renderedHighlightColor(candidate)) return true;
    // Obsidian's own inline syntax can render differently from standard Markdown.
    if (/(?:\[\[|\[\^|%%|\$|<[^>]*>)/.test(entry.text)) return false;
    const text = candidate.textContent?.trim();
    const visible = candidate.getAttribute('data-highlight') === null ? text?.replace(/^(?:🟣|🔵|🟡)\uFE0F?\s*/u, '') : text;
    const expected = /[\\`*_[\]~&]/.test(entry.text) ? inlineText(entry.text) : entry.text;
    return visible?.replace(/\s+/g, ' ') !== expected.trim().replace(/\s+/g, ' ');
  })) return;
  return entries[index];
}

export function readingEntry(
  section: HTMLElement, mark: HTMLElement, info: MarkdownSectionInformation,
  source: string, entries: Entry[],
) {
  // The rendered section and the parsed note must describe the same revision.
  if (info.text.replace(/\r\n/g, '\n') !== source.replace(/\r\n/g, '\n')) return;
  // A literal HTML mark is indistinguishable from a rendered Markdown highlight.
  if (info.text.split('\n').slice(info.lineStart, info.lineEnd + 1).some((line) => /<\/?mark\b/i.test(line))) return;
  const inSection = entries.filter((entry) => entry.line - 1 >= info.lineStart && entry.line - 1 <= info.lineEnd);
  return renderedEntry(coloredMarks(section), mark, inSection);
}

type TableHighlight = {
  position: number;
  row: number;
  column: number;
  cell: { marks: HTMLElement[]; mark: HTMLElement } | { source: string; offset: number };
};

export type LiveHighlight = { offset: number } | TableHighlight;

export function liveEntry(hit: LiveHighlight, entries: Entry[]) {
  const containsOffset = (entry: Entry, offset: number) => offset >= entry.markerEnd && offset < entry.end - 2;
  if ('offset' in hit) return entries.find((entry) => containsOffset(entry, hit.offset));
  const inCell = entries.filter(({ tableCell }) => tableCell && tableCell.row === hit.row && tableCell.column === hit.column
    && tableCell.table.start <= hit.position && hit.position < tableCell.table.end);
  if ('marks' in hit.cell) return renderedEntry(hit.cell.marks, hit.cell.mark, inCell);
  const { source, offset } = hit.cell;
  const local = parseNote(source).entries;
  const cellText = (text: string) => text.replace(/\\\|/g, '|');
  if (local.length !== inCell.length || local.some((entry, index) => entry.color !== inCell[index].color
    || cellText(entry.text) !== cellText(inCell[index].text))) return;
  return inCell[local.findIndex((entry) => containsOffset(entry, offset))];
}

export function bodyClickHandler(onError: (error: unknown) => void) {
  let timer: number | undefined;
  let request = 0;
  function cancel() {
    request += 1;
    window.clearTimeout(timer);
  }

  return {
    cancel,
    enqueue(event: MouseEvent, locate: (isLatest: () => boolean) => Promise<void>, target = event.target as Element) {
      cancel();
      const current = request;
      const hasSelectedText = () => target.ownerDocument.getSelection()?.isCollapsed === false;
      if (event.defaultPrevented || event.button !== 0 || event.detail !== 1
        || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey
        || target.closest('a, .internal-link, .external-link, .cm-link, .cm-url, .cm-hmd-internal-link')
        || hasSelectedText()) return;

      // Wait for a possible second click before acting on the first.
      timer = window.setTimeout(() => {
        if (hasSelectedText()) return;
        void locate(() => current === request).catch(onError);
      }, 500);
    },
  };
}

export function liveBodyClicks(
  livePreview: StateField<boolean>,
  handle: (event: MouseEvent, editor: EditorView, hit: LiveHighlight, target: Element) => void,
) {
  const hitDecoration = Decoration.mark({ class: 'hqa-live-highlight' });
  // Locate candidates in the visible editor. The actual Markdown entry is checked on click.
  const matcher = new MatchDecorator({
    regexp: /==(?:🟣|🔵|🟡)\uFE0F?([^\r\n]+?)==/gu,
    decorate(add, _from, to, match) {
      add(to - 2 - match[1].length, to - 2, hitDecoration);
    },
  });
  const highlights = ViewPlugin.fromClass(class {
    decorations;
    private tableClick?: { hit: TableHighlight; x: number; y: number; target: Element };

    constructor(private view: EditorView) {
      this.decorations = view.state.field(livePreview, false) ? matcher.createDeco(view) : Decoration.none;
      view.dom.addEventListener('pointerdown', this.captureTableHighlight, true);
      view.dom.addEventListener('click', this.clickTableHighlight, true);
    }

    update(update: ViewUpdate) {
      if (!update.state.field(livePreview, false)) this.decorations = Decoration.none;
      else if (!update.startState.field(livePreview, false)) this.decorations = matcher.createDeco(update.view);
      else this.decorations = matcher.updateDeco(update, this.decorations);
    }

    destroy() {
      this.view.dom.removeEventListener('pointerdown', this.captureTableHighlight, true);
      this.view.dom.removeEventListener('click', this.clickTableHighlight, true);
    }

    private captureTableHighlight = (event: PointerEvent) => {
      this.tableClick = undefined;
      if (event.button !== 0 || !this.view.state.field(livePreview, false)) return;
      const target = event.target as Element;
      const widget = target.closest<HTMLElement>('.cm-table-widget');
      const cell = target.closest<HTMLTableCellElement>('td, th');
      const row = cell?.parentElement as HTMLTableRowElement | undefined;
      const outer = widget?.closest<HTMLElement>('.cm-editor');
      if (!widget || !cell || !row || inEmbed(target) || !outer || EditorView.findFromDOM(outer) !== this.view) return;
      const position = this.view.posAtDOM(widget);
      const mark = target.closest('mark');
      const liveMark = target.closest<HTMLElement>('.hqa-live-highlight');
      const editingCell = liveMark?.closest<HTMLElement>('.cm-editor');
      const cellEditor = editingCell && EditorView.findFromDOM(editingCell);
      let source: TableHighlight['cell'];
      if (mark && renderedHighlightColor(mark)) source = { marks: coloredMarks(cell), mark };
      else if (liveMark && cellEditor && cellEditor !== this.view) {
        source = { source: cellEditor.state.doc.toString(), offset: cellEditor.posAtDOM(liveMark) };
      } else return;
      // Obsidian can replace the rendered cell with an editor before the click fires.
      this.tableClick = { hit: { position, row: row.rowIndex, column: cell.cellIndex, cell: source },
        x: event.clientX, y: event.clientY, target };
    };

    private clickTableHighlight = (event: MouseEvent) => {
      const click = this.tableClick;
      this.tableClick = undefined;
      if (click && Math.hypot(event.clientX - click.x, event.clientY - click.y) <= 4) {
        handle(event, this.view, click.hit, click.target);
      }
    };
  }, { decorations: (plugin) => plugin.decorations });

  return [highlights, EditorView.domEventHandlers({
    click(event, view) {
      const target = event.target as Element;
      const mark = target.closest<HTMLElement>('.hqa-live-highlight');
      const owner = mark?.closest<HTMLElement>('.cm-editor');
      if (!mark || mark.closest('.cm-table-widget') || inEmbed(mark) || !view.state.field(livePreview, false)
        || !owner || EditorView.findFromDOM(owner) !== view) return;
      handle(event, view, { offset: view.posAtDOM(mark) }, target);
    },
  })];
}
