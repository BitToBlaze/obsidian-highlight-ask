import { getLanguage, moment } from 'obsidian';
import { noteErrors } from './note';
import { noteBusyMessage } from './note-lock';

// Obsidian reloads the app on language changes. getLanguage was added in 1.8.7.
const locale = (getLanguage?.() || activeDocument.documentElement.lang || moment?.locale?.() || 'en')
  .toLowerCase().replaceAll('_', '-');
const chinese = /^zh(?:-|$)/.test(locale);
const traditional = /^zh-(?:tw|hk|mo|hant)(?:-|$)/.test(locale);

function text(en: string, zh: string, tw = zh) {
  return traditional ? tw : chinese ? zh : en;
}

export const ui = {
  title: text('Highlight Ask', '高亮问答', '高亮問答'),
  open: text('Open Highlight Ask', '打开高亮问答', '開啟高亮問答'),
  addYellow: text('Add yellow annotation', '添加黄色批注', '新增黃色批註'),
  all: text('All', '全部'),
  qa: text('Q&A', '问答', '問答'),
  annotation: text('Annotation', '批注', '批註'),
  question: text('Question', '问题', '問題'),
  answer: text('Answer', '答案'),
  followup: text('Follow-up', '追问', '追問'),
  highlight: text('Highlight', '原文'),
  quote: text('Quote', '引用原文'),
  number: text('Number', '编号', '編號'),
  empty: text('Not filled in', '待填写', '待填寫'),
  edit: text('Edit', '编辑', '編輯'),
  editAnnotation: text('Edit annotation', '编辑批注', '編輯批註'),
  removeAnnotation: text('Delete annotation', '删除批注', '刪除批註'),
  addAnnotation: text('Add another annotation', '追加批注', '追加批註'),
  editFollowup: text('Edit follow-up', '编辑追问', '編輯追問'),
  removeFollowup: text('Delete follow-up', '删除追问', '刪除追問'),
  answeredFollowup: text('Answered follow-up', '已处理追问', '已處理追問'),
  pendingFollowup: text('Pending follow-up', '待处理追问', '待處理追問'),
  qaCard: text('Q&A card', '高亮问答卡片', '高亮問答卡片'),
  removeQa: text('Delete Q&A', '删除问答', '刪除問答'),
  locateSource: text('Go to source card', '定位来源卡片', '定位來源卡片'),
  locateHighlight: text('Go to highlight', '定位原文'),
  expand: text('Expand card', '展开卡片', '展開卡片'),
  collapse: text('Collapse card', '收起卡片'),
  actions: text('Card actions', '卡片操作'),
  chooseCard: text('Choose a card', '选择跳转卡片', '選擇要跳轉的卡片'),
  close: text('Close', '关闭', '關閉'),
  save: text('Save', '保存', '儲存'),
  search: text('Search cards in this note', '搜索当前笔记的卡片', '搜尋目前筆記的卡片'),
  clearSearch: text('Clear search', '清空搜索', '清除搜尋'),
  collapseMatches: text('Collapse search results', '收起搜索结果', '收起搜尋結果'),
  collapseAll: text('Collapse all', '全部收起'),
  searching: text('Searching answers…', '正在搜索答案…', '正在搜尋答案…'),
  noMatches: text('No matching cards in this note.', '当前笔记没有匹配的卡片', '目前筆記沒有符合的卡片'),
  noNote: text('Open a Markdown note to see its highlights.', '打开一篇 Markdown 笔记即可查看高亮。', '開啟一篇 Markdown 筆記即可查看高亮。'),
  noCards: text('This note has no questions or annotations.', '当前笔记没有问答或批注。', '目前筆記沒有問答或批註。'),
  showQuote: text('Expand the source card to see the quote.', '已定位来源卡片，展开可查看引文。', '已定位來源卡片，展開可查看引文。'),
  quoteChanged: text('The source card is in view. The quoted text has changed or is being edited.', '来源文字已变化或正在编辑，已定位来源卡片。', '來源文字已變更或正在編輯，已定位來源卡片。'),
  sourceDeleted: text('Source card deleted', '来源卡片已删除', '來源卡片已刪除'),
  sourceMissing: text('The source card was removed or could not be uniquely identified.', '来源卡片已移除或无法唯一定位。', '來源卡片已移除或無法唯一定位。'),
  noteChanged: text('The note has changed. Reload it before saving.', '笔记已变化，请重新读取后再写入。', '筆記已變更，請重新讀取後再寫入。'),
  noteBusy: text('Another operation is saving this note. Reload it before saving.', noteBusyMessage, '另一項操作正在儲存這篇筆記，請重新讀取後再寫入。'),
  sidebarUnavailable: text('Could not open the right sidebar.', '暂时无法打开右侧边栏。', '暫時無法開啟右側邊欄。'),
  highlightMissing: text('Could not find this highlight.', '无法定位这处高亮', '無法定位這處高亮'),
  invalidLink: text('The link is missing a valid card ID.', '定位链接缺少有效的卡片标识。', '定位連結缺少有效的卡片識別碼。'),
  outsideVault: text('The source note was moved, deleted, or is outside this vault.', '原笔记已移动、删除或不在当前库中。', '原筆記已移動、刪除或不在目前的儲存庫中。'),
  cardRemoved: text('The card was removed.', '卡片已移除。'),
  ambiguousCard: text('Could not uniquely identify the card.', '卡片无法唯一定位。', '無法唯一定位卡片。'),
  followupMissing: text('The follow-up was deleted or could not be uniquely identified.', '追问已删除或无法唯一定位。', '追問已刪除或無法唯一定位。'),
  noteMissing: text('The source note was moved or deleted.', '原笔记已移动或删除。', '原筆記已移動或刪除。'),
  highlightChanged: text('The highlight has changed. Find it again before continuing.', '高亮已变化，请重新定位后再操作。', '高亮已變更，請重新定位後再操作。'),
  recordChanged: text('This record has changed. Review the latest content before saving.', '这条记录已被更新。请核对新的内容后再保存。', '這筆記錄已更新。請核對新內容後再儲存。'),
  chooseText: text('Select unmarked text or place the cursor inside a highlight.', '请选择一段未标记的正文，或把光标放在已有高亮里。', '請選取一段未標記的正文，或將游標放在已有高亮中。'),
  cannotHighlight: text('You cannot add a highlight here.', '此处不能添加高亮。', '此處無法新增高亮。'),
  selectAgain: text('The source has changed. Select the text again.', '引用来源已变化，请重新选词。', '引用來源已變更，請重新選取文字。'),
  selectFollowup: text('Select text for the follow-up.', '请选择要追问的文字。', '請選取要追問的文字。'),
  questionLimit: text('No more question numbers are available.', 'Q 编号超出可分配范围。', 'Q 編號超出可分配範圍。'),
  followupChanged: text('The follow-up has changed. Review it before continuing.', '追问已变化，请核对最新内容后再操作。', '追問已變更，請先核對最新內容。'),
  openSource: text('Open the note containing the highlight first.', '请先打开高亮所在的笔记。', '請先開啟高亮所在的筆記。'),
  cannotLocate: text('Could not locate the original text.', '暂时无法定位原文。', '暫時無法定位原文。'),
  annotationLimit: text('No more annotation numbers are available.', noteErrors.annotationLimit, 'N 編號超出可分配範圍。'),
  invalidNumbers: text('Question numbers are out of range. Check the source note.', noteErrors.invalidNumbers, '已有 Q 編號超出可分配範圍，請核對原筆記中的編號。'),
  overlap: text('Records overlap. Reload the note.', noteErrors.overlap, '記錄位置重疊，請重新讀取筆記。'),
  matches: (n: number) => text(n === 1 ? '1 matching card' : `${n} matching cards`, `${n} 张匹配卡片`, `${n} 張符合的卡片`),
  confirmDelete: (labels: string[]) => {
    const n = labels.length;
    return text(`Delete these ${n} cards?`, `将删除 ${n} 张卡片，是否继续？`, `將刪除 ${n} 張卡片，是否繼續？`)
      + '\n' + labels.join(chinese ? '、' : ', ');
  },
};
