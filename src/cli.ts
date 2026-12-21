import { createHash, randomUUID } from 'node:crypto';
import { lstatSync, readFileSync, realpathSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { dirname, extname, join } from 'node:path';
import { applyEdits, assignQuestionNumbers, cancellations, cardAction, entryById, followupById, parseNote, sourceCard, sourceId, writeRecord } from './note';
import type { Entry, Followup, Note, QuoteSource, Record as HighlightRecord } from './note';
import { isNoteLocked, lockNote, noteBusyMessage } from './note-lock';

const revision = (source: string) => createHash('sha256').update(source).digest('hex');

function sources(record: HighlightRecord, quote?: QuoteSource) {
  const chain = [];
  const seen = new Set<string>();
  while (quote) {
    const parent = sourceCard(record, quote);
    if (!parent || seen.has(parent.id)) {
      chain.push(null);
      break;
    }
    seen.add(parent.id);
    if ('quote' in parent) chain.push(parent);
    else chain.push([parent.id, parent.source, parent.question, parent.answer]);
    quote = parent.source;
  }
  return chain;
}

function questionRevision(entry: Entry, record: HighlightRecord) {
  // Punctuation appended outside the highlight does not change the confirmed question.
  const context = entry.sourceContext.replace(/[。！？、，,.!?\s]+$/u, '');
  return revision(JSON.stringify([context, entry.text, record.id, record.number,
    record.status, record.question, record.answer, record.pendingQuestion, record.source, sources(record, record.source)]));
}

function followupRevision(entry: Entry, record: HighlightRecord, item: Followup) {
  return revision(JSON.stringify([entry.sourceContext, entry.text, record.id, record.number, record.annotation,
    record.question, record.answer, record.source, sources(record, record.source), sources(record, item.source), item]));
}

function cardLink(path: string, record: HighlightRecord, item?: Followup) {
  const query = new URLSearchParams({ path, card: record.id });
  if (item) query.set('followup', item.id);
  const source = item ? item.source : record.source;
  const id = sourceId(source);
  if (id) query.set('source', id);
  return `obsidian://${cardAction}?${query.toString().replace(/\+/g, '%20')}`;
}

function list(source: string, path: string) {
  const note = parseNote(source);
  const pending = { highlights: [] as number[], followups: [] as { index: number; id: string; revision: string; cardLink: string }[] };
  const entries = note.entries.map((entry, index) => {
    const { color, text, line, context, stored } = entry;
    const record = stored?.record ?? null;
    const unique = !record || entryById(note, record.id) === entry;
    if (unique && color === 'purple' && record?.status !== 'skipped') pending.highlights.push(index);
    if (unique && record) {
      for (const item of record.followups ?? []) {
        if (item.status === 'pending' && followupById(record, item.id)) {
          pending.followups.push({ index, id: item.id, revision: followupRevision(entry, record, item), cardLink: cardLink(path, record, item) });
        }
      }
    }
    return { index, color, text, line, context, record, quote: record?.source?.text ?? text,
      sourceContext: entry.sourceContext, revision: record && unique ? questionRevision(entry, record) : null,
      cardLink: record && unique ? cardLink(path, record) : null };
  });
  return {
    revision: revision(source),
    entries, pending,
  };
}

function field(value: unknown, label: string) {
  if (typeof value !== 'string' || !value.trim()) throw new Error(`缺少${label}。`);
  return value;
}

function inputObject(): Record<string, unknown> {
  const input: unknown = JSON.parse(readFileSync(0, 'utf8'));
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('请通过标准输入传入 JSON 对象。');
  return input as Record<string, unknown>;
}

function track(source: string, note: Note, input: Record<string, unknown>) {
  if (input.revision !== revision(source)) throw new Error('笔记已变化，请重新列出高亮再选择条目。');
  const indexes: unknown = input.indexes;
  if (!Array.isArray(indexes) || !indexes.length || !indexes.every((index: unknown): index is number =>
    typeof index === 'number' && Number.isInteger(index) && !!note.entries[index])) {
    throw new Error('请指定列表中的高亮索引。');
  }
  const entries = [...new Set<number>(indexes)].sort((a, b) => a - b).map((index) => note.entries[index]);
  for (const entry of entries) {
    if (entry.stored && entryById(note, entry.stored.record.id) !== entry) throw new Error('存在重复的记录标识，请核对原文。');
  }
  return applyEdits(source, assignQuestionNumbers(source, note, entries));
}

function update(command: string, source: string, input: Record<string, unknown>) {
  const note = parseNote(source);
  if (command === 'track') return track(source, note, input);
  const id = field(input.id, '记录标识');
  const entry = entryById(note, id);
  if (!entry?.stored) throw new Error('这处高亮已取消或无法唯一定位，本次内容未保存。');
  if (entry.color === 'yellow') throw new Error('请先从批注发起提问。');
  const record = entry.stored.record;
  if (command === 'answer-followup') {
    const item = followupById(record, field(input.followupId, '追问标识'));
    if (!item) throw new Error('这条追问已删除或无法唯一定位，本次内容未保存。');
    if (item.status !== 'pending' || input.revision !== followupRevision(entry, record, item)) {
      throw new Error('追问或来源内容已变化，请核对最新记录后再回答。');
    }
    const answered: Followup = {
      ...item, question: field(input.question, '已明确的追问'), answer: field(input.answer, '完整答案'), status: 'answered',
    };
    const followups = record.followups?.map((candidate) => candidate === item ? answered : candidate);
    return applyEdits(source, writeRecord(entry, { ...record, followups }));
  }
  if ((command === 'confirm' || command === 'skip') && (record.source || input.revision !== undefined)
      && input.revision !== questionRevision(entry, record)) throw new Error('问题或引用来源已变化，请重新核对。');
  if (command === 'skip') {
    return applyEdits(source, writeRecord(entry, {
      ...record, status: record.answer ? 'answered' : 'skipped', pendingQuestion: undefined, pendingText: undefined, pendingRevision: undefined, requireRevision: undefined,
    }));
  }
  const question = field(input.question, '确认的问题');
  if (command === 'confirm') {
    const confirmed: HighlightRecord = { ...record, question: record.answer ? record.question : question,
      pendingQuestion: question, pendingText: entry.text, status: 'confirmed' };
    if (input.revision !== undefined) confirmed.requireRevision = true;
    confirmed.pendingRevision = questionRevision(entry, confirmed);
    return applyEdits(source, writeRecord(entry, confirmed));
  }
  const answer = field(input.answer, '完整答案');
  if (record.status === 'answered' && record.question === question && record.answer === answer) return source;
  if (record.status !== 'confirmed' || record.pendingQuestion !== question) throw new Error('问题尚未确认或已更新，请重新核对。');
  if (record.pendingText !== entry.text) throw new Error('确认后高亮文字已变化，请检查原文并重新确认问题。');
  const current = questionRevision(entry, record);
  if ((record.pendingRevision && record.pendingRevision !== current)
      || ((record.requireRevision || record.source || input.revision !== undefined) && input.revision !== current)) {
    throw new Error('确认后问题或来源内容已变化，请重新核对。');
  }
  return applyEdits(source, writeRecord(entry, {
    ...record, question, answer, status: 'answered', pendingQuestion: undefined, pendingText: undefined, pendingRevision: undefined, requireRevision: undefined,
  }, true));
}

function save(path: string, before: string, after: string) {
  if (before === after) return;
  const temp = join(dirname(path), `.highlight-qa-${randomUUID()}.tmp`);
  try {
    writeFileSync(temp, after, { flag: 'wx', mode: lstatSync(path).mode & 0o777 });
    if (readFileSync(path, 'utf8') !== before) throw new Error('笔记在写入前发生变化，请重新读取后再继续。');
    renameSync(temp, path);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'EEXIST') throw error;
    try { unlinkSync(temp); } catch (cleanup) {
      if ((cleanup as NodeJS.ErrnoException).code !== 'ENOENT') {
        const reason = error instanceof Error ? error.message : String(error);
        throw new AggregateError([error, cleanup], reason + ' 临时文件清理失败，请检查笔记所在目录。');
      }
    }
    throw error;
  }
}

try {
  const [command, requestedPath] = process.argv.slice(2);
  if (!requestedPath || !['list', 'track', 'confirm', 'skip', 'answer', 'answer-followup', 'reconcile'].includes(command)) {
    throw new Error('用法：highlight-qa <list|track|confirm|skip|answer|answer-followup|reconcile> <Markdown 笔记>');
  }
  const path = realpathSync(requestedPath);
  if (extname(path).toLowerCase() !== '.md' || !lstatSync(path).isFile()) throw new Error('请指定一篇 Markdown 笔记。');
  const input = command === 'list' || command === 'reconcile' ? {} : inputObject();
  const unlock = command === 'list' ? undefined : lockNote(path);
  try {
    const source = readFileSync(path, 'utf8');
    const next = command === 'list' ? source : command === 'reconcile'
      ? applyEdits(source, cancellations(source, parseNote(source)).edits) : update(command, source, input);
    save(path, source, next);
    process.stdout.write(JSON.stringify(list(next, path)) + '\n');
  } finally {
    unlock?.();
  }
} catch (error) {
  console.error(JSON.stringify({ error: isNoteLocked(error) ? noteBusyMessage
    : error instanceof Error ? error.message : String(error) }));
  process.exitCode = 1;
}
