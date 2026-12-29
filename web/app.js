import { token, headers } from './private.js';
import { t, language, activity } from './language.js';

const $ = id => document.getElementById(id);
const draft = $('draft');
const keyboard = $('keyboard');
const launch = 'npx -y sparemouse@0.4.2';
$('config').textContent = 'codex mcp add sparemouse -- ' + launch + ' mcp --name Review';
$('watch').textContent = launch + ' board --open';
if (window.spareMouseViewer) {
  // The dedicated viewer permits only local workspace pages. Offer a selectable URL.
  const guide = document.createElement('pre');
  guide.textContent = $('setup-guide').href;
  $('setup-guide').replaceWith(guide);
}

let state;
let busy = false;
let connected = false;

function notice(text = '') {
  $('feedback').textContent = text;
  $('feedback').hidden = !text;
}

function place(el, x, y) {
  el.hidden = false;
  el.style.left = (100 * x) + '%';
  el.style.top = (100 * y) + '%';
  el.classList.toggle('flip', x > .82);
  el.classList.toggle('high', y > .82);
}

function point(pointer) {
  const el = $('theirs');
  if (!pointer || state?.mode === 'human' || state?.mode === 'done') {
    el.hidden = true;
    return;
  }
  place(el, pointer.x / 960, pointer.y / 640);
  el.classList.remove('tap');
  if (pointer.click) {
    void el.offsetWidth;
    el.classList.add('tap');
  }
}

// The editor is local to this document. No editor event uses the viewer API.
function drawCode() {
  const ink = $('ink');
  const code = draft.value;
  const tokens = /(\/\/.*)|("(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*')|(\b(?:const|let|var|if|else|return|function|true|false|async|await|export|import|from)\b)|(\b\w+(?=\s*:))|(\b\d+\b)/g;
  const nodes = document.createDocumentFragment();
  let start = 0;
  for (const token of code.matchAll(tokens)) {
    nodes.append(code.slice(start, token.index));
    const span = document.createElement('span');
    span.className = ['comment', 'str', 'kw', 'key', 'num'][token.slice(1).findIndex(Boolean)];
    span.textContent = token[0];
    nodes.append(span);
    start = token.index + token[0].length;
  }
  nodes.append(code.slice(start), '\n');
  ink.replaceChildren(nodes);
  $('lines').textContent = code.split('\n').map((_, index) => index + 1).join('\n');
  scrollCode();
}

function scrollCode() {
  $('ink').style.transform = 'translate(' + -draft.scrollLeft + 'px,' + -draft.scrollTop + 'px)';
  $('ink').style.setProperty('--scrolled', draft.scrollLeft + 'px');
  $('lines').style.transform = 'translateY(' + -draft.scrollTop + 'px)';
}
let count = 0;
draft.addEventListener('input', event => {
  if (event.data && !event.isComposing) count += Array.from(event.data).length;
  $('count').textContent = t(count + ' typed', '已输入 ' + count + ' 个字符');
  drawCode();
});
draft.addEventListener('scroll', scrollCode);
draft.addEventListener('pointermove', event => {
  if (event.pointerType !== 'mouse') return;
  const box = $('edit').getBoundingClientRect();
  place($('mine'), (event.clientX - box.left) / box.width, (event.clientY - box.top) / box.height);
});
draft.addEventListener('pointerleave', () => { $('mine').hidden = true; });
draft.setSelectionRange(draft.value.length, draft.value.length);
drawCode();

const titles = {
  ready: 'Ready', running: 'Running', paused: 'Paused', switching: 'Switching control',
  human: 'Your turn', done: 'Complete', error: 'Stopped', closed: 'Closed'
};

function render(next) {
  const old = state;
  state = next;
  const changed = !old || old.id !== next.id || old.epoch !== next.epoch;
  if (changed || !connected) {
    $('handback').close();
    $('sheet-modal').close();
    keyboard.value = '';
    inputGeneration++;
  }
  const { kind, mode, writer, loading, label, rowCount, reason, url, desktop } = state;
  const demo = kind === 'demo';
  const mcp = kind === 'mcp';
  const ready = ['done', 'ready', 'error'].includes(mode);
  const available = connected && !loading && !busy;
  const hand = mode === 'human';
  $('badge').dataset.mode = connected ? mode : 'error';
  $('mode').textContent = activity(!connected ? 'Disconnected' : loading ? 'Starting' : hand && !writer ? 'In use' : titles[mode]);
  $('hint').textContent = desktop ? t('Your agent has a private Linux desktop. Save and export your work before closing it.', 'Agent 在独立的 Linux 桌面上工作。结束前请保存并下载文件。')
    : mcp ? t('Your agent has its own browser. Step in whenever you need to.', 'Agent 有自己的浏览器。需要时你可以随时接管。')
    : demo ? t('Keep typing on the left while a script builds a shortlist on the right.', '你可以在左侧继续打字，右侧的脚本会自动筛选工具并填表。')
    : t('Keep writing while the browser turns your links into a source sheet.', '你可以继续写作，右侧的浏览器会把链接整理成资料表。');
  $('browser').textContent = hand && writer ? t('You have control', '由你操作') : state.name || (desktop ? t('Linux desktop', 'Linux 桌面') : t('Agent browser', 'Agent 浏览器'));
  if (state.name) document.title = state.name + ' · SpareMouse';
  const visibleUrl = url.split(/[?#]/, 1)[0];
  $('address').textContent = desktop ? t('Offline · Linux', '离线 · Linux') : url === 'about:blank' ? t('New tab', '新标签页') : visibleUrl.replace(/^https?:\/\//, '').replace(/\/$/, '');
  $('address').title = visibleUrl;
  $('empty').hidden = url !== 'about:blank' || !mcp;
  $('engine').textContent = desktop ? t('Linux desktop · Temporary container', 'Linux 桌面 · 临时容器') : state.engine + t(' · Temporary profile', ' · 临时配置');
  $('source').textContent = desktop ? t('MCP · No external network', 'MCP · 桌面不接外网') : mcp ? 'MCP · ' + state.origins.join(', ') : demo ? t('Offline demo · Scripted actions', '离线演示 · 固定脚本') : t('Link sheet · Page metadata', '整理链接 · 网页信息');
  $('native').hidden = !desktop || !writer;
  for (const button of $('native').querySelectorAll('button')) button.disabled = !available;
  $('who').textContent = mcp ? 'AI' : t('Script', '脚本');
  $('links').hidden = mcp || !!state.managed;
  $('links').disabled = !ready || !available;
  $('connect').hidden = mcp || !!state.managed;
  $('remote').classList.toggle('owned', hand && writer);
  keyboard.disabled = !connected || !writer;
  $('task').textContent = demo ? t('Shortlist three design tools under $15/mo', '选出三款月费低于 15 美元的设计工具')
    : mcp ? t('Connected over MCP', '已通过 MCP 连接') : t('Build a sheet from ' + state.urls.length + ' links', '把 ' + state.urls.length + ' 个链接整理成表格');
  if (state.managed) $('task').textContent = state.name;
  let detail = activity(label);
  if (loading) detail = t('Opening a fresh browser…', '正在启动独立浏览器…');
  else if (mode === 'ready') detail = t('Start the demo, then try typing in launch.js.', '开始演示，然后试着在 launch.js 里打字。');
  else if (mode === 'done' && demo) {
    $('task').textContent = t('Shortlist ready', '清单已完成');
    detail = t(rowCount + ' rows checked. Download the sheet or try your own links.', '已核对 ' + rowCount + ' 行。可以下载表格，或用自己的链接试一试。');
  } else if (mode === 'switching') detail = t('Finishing the current action…', '正在等待当前操作结束…');
  else if (mode === 'error') detail = state.error;
  else if (mode === 'paused') detail = reason ? t('Agent request · ', 'Agent 请求 · ') + reason : t('Automation paused. Your workspace stays open.', '已暂停自动操作，工作区会保持打开。');
  else if (hand) detail = writer ? (desktop ? t('Save in the active app first. Downloads use the last saved notes or first sheet.', '先在应用里保存，再下载笔记或首张工作表。')
    : t('Click inside the browser to type. Esc returns to the controls.', '点击右侧画面即可输入，按 Esc 回到控制按钮。'))
    : t('Another viewer has control. Pause to reclaim it.', '另一窗口正在操作。暂停后可重新接管。');
  if (!connected && state.managed) {
    $('mode').textContent = t('Closed', '已关闭');
    detail = t('This task window closed. Return to the team queue to review its status and results.', '此任务窗口已关闭。请返回团队队列查看状态和结果。');
  } else if (!connected) detail = t('Reconnecting to the local workspace…', '正在重新连接本地工作区…');
  if ($('step').textContent !== detail) $('step').textContent = detail;
  $('start').hidden = mcp || !ready || !!state.managed;
  $('start').classList.toggle('primary', mode !== 'done');
  $('start').querySelector('span').textContent = demo && mode !== 'ready' ? t('Replay', '再试一次') : t('Start demo', '开始演示');
  $('pause-task').hidden = mode !== 'running' && !(hand && !writer);
  $('take').hidden = !['running', 'paused'].includes(mode);
  $('resume').hidden = mode !== 'paused' && !writer;
  $('resume').classList.toggle('primary', writer);
  $('resume').querySelector('span').textContent = writer ? t('Hand back', '交还') : t('Resume', '继续');
  $('download').hidden = mode !== 'done' || !rowCount || !!state.managed;
  for (const button of $('tools').children) button.disabled = !available;
  if (old?.id !== state.id || old?.mode !== mode || !connected) point(state.pointer);
}

// Commands are acknowledged over HTTP. Only the ordered stream updates the visible state.
async function post(body) {
  const response = await fetch('/command', {
    method: 'POST', headers: { ...headers, 'Content-Type': 'application/json' },
    body: JSON.stringify(body)
  });
  const result = await response.json();
  if (!response.ok) throw new Error(result.error);
  return result;
}

async function submit(command) {
  if (busy || !connected) return;
  busy = true;
  notice();
  render(state);
  try {
    return await post({ id: state.id, epoch: state.epoch, ...command });
  } catch (error) {
    notice(error.message);
  } finally {
    busy = false;
    render(state);
  }
}

function missingLink() {
  notice(t('Use the complete private link from your terminal, including everything after #.', '请使用终端里的完整私密链接，保留 # 后的所有内容。'));
}
async function listen() {
  if (!/^[0-9a-f]{64}$/.test(token || '')) return;
  let attempts = 0;
  for (;;) {
    try {
      const response = await fetch('/stream', { headers });
      if (response.status === 401) {
        notice(t('That link is no longer valid. Open the full link from your terminal.', '链接已失效。请从终端重新打开完整链接。'));
        return;
      }
      if (!response.ok) throw new Error('Unavailable');
      const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
      let buffer = '';
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += value;
        let end;
        while ((end = buffer.indexOf('\n')) >= 0) {
          const item = JSON.parse(buffer.slice(0, end));
          buffer = buffer.slice(end + 1);
          if (item.state) {
            connected = true;
            attempts = 0;
            render(item.state);
          }
          if (item.frame) $('live').src = 'data:image/jpeg;base64,' + item.frame;
          if (item.pointer) point(item.pointer);
        }
      }
    } catch { /* Reconnect after a suspended viewer or interrupted stream. */ }
    connected = false;
    if (state) render(state);
    if (state?.managed && (['done', 'error', 'closed'].includes(state.mode) || ++attempts >= 3)) break;
    await new Promise(resolve => setTimeout(resolve, 1250));
  }
}

function transfer(target, note) {
  return submit({ command: 'control', target, note });
}
$('start').onclick = () => {
  void submit({ command: 'start', kind: 'demo' });
  draft.focus({ preventScroll: true });
};
$('pause-task').onclick = () => transfer('paused');
$('take').onclick = () => transfer('human');
$('resume').onclick = async () => {
  const generation = inputGeneration;
  await inputQueue;
  if (generation !== inputGeneration || !connected) return;
  if (state.kind === 'mcp') {
    $('note').value = '';
    $('handback').showModal();
  } else await transfer('running');
};
$('return').onclick = () => {
  $('handback').close();
  void transfer('running', $('note').value);
};
$('download').onclick = async () => {
  const result = await submit({ command: 'csv' });
  if (!result?.csv) return;
  download(result.csv, 'text/csv', state.kind === 'demo' ? 'kitpick.csv' : 'sources.csv');
};
function download(text, type, name) {
  const link = document.createElement('a');
  link.href = URL.createObjectURL(new Blob([text], { type: type + ';charset=utf-8' }));
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 30_000);
}
for (const app of document.querySelectorAll('button[data-ref]')) {
  app.onclick = () => {
    input({ type: 'click', ref: app.dataset.ref });
    keyboard.focus({ preventScroll: true });
  };
}
$('native-save').onclick = () => input({ type: 'press', key: 'ControlOrMeta+S' });
async function exportFile(command) {
  const generation = inputGeneration;
  await inputQueue;
  if (generation !== inputGeneration || !state?.writer) return;
  const result = await submit({ command });
  if (generation !== inputGeneration) return;
  if (typeof result?.text === 'string') download(result.text, 'text/plain', 'Notes.txt');
  if (typeof result?.csv === 'string') download(result.csv, 'text/csv', 'Sheet.csv');
}
$('export-notes').onclick = () => exportFile('notes');
$('export-sheet').onclick = () => exportFile('sheet');
$('connect').onclick = () => {
  $('copy-status').textContent = '';
  $('agent-modal').showModal();
};
$('copy-setup').onclick = async () => {
  const prompt = $('setup-prompt');
  try {
    await navigator.clipboard.writeText(prompt.textContent);
    $('copy-status').textContent = t('Copied. Paste into your local assistant.', '已复制，请粘贴到本地助手。');
  } catch {
    if (!$('agent-modal').open) return;
    getSelection().selectAllChildren(prompt);
    $('copy-status').textContent = t('Copy the selected text with Ctrl+C or ⌘C.', '请按 Ctrl+C 或 ⌘C 复制选中的文字。');
  }
};
$('links').onclick = () => {
  $('pages').value = state.urls.join('\n');
  $('sheet-modal').showModal();
  $('pages').focus();
};
$('pages').oninput = () => $('pages').setCustomValidity('');
$('build').onclick = () => {
  const urls = $('pages').value.split(/\r?\n/).map(line => line.trim()).filter(Boolean);
  if (!urls.length || urls.length > 20 || urls.some(u => {
    try {
      const parsed = new URL(u);
      return !/^https?:\/\/[^/\\\s]/i.test(u) || !!parsed.username || !!parsed.password;
    } catch { return true; }
  })) {
    $('pages').setCustomValidity(t('Enter 1–20 full HTTP(S) page URLs without credentials.', '请输入 1 到 20 个完整的 HTTP(S) 网址，网址里不能含有账号或密码。'));
    $('pages').reportValidity();
    return;
  }
  $('sheet-modal').close();
  void submit({ command: 'start', kind: 'links', urls });
};
for (const button of document.querySelectorAll('.dismiss')) button.onclick = () => button.closest('dialog').close();
function expansionTitle() {
  const title = document.body.classList.contains('expanded') ? t('Show both panels', '显示两个面板') : t('Expand workspace', '放大工作区');
  $('expand-view').title = title;
  $('expand-view').setAttribute('aria-label', title);
}
$('expand-view').onclick = () => {
  document.body.classList.toggle('expanded');
  expansionTitle();
};

// Preserve the user's keystroke order and bind every event to the control epoch at capture time.
let inputQueue = Promise.resolve();
let inputGeneration = 0;
let queuedSwipe;
function input(action, gesture) {
  if (!connected || !state?.writer) return;
  // Merge adjacent moves only while they are waiting behind an in-flight input.
  if (gesture && queuedSwipe?.gesture === gesture) {
    queuedSwipe.action.deltaY = scrollDelta(queuedSwipe.action.deltaY + action.deltaY);
    return;
  }
  queuedSwipe = gesture && { gesture, action };
  const generation = inputGeneration;
  const body = { command: 'input', id: state.id, epoch: state.epoch, action };
  inputQueue = inputQueue.then(() => {
    if (queuedSwipe?.action === action) queuedSwipe = null;
    if (gesture && !action.deltaY) return;
    if (connected && generation === inputGeneration) return post(body);
  }).catch(error => {
    if (generation !== inputGeneration) return;
    inputGeneration++;
    notice(error.message + t(' Later keystrokes were dropped. Check the field before continuing.', ' 后续输入未发送。请检查当前字段后再继续。'));
  });
}
function position(event, rect = $('screen').getBoundingClientRect()) {
  return {
    x: Math.min(959, Math.max(0, Math.floor((event.clientX - rect.left) * 960 / rect.width))),
    y: Math.min(639, Math.max(0, Math.floor((event.clientY - rect.top) * 640 / rect.height)))
  };
}
function scrollDelta(delta) {
  return Math.max(-4096, Math.min(4096, Math.round(delta)));
}
// Touch pointers are implicitly captured. Only a single, stationary touch may click.
let swipe;
let tapGeneration;
// A pinch can start with one finger inside the preview and the other outside it.
document.addEventListener('pointerdown', event => {
  if (event.pointerType === 'touch' && !event.isPrimary) swipe = null;
});
keyboard.onpointerdown = event => {
  swipe = null;
  tapGeneration = inputGeneration;
  if (event.pointerType !== 'touch') return;
  tapGeneration = null;
  if (!event.isPrimary || keyboard.disabled) return;
  const rect = $('screen').getBoundingClientRect();
  swipe = {
    id: event.pointerId, generation: inputGeneration, origin: position(event, rect),
    x: event.clientX, y: event.clientY, scale: 640 / rect.height,
    offset: 0, dragged: false
  };
};
keyboard.onpointermove = event => {
  if (!swipe || event.pointerId !== swipe.id || swipe.generation !== inputGeneration) return;
  const dy = swipe.y - event.clientY;
  if (!swipe.dragged && Math.hypot(event.clientX - swipe.x, dy) < 8) return;
  swipe.dragged = true;
  const offset = Math.round(dy * swipe.scale);
  const deltaY = scrollDelta(offset - swipe.offset);
  swipe.offset = offset;
  if (deltaY) input({ type: 'scroll', ...swipe.origin, deltaY }, swipe);
};
keyboard.onpointercancel = () => { swipe = null; };
keyboard.onpointerup = event => {
  if (event.pointerId !== swipe?.id) return;
  if (!swipe.dragged) tapGeneration = swipe.generation;
  swipe = null;
};
keyboard.onclick = event => {
  if (tapGeneration === inputGeneration) input({ type: 'point', ...position(event) });
};
keyboard.onwheel = event => {
  // Leave pinch-to-zoom to the viewer. Remote scrolling uses CSS pixels.
  if (event.ctrlKey) return;
  event.preventDefault();
  const unit = event.deltaMode === WheelEvent.DOM_DELTA_LINE ? 16 :
    event.deltaMode === WheelEvent.DOM_DELTA_PAGE ? 640 : 1;
  const deltaY = scrollDelta(event.deltaY * unit);
  if (deltaY) input({ type: 'scroll', ...position(event), deltaY });
};
const keys = new Set(['Enter', 'Tab', 'Backspace', 'Delete', 'ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End', 'PageUp', 'PageDown']);
keyboard.onkeydown = event => {
  if (event.isComposing) return;
  let key = event.key;
  if (key === 'Escape') {
    event.preventDefault();
    $('resume').focus();
    return;
  }
  if ((event.ctrlKey || event.metaKey) && key.toLowerCase() === 'a') key = 'ControlOrMeta+A';
  else if (state.desktop && (event.ctrlKey || event.metaKey) && key.toLowerCase() === 's') key = 'ControlOrMeta+S';
  else if (event.ctrlKey || event.metaKey || event.altKey || !keys.has(key)) return;
  if (key === 'Tab' && event.shiftKey) key = 'Shift+Tab';
  event.preventDefault();
  input({ type: 'press', key });
};
function sendText() {
  if (keyboard.value) input({ type: 'type', text: keyboard.value });
  keyboard.value = '';
}
keyboard.oninput = event => { if (!event.isComposing) sendText(); };
keyboard.oncompositionend = sendText;

function translate() {
  expansionTitle();
  $('count').textContent = t(count + ' typed', '已输入 ' + count + ' 个字符');
  if (state) render(state);
  else if (!/^[0-9a-f]{64}$/.test(token || '')) missingLink();
}
language(translate);
translate();
void listen();
