import type { Annotation, Followup, Record as HighlightRecord } from './note';
import { ui } from './i18n';

type Reference = Annotation | Followup | HighlightRecord;

export function quoteIds(element: HTMLElement) {
  return element.dataset.referenceIds?.split(' ') ?? [];
}

export class QuotePicker {
  private dismiss?: () => void;

  close() { this.dismiss?.(); }

  bind(body: HTMLElement, list: HTMLElement, references: Reference[], record: HighlightRecord, reveal: (id: string) => void) {
    for (const mark of Array.from(body.querySelectorAll<HTMLElement>('.hqa-quote-mark'))) {
      const ids = quoteIds(mark);
      const targets = references.filter(r => ids.includes(r.id));
      const notes = targets.filter(item => 'created' in item);
      const questions = targets.filter(item => !('created' in item));
      if (notes.length) mark.addClass('hqa-has-note');
      if (questions.length) mark.addClass('hqa-has-question');
      const doc = body.ownerDocument;
      const activate = (keyboard = false) => {
        if (!mark.isConnected || !mark.getClientRects().length || doc.getSelection()?.isCollapsed === false) return;
        const jump = (id: string) => {
          this.close();
          reveal(id);
        };
        if (!notes.length || !questions.length) {
          jump((notes[0] ?? questions[questions.length - 1]).id);
          return;
        }
        this.close();
        const picker = doc.body.createDiv({ cls: 'hqa-picker', attr: { role: 'group', 'aria-label': ui.chooseCard } });
        for (const item of targets) {
          const label = 'created' in item ? ui.annotation + ' N' + item.number
            : (('revision' in item ? ui.followup : ui.question) + ' Q' + record.number);
          const text = 'created' in item ? item.annotation : item.question;
          const button = picker.createEl('button', { text: label + '  ' + (text.trim() || ui.empty) });
          button.addEventListener('click', () => jump(item.id));
        }
        const rect = mark.getBoundingClientRect();
        picker.style.left = Math.max(4, Math.min(rect.left, doc.documentElement.clientWidth - picker.offsetWidth - 6)) + 'px';
        picker.style.top = Math.max(4, rect.bottom + picker.offsetHeight <= doc.documentElement.clientHeight
          ? rect.bottom : rect.top - picker.offsetHeight) + 'px';
        const close = () => {
          picker.remove();
          doc.removeEventListener('keydown', escape, true);
          doc.removeEventListener('pointerdown', outside, true);
          list.removeEventListener('scroll', close);
          if (this.dismiss === close) this.dismiss = undefined;
        };
        const escape = (event: KeyboardEvent) => {
          if (event.key === 'Escape') {
            event.stopPropagation();
            close();
            mark.focus({ preventScroll: true });
          }
        };
        const outside = (event: PointerEvent) => { if (!picker.contains(event.target as Node)) close(); };
        const leave = () => window.setTimeout(() => {
          if (!mark.matches(':hover') && !picker.matches(':hover, :focus-within')) close();
        }, 120);
        picker.onmouseleave = leave;
        picker.addEventListener('focusout', leave);
        mark.onmouseleave = leave;
        this.dismiss = close;
        doc.addEventListener('keydown', escape, true);
        doc.addEventListener('pointerdown', outside, true);
        list.addEventListener('scroll', close);
        if (keyboard) picker.querySelector('button')?.focus();
      };
      let timer: number;
      const cancel = () => window.clearTimeout(timer);
      if (notes.length && questions.length) {
        mark.addEventListener('mouseenter', event => {
          if (!event.buttons) timer = window.setTimeout(() => {
            if (!doc.querySelector('.menu')) activate();
          }, 300);
        });
        mark.addEventListener('mouseleave', cancel);
        mark.addEventListener('pointerdown', cancel);
        mark.addEventListener('contextmenu', cancel);
      }
      mark.addEventListener('click', event => {
        if (event.button || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey || mark.closest('a')) return;
        event.preventDefault();
        event.stopPropagation();
        activate();
      });
      mark.addEventListener('keydown', event => {
        if (event.key !== 'Enter' && event.key !== ' ') return;
        event.preventDefault();
        activate(true);
      });
    }
  }
}
