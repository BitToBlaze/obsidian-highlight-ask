import { Component, ItemView, MarkdownRenderer, Menu, Notice, setIcon } from 'obsidian';
import type { WorkspaceLeaf } from 'obsidian';
import type HighlightAskPlugin from './main';
import type { Target, Snapshot } from './main';
import { followupById, NoteError, sourceCard, sourceId } from './note';
import { ui } from './i18n';
import type { Annotation, QuoteSource, Fields, Followup, Range } from './note';
import { QuotePicker, quoteIds } from './quote-picker';
import { markQuotes, selectedQuote, textDigest } from './quote';
import { firstMatch, highlightMatches, previewOf, searchPattern, visibleAnswer } from './search';

// Saved workspace layouts refer to this view type independently of the plugin ID.
export const viewType = 'obsidian-highlight-qa';

export function report(error: unknown) {
  new Notice(error instanceof NoteError ? ui[error.key] : error instanceof Error ? error.message : String(error));
}

const filters = ['all', 'qa', 'annotation'] as const;
type Filter = typeof filters[number];

type Card = { target: Target; key: string; ownerKey: string; followup?: Followup; annotation?: Annotation };
type Draft = { card: Card; fields: Fields };
type CardMatch = { label: string; text: string; range: Range };
type RenderedAnswer = { body: HTMLElement; ready: Promise<void> };
type RenderedCard = {
  card: Card; element: HTMLElement; excerpt: HTMLElement; update: () => Promise<void> | undefined;
  getAnswer: (parent?: HTMLElement) => RenderedAnswer | undefined;
  showMatch: (visible: boolean, match?: CardMatch) => void;
  matches: boolean;
  pending?: Promise<void>;
};
const fields = [
  { key: 'annotation', label: ui.annotation }, { key: 'question', label: ui.question }, { key: 'answer', label: ui.answer },
] as const;

function followupKey(ownerKey: string, id: string) {
  return ownerKey + ':' + id;
}

function cardSource(card: Card) {
  return (card.annotation ?? card.followup ?? card.target.entry.stored?.record)?.source;
}

function excerptOf(card: Card) {
  return card.annotation?.quote ?? card.followup?.quote ?? cardSource(card)?.text ?? card.target.entry.text;
}

function cardLabels(card: Card) {
  if (card.annotation) return { type: ui.annotation, edit: ui.editAnnotation, remove: ui.removeAnnotation, focus: 'annotation' };
  if (card.followup) return {
    type: card.followup.status === 'answered' ? ui.answeredFollowup : ui.pendingFollowup,
    edit: ui.editFollowup, remove: ui.removeFollowup, focus: 'question',
  };
  return { type: ui.qaCard, edit: ui.edit, remove: ui.removeQa, focus: 'question' };
}

function cardFields(card: Card) {
  return fields.filter(({ key }) => (key === 'annotation') === !!card.annotation);
}

function cardsFor(target: Target, ownerKey: string): Card[] {
  const record = target.entry.stored?.record;
  const root = { target, key: ownerKey, ownerKey };
  const cards: Card[] = [];
  const notes = record?.annotations ?? [];
  const children = record?.followups ?? [];
  const emitQuestions = (id?: string) => {
    const belongs = (source?: QuoteSource) => id ? source?.annotationId === id
      : !notes.some(item => item.id === source?.annotationId);
    if (target.entry.color !== 'yellow' && belongs(record?.source)) cards.push(root);
    if (!record || !id) return;
    children.forEach((followup, index) => {
      if (belongs(followup.source)) emitChild(followup, index);
    });
  };
  const emitChild = (followup: Followup, index: number) => {
    const key = followupKey(ownerKey, record && followupById(record, followup.id) ? followup.id : 'position-' + index);
    cards.push({ target, key, ownerKey, followup });
  };
  emitQuestions();
  for (const annotation of notes) {
    cards.push({ target, key: followupKey(ownerKey, annotation.id), ownerKey, annotation });
    emitQuestions(annotation.id);
  }
  children.forEach((item, index) => {
    if (!notes.some(n => n.id === item.source?.annotationId)) emitChild(item, index);
  });
  return cards;
}

function findMatch(pattern: RegExp, label: string, text = ''): CardMatch | undefined {
  const range = firstMatch(text, pattern);
  return range && { label, text, range };
}

function savedText(value?: string) {
  // Some older notes stored the Chinese placeholder. Never translate actual saved text.
  return value?.trim() === '待填写' ? undefined : value;
}

function revealOffset(start: number, end: number, visibleStart: number, visibleEnd: number) {
  if (start < visibleStart) return start - visibleStart;
  if (end > visibleEnd) return Math.min(start - visibleStart, end - visibleEnd);
  return 0;
}

export class HighlightView extends ItemView {
  private snapshot: Snapshot | null = null;
  private initialized = false;
  private expanded = new Set<string>();
  private cards = new Map<string, RenderedCard>();
  private locatedBodyKey: string | undefined;
  private drafts = new Map<Snapshot['file'], Map<string, Draft>>();
  private rendering: Component | null = null;
  private toolbar?: HTMLElement;
  private searchInput?: HTMLInputElement;
  private clearSearchButton?: HTMLButtonElement;
  private collapseCardsButton?: HTMLButtonElement;
  private searchStatus?: HTMLElement;
  private cardList?: HTMLElement;
  private pattern?: RegExp;
  private filter: Filter = 'all';
  private filters = new Map<Filter, HTMLButtonElement>();
  private picker = new QuotePicker();

  constructor(leaf: WorkspaceLeaf, private plugin: HighlightAskPlugin) { super(leaf); }

  getViewType() { return viewType; }
  getDisplayText() { return ui.title; }
  getIcon() { return 'highlighter'; }

  async onOpen() {
    this.contentEl.addClass('hqa-view');
    await this.plugin.refresh();
  }

  async revealCard(id: string, sourceId?: string, quoteId?: string) {
    const key = sourceId ? followupKey(id, sourceId) : id;
    const target = this.cards.get(key);
    if (!target || !await this.restoreIfFiltered(target) || this.cards.get(key) !== target) return false;
    const card = target;
    await card.update();
    if (this.cards.get(key) !== card) return false;
    this.contentEl.querySelectorAll('.hqa-quote-located').forEach((mark) => mark.classList.remove('hqa-quote-located'));
    const marks = quoteId
      ? Array.from(card.element.querySelectorAll<HTMLElement>('.hqa-quote-mark')).filter((mark) => quoteIds(mark).includes(quoteId) && mark.getClientRects().length > 0)
      : [];
    marks.forEach((mark) => mark.classList.add('hqa-quote-located'));
    if (quoteId && !marks.length) {
      const origin = this.cards.get(quoteId === id ? id : followupKey(id, quoteId));
      const field = origin && cardSource(origin.card)?.field;
      const hidden = !this.expanded.has(key) && field !== 'excerpt' && field !== 'annotation';
      new Notice(hidden ? ui.showQuote : ui.quoteChanged);
    }
    this.locate(card);
    card.element.focus({ preventScroll: true });
    this.scrollToCard(card, marks[0]);
    return true;
  }

  async revealBodyHighlight(start: number, isCurrent: () => boolean) {
    const matches = [...this.cards.values()].filter(({ card }) => !card.followup && card.target.entry.start === start
      && (card.target.entry.color === 'yellow' ? !!card.annotation : !card.annotation));
    const [match] = matches;
    if (!match || !await this.restoreIfFiltered(match, isCurrent)
      || !isCurrent() || this.cards.get(match.card.key) !== match) return false;
    this.expanded.add(match.card.key);
    this.updateCollapseCardsButton();
    await match.update();
    if (!isCurrent() || this.cards.get(match.card.key) !== match
      || match.element.hidden || !this.expanded.has(match.card.key)) return false;
    this.locate(match);
    const list = this.cardList!;
    const bounds = match.element.getBoundingClientRect();
    const top = list.getBoundingClientRect().top + list.clientTop;
    list.scrollTop += revealOffset(bounds.top, bounds.bottom, top, top + list.clientHeight);
    return true;
  }

  private locate(match: RenderedCard) {
    const { key } = match.card;
    if (this.locatedBodyKey) this.cards.get(this.locatedBodyKey)?.element.removeClass('hqa-body-located');
    this.locatedBodyKey = key;
    match.element.addClass('hqa-body-located');
  }

  private scrollToCard(card: RenderedCard, quote?: HTMLElement) {
    const list = this.cardList!;
    const target = quote ?? (card.element.offsetHeight <= list.clientHeight ? card.element : card.excerpt);
    // A quoted table cell can be inside its own scroller. Stop at the card list.
    for (let pane = target.parentElement; pane; pane = pane.parentElement) {
      if (pane.scrollWidth > pane.clientWidth || pane.scrollHeight > pane.clientHeight) {
        const bounds = target.getBoundingClientRect();
        const viewport = pane.getBoundingClientRect();
        const left = viewport.left + pane.clientLeft;
        const top = viewport.top + pane.clientTop;
        pane.scrollLeft += revealOffset(bounds.left, bounds.right, left, left + pane.clientWidth);
        pane.scrollTop += revealOffset(bounds.top, bounds.bottom, top, top + pane.clientHeight);
      }
      if (pane === list) break;
    }
  }

  show(snapshot: Snapshot | null) {
    if (this.initialized && this.snapshot?.file === snapshot?.file && this.snapshot?.source === snapshot?.source) return;
    this.initialized = true;
    if (this.snapshot?.file !== snapshot?.file) {
      this.expanded.clear();
      this.filter = 'all';
      this.locatedBodyKey = undefined;
      if (this.searchInput) this.searchInput.value = '';
    } else if (this.locatedBodyKey?.startsWith('offset-')) {
      const previous = this.cards.get(this.locatedBodyKey)?.card.target.entry;
      if (!previous || this.snapshot?.source.slice(0, previous.end) !== snapshot?.source.slice(0, previous.end)) {
        this.locatedBodyKey = undefined;
      }
    }
    this.snapshot = snapshot;
    this.render();
    if (this.locatedBodyKey && !this.cards.has(this.locatedBodyKey)) this.locatedBodyKey = undefined;
  }

  private createSearchControls() {
    this.toolbar = this.contentEl.createDiv({ cls: 'hqa-search' });
    const row = this.toolbar.createDiv({ cls: 'hqa-search-row' });
    this.searchInput = row.createEl('input', {
      type: 'text', placeholder: ui.search, attr: { 'aria-label': ui.search },
    });
    this.searchInput.addEventListener('input', () => {
      const previous = this.pattern?.source;
      this.filterCards();
      if (this.cardList && previous !== this.pattern?.source) this.cardList.scrollTop = 0;
    });
    this.clearSearchButton = this.action(row, 'x', ui.clearSearch, () => {
      this.clearSearch();
      if (this.cardList) this.cardList.scrollTop = 0;
      this.searchInput?.focus();
    });
    this.collapseCardsButton = row.createEl('button', {
      cls: 'clickable-icon hqa-icon hqa-collapse-cards', attr: { type: 'button' },
    });
    setIcon(this.collapseCardsButton, 'chevrons-up');
    this.collapseCardsButton.addEventListener('click', () => this.collapseVisibleCards());
    const filterRow = this.toolbar.createDiv({ cls: 'hqa-filters' });
    for (const name of filters) {
      const button = filterRow.createEl('button', { attr: { type: 'button', 'aria-label': ui[name] } });
      this.filters.set(name, button);
      button.addEventListener('click', () => {
        this.filter = name;
        this.filterCards();
        this.cardList!.scrollTop = 0;
      });
    }
    this.searchStatus = this.toolbar.createDiv({ cls: 'hqa-search-status', attr: { role: 'status' } });
    this.cardList = this.contentEl.createDiv({ cls: 'hqa-card-list' });
  }

  private *visibleExpandedCards() {
    for (const key of this.expanded) {
      const rendered = this.cards.get(key);
      if (rendered && !rendered.element.hidden) yield rendered;
    }
  }

  private updateCollapseCardsButton() {
    const button = this.collapseCardsButton;
    if (!button) return;
    button.disabled = this.visibleExpandedCards().next().done === true;
    const label = this.pattern ? ui.collapseMatches : ui.collapseAll;
    if (button.title === label) return;
    button.title = label;
    button.setAttribute('aria-label', label);
  }

  private collapseVisibleCards() {
    const list = this.cardList!;
    const viewport = list.getBoundingClientRect();
    let anchor: HTMLElement | undefined;
    let top = viewport.top;
    for (const { element } of this.cards.values()) {
      if (element.hidden) continue;
      const bounds = element.getBoundingClientRect();
      if (bounds.top >= viewport.bottom) break;
      if (bounds.bottom <= viewport.top) continue;
      anchor = element;
      // Bring the excerpt back into view if only the end of a long answer was visible.
      top = Math.max(viewport.top, bounds.top);
      break;
    }
    for (const rendered of this.visibleExpandedCards()) {
      this.expanded.delete(rendered.card.key);
      void rendered.update()?.catch(report);
    }
    this.updateCollapseCardsButton();
    if (anchor) {
      const shift = anchor.getBoundingClientRect().top - top;
      list.scrollTop += shift;
    }
  }

  private clearSearch() {
    if (!this.searchInput) return;
    this.searchInput.value = '';
    this.filterCards();
  }

  private async restoreIfFiltered(target: RenderedCard, isCurrent = () => true) {
    const current = () => isCurrent() && this.cards.get(target.card.key) === target;
    while (current() && target.pending) await target.pending;
    if (!current()) return false;
    if (!this.accepts(target.card)) this.filter = 'all';
    if (!target.matches) this.clearSearch();
    else if (target.element.hidden) this.filterCards();
    while (current() && target.pending) await target.pending;
    if (!current()) return false;
    return true;
  }

  private accepts(card: Card) {
    return this.filter === 'all' || this.filter === (card.annotation ? 'annotation' : 'qa');
  }

  private filterCards() {
    this.picker.close();
    const pattern = this.pattern = searchPattern(this.searchInput?.value ?? '');
    const snapshot = this.snapshot;
    if (this.clearSearchButton) this.clearSearchButton.hidden = !this.searchInput?.value;

    let remaining = 0;
    for (const rendered of this.cards.values()) {
      rendered.pending = undefined;
      const { card } = rendered;
      const record = card.followup ?? card.target.entry.stored?.record;
      const number = card.annotation ? 'N' + card.annotation.number : 'Q' + card.target.entry.stored?.record.number;
      const match = pattern && (
        findMatch(pattern, cardSource(card) || card.followup ? ui.quote : ui.highlight, excerptOf(card))
        ?? (card.annotation ? findMatch(pattern, ui.annotation, savedText(card.annotation.annotation))
          : findMatch(pattern, card.followup ? ui.followup : ui.question, savedText(record?.question)))
        ?? findMatch(pattern, ui.number, number)
      );
      rendered.showMatch(!pattern || !!match, match);
      if (!pattern || match) continue;
      const answer = rendered.getAnswer();
      if (!answer) continue;
      remaining++;
      const task = answer.ready.then(() => {
        if (this.pattern !== pattern || this.cards.get(card.key) !== rendered) return;
        const result = findMatch(pattern, ui.answer, visibleAnswer(answer.body));
        rendered.showMatch(!!result, result);
      }).catch(report).finally(() => {
        if (rendered.pending !== task) return;
        rendered.pending = undefined;
        if (this.snapshot === snapshot && this.pattern === pattern) this.updateSearchControls(--remaining);
      });
      rendered.pending = task;
    }
    this.updateSearchControls(remaining);
  }

  private updateSearchControls(remaining: number) {
    this.updateCollapseCardsButton();
    const matched = [...this.cards.values()].filter(c => c.matches);
    const notes = matched.filter(c => c.card.annotation).length;
    const count = matched.filter(c => !c.element.hidden).length;
    for (const [name, button] of this.filters) {
      const total = name === 'all' ? matched.length : name === 'annotation' ? notes : matched.length - notes;
      button.textContent = ui[name] + ' ' + total;
      button.setAttribute('aria-pressed', String(this.filter === name));
    }
    if (!this.searchStatus) return;
    this.searchStatus.hidden = !this.pattern && (this.filter === 'all' || count > 0 || !this.cards.size);
    const message = count ? ui.matches(count)
      : remaining ? ui.searching : ui.noMatches;
    if (this.searchStatus.textContent !== message) this.searchStatus.textContent = message;
    const empty = this.cardList?.querySelector<HTMLElement>('.hqa-no-cards');
    if (empty) empty.hidden = !!this.pattern;
  }

  private render() {
    this.picker.close();
    if (this.rendering) this.removeChild(this.rendering);
    this.rendering = this.addChild(new Component());
    this.cards.clear();
    if (!this.cardList) this.createSearchControls();
    const list = this.cardList!;
    list.empty();
    const snapshot = this.snapshot;
    if (this.toolbar) this.toolbar.hidden = !snapshot;
    if (!snapshot) {
      list.createDiv({ cls: 'hqa-empty', text: ui.noNote });
      this.filterCards();
      return;
    }
    const { entries, records, anchors } = snapshot.note;
    if (!entries.length) {
      this.drafts.delete(snapshot.file);
      const empty = list.createDiv({ cls: 'hqa-empty', text: ui.noCards });
      // Keep the ordinary empty-note message for a blank search.
      empty.classList.add('hqa-no-cards');
      this.filterCards();
      return;
    }
    const ids = new Map<string, number>();
    for (const { record } of records) ids.set(record.id, (ids.get(record.id) ?? 0) + 1);
    for (const { id } of anchors) ids.set(id, (ids.get(id) ?? 0) + 1);
    const container = list.createDiv({ cls: 'hqa-cards' });
    for (const entry of entries) {
      const record = entry.stored?.record;
      // A stable ID must have just one record and one matching anchor.
      const ownerKey = record && ids.get(record.id) === 2 ? record.id : 'offset-' + entry.start;
      const target = { snapshot, entry };
      for (const card of cardsFor(target, ownerKey)) {
        this.keepAnnotationState(card);
        this.renderCard(container, card);
      }
    }
    const drafts = this.drafts.get(snapshot.file);
    for (const key of drafts?.keys() ?? []) if (!this.cards.has(key)) drafts?.delete(key);
    this.filterCards();
  }

  // Removing a question rotates its owner ID. Surviving notes keep their own identity.
  private keepAnnotationState(card: Card) {
    const { annotation, target, key } = card;
    if (!annotation) return;
    const drafts = this.drafts.get(target.snapshot.file);
    const suffix = ':' + annotation.id;
    for (const [oldKey, draft] of drafts ?? []) {
      if (oldKey === key || !oldKey.endsWith(suffix) || !draft.card.annotation) continue;
      drafts?.delete(oldKey);
      drafts?.set(key, { ...draft, card: { ...card, annotation: draft.card.annotation } });
    }
    for (const oldKey of this.expanded) {
      if (oldKey !== key && oldKey.endsWith(suffix)) {
        this.expanded.delete(oldKey);
        this.expanded.add(key);
      }
    }
  }

  private renderCard(container: HTMLElement, card: Card) {
    const { target, followup, annotation, key, ownerKey } = card;
    const { snapshot, entry } = target;
    const quoted = cardSource(card);
    const labels = cardLabels(card);
    const color = annotation ? 'yellow' : followup ? (followup.status === 'answered' ? 'blue' : 'purple') : entry.color;
    const record = entry.stored?.record;
    const number = record?.id === ownerKey ? record.number : null;
    const numbered = (label: string) => annotation ? 'N' + annotation.number + '·' + label : number == null ? label : `Q${number}·${label}`;
    const element = container.createEl('article', {
      cls: ['hqa-card', ...(this.locatedBodyKey === key ? ['hqa-body-located'] : [])],
      attr: {
        'data-card-id': key,
        'aria-label': numbered(labels.type),
        tabindex: '-1',
      },
    });
    const excerpt = element.createDiv({ cls: 'hqa-field hqa-excerpt hqa-' + color });
    const header = excerpt.createDiv({ cls: 'hqa-excerpt-header' });
    const heading = header.createSpan({ cls: 'hqa-label', text: numbered(followup || quoted ? ui.quote : ui.highlight) });
    if (annotation) {
      const d = new Date(annotation.created);
      const two = (n: number) => String(n).padStart(2, '0');
      header.createEl('time', { text: two(d.getMonth() + 1) + '/' + two(d.getDate()) + ' ' + two(d.getHours()) + ':' + two(d.getMinutes()) });
    }
    const actions = header.createDiv({ cls: 'hqa-actions', attr: { role: 'group', 'aria-label': ui.actions } });
    const missing = quoted && record && !sourceCard(record, quoted);
    this.action(actions, 'locate-fixed', (followup || quoted) && !missing ? ui.locateSource : ui.locateHighlight, async () => {
      if (missing || (!followup && !quoted)) return this.plugin.jump(target);
      const from = sourceId(quoted);
      const id = annotation?.id ?? followup?.id ?? ownerKey;
      if (!await this.revealCard(ownerKey, from, quoted ? id : undefined)) throw new Error(ui.sourceMissing);
    });
    if (annotation) this.action(actions, 'plus', ui.addAnnotation, async () => {
      const id = await this.plugin.capture(target, 'annotation', undefined, annotation);
      if (this.snapshot?.file === snapshot.file) await this.editCreated(id);
    });
    this.action(actions, 'pencil', labels.edit, () => this.editCard(card));
    this.action(actions, 'eraser', labels.remove, async () => {
      if (annotation) await this.plugin.changeAnnotation(target, annotation);
      else if (followup) await this.plugin.deleteFollowup(target, followup);
      else if (!await this.plugin.deleteQuestion(target)) return;
      this.expanded.delete(key);
      this.drafts.get(snapshot.file)?.delete(key);
      await this.plugin.refresh();
    }).addClass('hqa-danger');

    const toggle = this.action(actions, 'chevron-down', ui.expand, async () => {
      if (this.expanded.has(key)) this.expanded.delete(key);
      else this.expanded.add(key);
      this.updateCollapseCardsButton();
      await update();
    });
    const detailsId = 'hqa-' + crypto.randomUUID();
    toggle.setAttribute('aria-controls', detailsId);
    const excerptText = excerpt.createDiv({ cls: 'hqa-text', text: excerptOf(card) });
    if (missing) excerpt.createDiv({ cls: 'hqa-blank', text: ui.sourceDeleted });
    const preview = element.createDiv({ cls: 'hqa-search-preview' });
    const details = element.createDiv({ cls: 'hqa-details', attr: { id: detailsId } });
    const rendering = this.rendering!;
    const answerValue = !annotation && savedText((followup ?? record)?.answer);
    let answer: RenderedAnswer | undefined;
    const getAnswer = (parent?: HTMLElement) => {
      if (!answerValue) return;
      if (!answer) {
        // Search can render a collapsed answer before it has a parent in the pop-out window.
        const body = element.doc.adoptNode(createDiv({ cls: ['hqa-answer-content', 'markdown-rendered'] }));
        parent?.append(body);
        const ready = MarkdownRenderer.render(this.app, answerValue, body, snapshot.file.path, rendering)
          .catch(() => { body.textContent = answerValue; });
        body.addEventListener('toggle', () => {
          if (this.pattern && body.isConnected) this.filterCards();
        }, true);
        answer = { body, ready };
      } else if (parent) parent.append(answer.body);
      return answer;
    };
    const values = new Map<HTMLElement, boolean>([[excerptText, false], [heading, false]]);
    const applied = new WeakMap<HTMLElement, RegExp | undefined>();
    const mark = (body: HTMLElement, markdown: boolean) => {
      const pattern = this.pattern;
      if (applied.get(body) === pattern) return;
      highlightMatches(body, pattern, markdown);
      applied.set(body, pattern);
    };
    let match: CardMatch | undefined;
    const updateSearchDisplay = () => {
      const open = this.expanded.has(key);
      // A match preview replaces the two-line annotation summary while collapsed.
      if (annotation) {
        if (summary) summary.hidden = open || !!match;
        details.hidden = !open && (!!summary || !!match);
      }
      preview.hidden = open || !match;
      preview.empty();
      if (!open && match) {
        const { before, match: word, after } = previewOf(match.text, match.range);
        preview.createSpan({ cls: 'hqa-label', text: match.label });
        const text = preview.createDiv({ cls: 'hqa-text' });
        text.append(before);
        text.createEl('mark', { cls: 'hqa-search-match', text: word });
        text.append(after);
      }
      if (open || !element.hidden) {
        for (const [body, markdown] of values) {
          // A collapsed card shows its hit in the preview.
          if (open) mark(body, markdown);
          else if (body === excerptText || body === heading) {
            highlightMatches(body, undefined);
            applied.delete(body);
          }
        }
      }
    };
    if (!this.draftFor(card)) void this.bindQuote(excerptText, card, 'excerpt').then(() => {
      if (excerptText.isConnected && this.expanded.has(key)) mark(excerptText, false);
    }).catch(report);
    const summary = annotation && this.draftFor(card) ? element.createDiv({ cls: 'hqa-field hqa-annotation hqa-summary' }) : undefined;
    if (summary) {
      summary.createSpan({ cls: 'hqa-label', text: ui.annotation });
      summary.createDiv({ cls: 'hqa-text', text: this.draftFor(card)?.fields.annotation || ui.empty });
    }
    let ready: Promise<void> | undefined;
    const update = () => {
      const open = this.expanded.has(key);
      const label = open ? ui.collapse : ui.expand;
      if (summary) {
        summary.lastElementChild!.textContent = this.draftFor(card)?.fields.annotation || ui.empty;
      }
      details.hidden = !open && (!annotation || !!summary);
      details.classList.toggle('hqa-summary', !open && !!annotation);
      toggle.title = label;
      toggle.setAttribute('aria-label', label);
      toggle.setAttribute('aria-expanded', String(open));
      setIcon(toggle, open ? 'chevron-up' : 'chevron-down');
      if (!details.hidden && !ready) ready = this.renderDetails(details, card, getAnswer, (body, markdown) => {
        values.set(body, markdown);
        if (this.expanded.has(key)) mark(body, markdown);
      });
      updateSearchDisplay();
      return open ? ready : undefined;
    };
    const rendered: RenderedCard = { card, element, excerpt, update, getAnswer, matches: true, showMatch: (visible, result) => {
      rendered.matches = visible;
      element.hidden = !visible || !this.accepts(card);
      match = result;
      if (visible) updateSearchDisplay();
    } };
    this.cards.set(key, rendered);
    void update()?.catch(report);
  }

  private action(container: HTMLElement, icon: string, title: string, run: () => Promise<void> | void) {
    const button = container.createEl('button', { cls: 'clickable-icon hqa-icon', attr: { type: 'button', title, 'aria-label': title } });
    setIcon(button, icon);
    button.addEventListener('click', () => void Promise.resolve().then(run).catch(report));
    return button;
  }

  private async renderDetails(container: HTMLElement, card: Card, getAnswer: RenderedCard['getAnswer'],
    onValueReady: (body: HTMLElement, markdown: boolean) => void) {
    const draft = this.draftFor(card);
    if (draft) {
      this.renderEditor(container, draft);
      return;
    }
    const record = card.followup ?? card.target.entry.stored?.record;
    await Promise.all(cardFields(card).map(({ key, label }) => {
      const field = container.createDiv({ cls: 'hqa-field hqa-' + key });
      field.createSpan({ cls: 'hqa-label', text: key === 'question' && card.followup ? ui.followup : label });
      return this.renderValue(field, card, key, card.annotation?.annotation ?? record?.[key], getAnswer, onValueReady);
    }));
  }

  private async renderValue(field: HTMLElement, card: Card, key: keyof Fields, value: string | undefined,
    getAnswer: RenderedCard['getAnswer'], onValueReady: (body: HTMLElement, markdown: boolean) => void) {
    const answer = key === 'answer' ? getAnswer(field) : undefined;
    const saved = savedText(value);
    const body = answer?.body ?? field.createDiv({ cls: saved ? 'hqa-text' : 'hqa-text hqa-blank', text: saved || ui.empty });
    if (answer) await answer.ready;
    if (!body.isConnected || !saved?.trim()) return;
    await this.bindQuote(body, card, key);
    if (body.isConnected) onValueReady(body, !!answer);
  }

  async editCreated(id: string) {
    await this.plugin.refresh();
    const created = [...this.cards.values()].find(({ card }) =>
      (card.annotation?.id ?? card.followup?.id ?? card.key) === id);
    if (created && await this.restoreIfFiltered(created)) this.editCard(created.card);
  }

  private async bindQuote(body: HTMLElement, card: Card, key: QuoteSource['field']) {
    const { target, ownerKey, annotation, followup } = card;
    const record = target.entry.stored?.record;
    if (!record || this.draftFor(card)) return;
    body.addClass('hqa-selectable');
    body.addEventListener('contextmenu', event => {
      this.picker.close();
      const selection = selectedQuote(body);
      if (!selection || this.draftFor(card) || !body.isConnected) return;
      event.preventDefault();
      event.stopPropagation();
      const menu = new Menu();
      const create = async (kind: 'annotation' | 'question') => {
        const digest = await textDigest(selection.fieldText);
        if (!body.isConnected || this.draftFor(card) || this.snapshot?.file !== target.snapshot.file) return;
        const id = await this.plugin.capture(target, kind, {
          field: key, start: selection.start, text: selection.text, digest, context: selection.context, unique: selection.unique,
          followupId: followup?.id, annotationId: annotation?.id, rootId: annotation || followup ? undefined : record.id,
        });
        if (this.snapshot?.file === target.snapshot.file) await this.editCreated(id);
      };
      menu.addItem(action => action.setTitle(ui.followup).setIcon('message-circle').onClick(() => void create('question').catch(report)));
      if (key !== 'annotation') menu.addItem(action => action.setTitle(ui.annotation).setIcon('pencil').onClick(() => void create('annotation').catch(report)));
      menu.showAtMouseEvent(event);
    });

    const references = [record, ...(record.followups ?? []), ...(record.annotations ?? [])].filter(item =>
      item.source?.field === key && sourceCard(record, item.source) === (annotation ?? followup ?? record));
    if (!references.length) return;
    await markQuotes(body, references);
    if (!body.isConnected) return;
    this.picker.bind(body, this.cardList!, references, record, id => {
      void this.revealCard(ownerKey, id === record.id ? undefined : id).catch(report);
    });
  }

  async onClose() { this.picker.close(); }

  private draftFor(card: Card) {
    return this.drafts.get(card.target.snapshot.file)?.get(card.key);
  }

  private editCard(card: Card) {
    if (this.snapshot?.file !== card.target.snapshot.file) return;
    const record = card.followup ?? card.target.entry.stored?.record;
    const file = card.target.snapshot.file;
    const draft = this.draftFor(card);
    if (!draft) {
      const drafts = this.drafts.get(file) ?? new Map<string, Draft>();
      drafts.set(card.key, { card, fields: { annotation: card.annotation?.annotation ?? record?.annotation ?? '', question: record?.question ?? '', answer: record?.answer ?? '' } });
      this.drafts.set(file, drafts);
    }
    this.expanded.add(card.key);
    this.render();
    const name = cardLabels(card).focus;
    const input = this.cards.get(card.key)?.element.querySelector<HTMLTextAreaElement>('textarea[name="' + name + '"]');
    input?.focus();
  }

  private renderEditor(container: HTMLElement, draft: Draft) {
    const { card } = draft;
    const drafts = this.drafts.get(card.target.snapshot.file);
    const form = container.createEl('form', { cls: 'hqa-form' });
    for (const { key, label } of cardFields(card)) {
      const field = form.createEl('label', { cls: 'hqa-field hqa-' + key });
      field.createSpan({ cls: 'hqa-label', text: key === 'question' && card.followup ? ui.followup : label });
      const input = field.createEl('textarea', { attr: { rows: key === 'answer' ? 5 : 2, name: key, placeholder: ui.empty } });
      input.value = draft.fields[key];
      input.addEventListener('input', () => { draft.fields[key] = input.value; });
    }
    const actions = form.createDiv({ cls: 'hqa-edit-actions' });
    actions.createEl('button', { text: ui.close, attr: { type: 'button' } }).addEventListener('click', () => {
      if (this.draftFor(card) === draft) drafts?.delete(card.key);
      this.render();
    });
    const save = actions.createEl('button', { cls: 'mod-cta', text: ui.save, attr: { type: 'submit' } });
    form.addEventListener('submit', (event) => {
      event.preventDefault();
      save.disabled = true;
      const pending = card.annotation ? this.plugin.changeAnnotation(card.target, card.annotation, draft.fields.annotation)
        : card.followup ? this.plugin.saveFollowup(card.target, card.followup, draft.fields)
        : this.plugin.save(card.target, draft.fields);
      void pending.then(async (id) => {
        if (id && this.snapshot?.file === card.target.snapshot.file && this.expanded.delete(card.key)) {
          this.expanded.add(id);
        }
        if (this.draftFor(card) === draft) drafts?.delete(card.key);
        await this.plugin.refresh();
        this.render();
      }).catch(report).finally(() => { save.disabled = false; });
    });
  }
}
