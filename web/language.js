// Translate operator controls only. Never rewrite user text, page content, files or agent messages.
const toggle = document.getElementById('language');
const locals = [];
let lang;
try { lang = sessionStorage.getItem('sparemouse-language'); } catch { /* Optional tab preference. */ }
let zh = lang === 'zh-CN' || (!lang && /^zh(?:$|-(?:CN|SG|Hans)(?:-|$))/i.test(navigator.language));

export function t(en, cn) {
  return zh ? cn : en;
}

// Store references to the original static text nodes. Switching in place preserves
// focus, form state, the existing stream and any live manual-control lease.
export function language(changed) {
  for (const element of document.querySelectorAll('[data-zh]')) {
    const text = [...element.childNodes].find(node => node.nodeType === 3 && node.data.trim());
    if (!text) continue;
    const en = text.data;
    locals.push(() => { text.data = t(en, element.dataset.zh); });
  }
  for (const attr of ['aria-label', 'alt', 'placeholder']) {
    for (const element of document.querySelectorAll('[data-zh-' + attr + ']')) {
      const en = element.getAttribute(attr);
      locals.push(() => element.setAttribute(attr, t(en, element.getAttribute('data-zh-' + attr))));
    }
  }
  function apply() {
    document.documentElement.lang = t('en', 'zh-CN');
    toggle.textContent = t('简体中文', 'English');
    toggle.lang = t('zh-CN', 'en');
    for (const update of locals) update();
  }
  toggle.onclick = () => {
    zh = !zh;
    apply();
    try { sessionStorage.setItem('sparemouse-language', document.documentElement.lang); } catch { /* Keep in memory. */ }
    changed();
  };
  apply();
}

const labels = new Map([
  ['Select a background window in the private viewer.', '请在私有查看页中选择后台窗口。'],
  ['Window unavailable or active. Check it before resuming.', '窗口不可用或已到前台，请先核实再继续。'],
  ['Window is unavailable. Check the target before resuming.', '窗口不可用，请先检查目标窗口再继续。'],
  ['Check the last action in the app. Do not repeat it automatically.', '请在应用中核实上一步操作。不要自动重试。'],
  ['Operation interrupted. Check the app before resuming.', '操作中断，请检查应用状态再继续。'],
  ['Refresh and select one window.', '请刷新列表并重新选择窗口。'],
  ['Window changed. Refresh and select again.', '窗口发生变化，请刷新后重新选择。'],
  ['Another SpareMouse agent is already using that window.', '另一个 SpareMouse 会话已经在使用该窗口。'],
  ['Only read access is available for this window.', '此窗口只能授予只读权限。'],
  ['Ready', '就绪'], ['Running', '运行中'], ['Paused', '已暂停'], ['Switching control', '正在切换控制权'],
  ['Your turn', '由你操作'], ['Complete', '已完成'], ['Stopped', '已停止'], ['Closed', '已关闭'],
  ['Manual control', '人工接管中'], ['Switching', '切换中'], ['Connecting', '连接中'],
  ['Disconnected', '已断开'], ['Starting', '启动中'], ['In use', '接管中'],
  ['Opening Kitpick', '正在打开 Kitpick'], ['Finding design tools', '正在查找设计工具'], ['Finding code tools', '正在查找开发工具'],
  ['Filtering for plans under $15 a month', '筛选月费低于 15 美元的方案'],
  ['Comparing monthly prices', '正在比较月费'], ['Checking the shortlist', '正在核对清单'],
  ['Your shortlist is ready.', '候选清单已完成。'], ['Your source sheet is ready.', '资料表已完成。'],
  ['The link list changed. Review it before exporting.', '链接列表有变化，请核对后再导出。'],
  ['Result saved. Check that the browser closed.', '结果已保存。请检查浏览器是否已关闭。'],
  ['Cancelled. Check that the browser closed.', '任务已取消。请检查浏览器是否已关闭。'],
  ['Could not start a headless browser. Install one with npx playwright-core install chromium --only-shell --no-remove',
    '无法启动浏览器。请检查浏览器路径，或运行 npx playwright-core install chromium --only-shell --no-remove 安装 Chromium。'],
  ['Waiting for the first tool call', '等待 Agent 首次调用工具'],
  ['Waiting for the next step', '等待下一步操作'], ['Your agent needs help', 'Agent 需要协助'],
  ['Opening a page', '正在打开网页'], ['Clicking an element', '正在点击控件'],
  ['Filling a field', '正在填表'], ['Typing', '正在输入'], ['Moving the pointer', '正在移动光标'],
  ['Clicking a point', '正在点击'], ['Pressing a key', '正在按键'], ['Scrolling', '正在滚动'],
  ['Request cancelled. Inspect before continuing.', '已取消请求。继续前需要重新检查。']
]);

export function activity(label) {
  if (!zh || !label) return label;
  if (labels.has(label)) return labels.get(label);
  return label
    .replace(/^Adding (.+) · (\d+) of (\d+)$/, '正在添加 $1 · $2 / $3')
    .replace(/^Writing a note for (.+) · (\d+) of (\d+)$/, '正在填写 $1 的用途 · $2 / $3')
    .replace(/^Reading (\d+) of (\d+) · (.+)$/, '正在读取 $1 / $2 · $3')
    .replace(/^(\d+) of (\d+) pages failed\. See Status in the CSV\.$/, '共 $2 个网页，有 $1 个读取失败。请查看 CSV 的 Status 列。');
}
