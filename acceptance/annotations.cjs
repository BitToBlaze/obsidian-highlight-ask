// Desktop acceptance plugin. Run only in a newly created disposable vault.
const { Plugin } = require('obsidian');
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
const cards = () => [...document.querySelectorAll('article')].filter(e => e.closest('.workspace-leaf') && e.hasAttribute('data-card-id') && !e.hidden);
const card = name => cards().find(el => el.textContent.startsWith(name + '·'));
const action = (el, label) => [...el.querySelectorAll('button')].find(button =>
  button.getAttribute('aria-label') === label || button.textContent === label);
async function waitFor(get, label) {
  for (let i = 0; i < 75; i++) {
    const result = get();
    if (result) return result;
    await pause(80);
  }
  throw Error(label);
}
const fill = (input, value) => {
  input.value = value;
  input.dispatchEvent(new Event('input', { bubbles: true }));
};
async function save(name, text) {
  const area = await waitFor(() => card(name)?.querySelector('textarea'), name + ' 编辑');
  fill(area, text);
  action(card(name), '保存').click();
  await waitFor(() => card(name)?.textContent.includes(text) && !card(name).querySelector('textarea'), name + ' 保存');
}
async function selectAction(el, words, command) {
  const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
  let node;
  while ((node = walker.nextNode()) && !node.data.includes(words)) {}
  if (!node) throw Error('选文不存在 ' + words);
  const start = node.data.indexOf(words);
  document.getSelection().setBaseAndExtent(node, start, node, start + words.length);
  node.parentElement.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 200, clientY: 180 }));
  const item = await waitFor(() => [...document.querySelectorAll('.menu-item')].find(e => e.textContent === command), command);
  item.click();
  document.getSelection().removeAllRanges();
  await pause(240);
}
async function dispatchHighlightClick(leaf, word, index = 0) {
  const live = leaf.view.getMode() === 'source';
  const selector = live ? '.hqa-live-highlight, .cm-table-widget mark' : 'mark';
  const el = await waitFor(() => [...leaf.view.containerEl.querySelectorAll(selector)]
    .filter(e => e.textContent.includes(word) && e.getClientRects().length)[index], '缺少高亮 ' + word);
  if (!document.getSelection().isCollapsed) document.getSelection().removeAllRanges();
  if (live && el.closest('td')) el.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
  el.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 }));
}
const toggle = name => card(name).querySelector('[aria-expanded]');
const opened = name => toggle(name).getAttribute('aria-expanded') === 'true';
async function clickAndWaitForExpandedCard(leaf, word, destination, index) {
  const findTarget = typeof destination === 'function' ? destination : () => card(destination);
  const target = findTarget();
  const otherStates = cards().filter(c => c !== target).map(c => [c, c.querySelector('[aria-expanded]').ariaExpanded]);
  await dispatchHighlightClick(leaf, word, index);
  await waitFor(() => findTarget()?.matches('.hqa-body-located:not([hidden])')
    && findTarget().querySelector('[aria-expanded="true"]')
    && cards().filter(c => c.classList.contains('hqa-body-located')).length === 1, leaf.view.getMode() + ' 展开并定位 ' + word);
  for (const [other, wasOpen] of otherStates) {
    if (other.querySelector('[aria-expanded]').ariaExpanded !== wasOpen) throw Error(word + ' 改变其他卡片开合');
  }
}
async function checkBodyNavigation(leaf, plugin, results) {
  const { workspace, vault } = plugin.app;
  const file = await vault.create('正文定位-' + Date.now() + '.md', [
    '==🟡多条批注==，==🟣同文==，==🟣同文==。中间 ==普通==。',
    '==🟣短问题==，==🟣对照==，==🔵长答案==。',
    '| 左 | 右 |\n| --- | --- |\n| ==🟣表格== | ==🟣表格== |',
    '<mark>🟣同文</mark> 与 ==🟣同文==。',
    ...Array.from({ length: 10 }, (_, i) => '==🟣末尾' + i + '=='),
  ].join('\n\n'));
  await leaf.openFile(file, { state: { mode: 'source' } });
  await waitFor(() => card('N1')?.querySelector('textarea') && card('Q18'), '准备定位示例');
  await save('N1', '第一行\n第二行\n第三行\n第四行');
  for (const name of ['N2', 'N3']) {
    action(card('N1'), '追加批注').click();
    await save(name, name + ' 独有内容');
  }
  action(card('Q5'), '编辑').click();
  await waitFor(() => card('Q5')?.querySelector('textarea'), '编辑长答案');
  fill(card('Q5').querySelector('[name=question]'), '何时交付？');
  fill(card('Q5').querySelector('[name=answer]'), '已保存的答案。\n\n'.repeat(80));
  action(card('Q5'), '保存').click();
  await waitFor(() => card('Q5')?.innerText.includes('已保存的答案'), '保存长答案');
  const list = card('Q5').closest('.hqa-card-list');
  const state = leaf.getViewState();
  // Delay an actual Markdown render until a later click has finished navigating.
  let delayAnswer;
  plugin.registerMarkdownPostProcessor(el => {
    if (delayAnswer && el.textContent.includes('已保存的答案')) return delayAnswer();
  });
  for (const mode of ['source', 'preview']) {
    await leaf.setViewState({ ...state, state: { ...state.state, mode } });
    workspace.setActiveLeaf(leaf, { focus: true });
    const live = mode === 'source';
    if (!live) leaf.view.previewMode.rerender(true);
    const collapse = () => action(document, '全部收起').click();
    collapse();
    if (live) workspace.rightSplit.collapse();
    else {
      const other = workspace.getLeavesOfType('backlink')[0] ?? workspace.getRightLeaf(true);
      if (other.getViewState().type === 'empty') await other.setViewState({ type: 'outline' });
      await workspace.revealLeaf(other);
    }
    await pause(350);
    await clickAndWaitForExpandedCard(leaf, '多条批注', 'N1');
    if (!list.getClientRects().length || opened('N2') || opened('N3')
      || !card('N1').innerText.includes('第四行') || card('N1').querySelector('.hqa-summary')) throw Error('只展开最早的批注');
    toggle('N2').click();
    await waitFor(() => opened('N2'), '手动展开第二条');
    await dispatchHighlightClick(leaf, '多条批注');
    await pause(650);
    if (!opened('N1') || !opened('N2') || opened('N3')) throw Error('重复点击改变其他批注开合');
    collapse();
    const search = document.querySelector('[aria-label="搜索当前笔记的卡片"]');
    for (const [filter, query, expectedFilter, expectedQuery] of [
      ['批注', '第一行', '批注', '第一行'], ['批注', 'N2', '批注', ''],
      ['问答', '多条批注', '全部', '多条批注'], ['问答', '短问题', '全部', ''],
    ]) {
      action(document, filter).click();
      fill(search, query);
      await clickAndWaitForExpandedCard(leaf, '多条批注', 'N1');
      if (search.value !== expectedQuery || action(document, expectedFilter).getAttribute('aria-pressed') !== 'true') {
        throw Error(mode + ' 搜索筛选恢复错误 ' + filter + query);
      }
      toggle('N1').click();
      await waitFor(() => !opened('N1'), '手动收起批注');
    }
    results.push(mode + ' 显示边栏、多条批注、四种搜索筛选组合');
    await dispatchHighlightClick(leaf, '对照');
    await clickAndWaitForExpandedCard(leaf, '同文', 'Q2', 1);
    if (opened('Q4') || opened('Q1') || card('Q2').querySelectorAll('.hqa-blank').length !== 2) throw Error('快速点击、同文或待填写');
    await clickAndWaitForExpandedCard(leaf, '表格', 'Q7', 1);
    if (opened('Q6') || !opened('Q2')) throw Error('表格同文');
    await clickAndWaitForExpandedCard(leaf, '短问题', 'Q3');
    const top = () => card('Q5').getBoundingClientRect().top - list.getBoundingClientRect().top;
    list.scrollTop += top() - list.clientHeight + 15;
    if (Math.abs(top() - list.clientHeight + 15) > 1) throw Error('长卡片未放在列表底部');
    await clickAndWaitForExpandedCard(leaf, '长答案', 'Q5');
    if (!opened('Q3') || !card('Q5').innerText.includes('已保存的答案') || Math.abs(top()) > 2) {
      throw Error(mode + ' 长答案展开后卡片顶部偏移 ' + top());
    }
    list.scrollTop += list.clientHeight;
    await clickAndWaitForExpandedCard(leaf, '长答案', 'Q5');
    await waitFor(() => Math.abs(top()) <= 2 && opened('Q5'), '再次点击长答案回到顶部');
    results.push(mode + ' 同文、表格、连续展开和长答案定位');
    action(card('Q3'), '编辑').click();
    const input = await waitFor(() => card('Q3')?.querySelector('textarea'), '编辑问题');
    fill(input, '暂不保存');
    collapse();
    if (!action(document, '全部收起').disabled) throw Error('未全部收起');
    const editor = leaf.view.editor;
    if (live) {
      editor.setCursor(editor.offsetToPos(editor.getValue().indexOf('短问题') + 1));
      editor.focus();
      await pause(100);
    }
    const cursor = live && editor.getCursor();
    const focus = document.activeElement;
    if (live && !focus.closest('.cm-content')) throw Error('未能在正文设置光标 ' + focus.className);
    const scroller = leaf.view.containerEl.querySelector(live ? '.cm-scroller' : '.markdown-preview-view');
    const scroll = scroller.scrollTop;
    await clickAndWaitForExpandedCard(leaf, '短问题', 'Q3');
    if (action(document, '全部收起').disabled || input.value !== '暂不保存' || !input.getClientRects().length) throw Error('未恢复编辑框');
    if (Math.abs(scroller.scrollTop - scroll) > 1) throw Error('正文滚动位置改变');
    if (live && (document.activeElement !== focus || editor.getCursor().line !== cursor.line || editor.getCursor().ch !== cursor.ch)) {
      throw Error('正文光标改变 ' + JSON.stringify([cursor, editor.getCursor(), document.activeElement.className]));
    }
    await clickAndWaitForExpandedCard(leaf, '对照', 'Q4');
    if (!opened('Q3') || input.value !== '暂不保存') throw Error('跨卡片丢失输入');
    action(card('Q3'), '关闭').click();
    await waitFor(() => !card('Q3').querySelector('textarea'), '关闭未保存的编辑');
    if (card('Q3').innerText.includes('暂不保存')) throw Error('错误提交输入');
    results.push(mode + ' 批量收起、编辑恢复和正文焦点');
    collapse();
    if (!live) {
      await dispatchHighlightClick(leaf, '普通');
      await pause(650);
      if (!action(document, '全部收起').disabled) throw Error('普通高亮错误展开');
      await dispatchHighlightClick(leaf, '同文', 3);
      await waitFor(() => document.body.innerText.includes('无法定位这处高亮'), '无法唯一匹配时的提示');
      if (!action(document, '全部收起').disabled) throw Error('无法唯一匹配时误展开');
    }
    await dispatchHighlightClick(leaf, '短问题');
    await leaf.openFile(vault.getFileByPath('另一篇.md'));
    await waitFor(() => cards().length === 1 && card('Q1'), '切换到另一篇');
    await pause(650);
    if (opened('Q1') || card('Q1').classList.contains('hqa-body-located')) throw Error('已切换笔记仍响应旧点击');
    await leaf.openFile(file, { state: { mode } });
    await waitFor(() => card('Q18'), '返回定位示例');
    let resume;
    const gate = new Promise(resolve => { resume = resolve; });
    let rendering = false;
    delayAnswer = () => { rendering = true; return gate; };
    try {
      await dispatchHighlightClick(leaf, '长答案');
      await waitFor(() => rendering, '开始渲染长答案');
      await clickAndWaitForExpandedCard(leaf, '同文', 'Q1');
    } finally {
      delayAnswer = undefined;
      resume();
    }
    const position = list.scrollTop;
    const active = document.activeElement;
    await pause(300);
    if (!card('Q1').classList.contains('hqa-body-located') || list.scrollTop !== position || document.activeElement !== active) {
      throw Error('旧答案渲染后抢回定位');
    }
    results.push(mode + ' 切换笔记取消定位、迟到的渲染不抢回定位');
  }
  await leaf.setViewState(state);
}
module.exports = class extends Plugin {
  onload() {
    this.app.workspace.onLayoutReady(() => void this.run());
  }
  async run() {
    const { workspace, vault } = this.app;
    if (!vault.getName().startsWith('hqa-check-') || !await vault.adapter.exists('fixture-only.txt')) return;
    const results = [];
    try {
      const file = vault.getFileByPath('例子.md');
      const leaf = workspace.getLeaf(false);
      await leaf.openFile(file, { state: { mode: 'source' } });
      workspace.setActiveLeaf(leaf, { focus: true });
      this.app.commands.executeCommandById('highlight-ask:open');
      await waitFor(() => card('N1') && card('Q1'), '缺少独立批注或问答');
      await waitFor(() => card('N1')?.querySelector('textarea'), '首条批注自动打开编辑');
      action(card('N1'), '关闭').click();
      await waitFor(() => card('N1')?.innerText.includes('待填写'), '关闭保留空批注');
      action(card('N1'), '编辑批注').click();
      await save('N1', '制作回款表时，把两次到账分别列出。');
      action(card('N1'), '追加批注').click();
      await save('N2', '第二条想法');
      action(card('N1'), '收起卡片').click();
      await waitFor(() => card('N1')?.innerText.includes('两次到账') && action(card('N1'), '展开卡片'), '收起后的批注摘要');
      results.push('独立创建、追加、保存、收起');
      action(card('N1'), '展开卡片').click();
      await pause(120);
      await selectAction(card('N1'), '两次到账分别列出', '追问');
      await waitFor(() => card('Q2')?.querySelector('textarea'), '从批注创建首问');
      if (!card('Q2').textContent.startsWith('Q2·引用原文两次到账分别列出') ||
          card('Q2').previousElementSibling !== card('N1') || card('Q2').querySelectorAll('textarea').length !== 2) throw Error('选文或顺序错误');
      await save('Q2', '哪两次？');
      action(card('Q2'), '定位来源卡片').click();
      await waitFor(() => document.activeElement === card('N1'), '定位来源');
      results.push('选词首问、排序和回溯');
      await selectAction(card('Q1'), '交付节奏', '批注');
      await save('N3', '交付记录');
      await selectAction(card('Q1'), '交付节奏', '追问');
      await waitFor(() => cards().find(e => e.textContent.startsWith('Q1·引用原文')), '原文追问');
      results.push('从收起原文创建批注和追问');
      const child = () => cards().find(e => e.textContent.startsWith('Q1·引用原文'));
      const root = () => cards().find(e => e.textContent.startsWith('Q1·原文'));
      await waitFor(() => child()?.querySelector('textarea'), '打开追问');
      fill(child().querySelector('textarea'), '怎样交付？');
      action(child(), '保存').click();
      await waitFor(() => child()?.innerText.includes('怎样交付？'), '手写追问');
      await selectAction(root(), '交付节奏', '批注');
      await save('N4', '第二次记录');
      const mark = await waitFor(() => root()?.querySelector('mark'), '原文标记');
      mark.dispatchEvent(new MouseEvent('mouseenter'));
      const choices = await waitFor(() => {
        const items = [...document.querySelectorAll('[aria-label="选择跳转卡片"] button')];
        return items.length === 3 && items;
      }, '混合引文气泡');
      if (!choices[0].textContent.startsWith('追问 Q1') || !choices[2].textContent.startsWith('批注 N4')) throw Error('气泡顺序');
      choices[1].click();
      await waitFor(() => document.activeElement === card('N3'), '气泡跳转');
      const search = document.querySelector('[aria-label="搜索当前笔记的卡片"]');
      fill(search, '交付节奏');
      action(document, '批注').click();
      await waitFor(() => cards().length === 2 && card('N3') && card('N4'), '批注筛选');
      action(document, '收起搜索结果').click();
      await waitFor(() => action(card('N3'), '展开卡片'), '仅收起命中卡片');
      action(card('N3'), '定位来源卡片').click();
      await waitFor(() => root() && document.activeElement === root(), '筛选回溯');
      if (!action(root(), '展开卡片') || !action(child(), '收起卡片') || search.value !== '交付节奏') throw Error('定位改变开合或搜索');
      fill(search, 'N3');
      if (cards().length !== 1 || !card('N3')) throw Error('编号搜索');
      fill(search, '');
      results.push('三项气泡、筛选、收起、保留搜索回溯、编号搜索');
      const other = vault.getFileByPath('另一篇.md') ?? await vault.create('另一篇.md', '==🟣交付节奏==');
      await leaf.openFile(other);
      await waitFor(() => cards().length === 1 && card('Q1'), '切换笔记');
      await leaf.openFile(file);
      await waitFor(() => cards().length === 7 && card('N4') && child(), '重开原笔记');
      results.push('切换和重开');
      await clickAndWaitForExpandedCard(leaf, '首付款', 'Q2');
      await clickAndWaitForExpandedCard(leaf, '交付节奏', root);
      action(document, '全部收起').click();
      const state = leaf.getViewState();
      await leaf.setViewState({ ...state, state: { ...state.state, mode: 'preview' } });
      workspace.setActiveLeaf(leaf, { focus: true });
      leaf.view.previewMode.rerender(true);
      await pause(800);
      await clickAndWaitForExpandedCard(leaf, '首付款', 'Q2');
      await clickAndWaitForExpandedCard(leaf, '交付节奏', root);
      await leaf.setViewState(state);
      await waitFor(() => leaf.view.editor && cards().length === 7, '回到编辑器');
      results.push('实时预览和阅读模式均只展开正文问答，保留其他卡片状态');
      await vault.adapter.write('before-delete.txt', await vault.read(file));
      if (await vault.adapter.exists('live-check.txt')) {
        action(card('Q2'), '展开卡片')?.click();
        await waitFor(() => card('Q2')?.innerText.includes('首付款到账和尾款到账') &&
          card('Q2').querySelector('.hqa-blue'), '外部写回未在边栏变蓝');
        if (!card('N1')?.innerText.includes('两次到账分别列出') || !child()) throw Error('写回丢失其他卡片');
        results.push('同篇笔记外部写回、自动刷新和变蓝');
      }
      action(card('N1'), '删除批注').click();
      await waitFor(() => !card('N1') && card('Q2')?.textContent.includes('来源卡片已删除'), '删除来源保留问题');
      action(card('N2'), '编辑批注').click();
      const draft = await waitFor(() => card('N2')?.querySelector('textarea'), '编辑第二条批注');
      fill(draft, '还没有保存的输入');
      action(card('Q2'), '删除问答').click();
      await waitFor(() => !card('Q2') && card('N2'), '删除问答保留批注');
      if (card('N2').querySelector('textarea')?.value !== '还没有保存的输入') throw Error('删除问答丢失批注草稿');
      action(card('N2'), '关闭').click();
      await pause(80);
      action(child(), '删除追问').click();
      await waitFor(() => !child() && root()?.querySelector('mark'), '删除追问');
      root().querySelector('mark').click();
      await waitFor(() => document.activeElement === card('N3'), '只余批注定位最早一条');
      if (!(await vault.read(file)).includes('==🟡首付款')) throw Error('没有恢复黄色');
      await clickAndWaitForExpandedCard(leaf, '首付款', 'N2');
      const editor = leaf.view.editor;
      const dot = editor.getValue().indexOf('🟡');
      editor.replaceRange('🟡', editor.offsetToPos(dot), editor.offsetToPos(dot + 2));
      await waitFor(() => card('N5')?.querySelector('textarea'), '重复选黄应追加批注');
      await save('N5', '第一笔交付，第二笔交付。');
      await selectAction(card('N5'), '交付', '追问');
      await waitFor(() => card('Q3')?.querySelector('textarea'), '删除后新问题不能复用旧号');
      action(card('Q3'), '关闭').click();
      await waitFor(() => card('N5').querySelector('mark'), '同文选区');
      action(card('N5'), '编辑批注').click();
      await save('N5', '第一笔回款，第二笔交付。');
      await pause(100);
      if (card('N5').querySelector('mark') || !card('Q3').textContent.includes('交付')) throw Error('引文误绑定到第二处同文');
      action(card('Q3'), '删除问答').click();
      await waitFor(() => !card('Q3') && card('N5'), '删除新问答');
      await checkBodyNavigation(leaf, this, results);
      results.push('删除批注、问答、追问、恢复黄色和定位最早批注，重复标黄及同文保护');
    } catch (e) {
      results.push(String(e.stack || e), cards().map(c => c.innerText.slice(0, 100)), document.body.innerText.slice(-220));
    }
    await vault.adapter.write('result.json', JSON.stringify(results));
  }
};
