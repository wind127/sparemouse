const $ = id => document.getElementById(id);
const draft = $('draft');
const keyboard = $('keyboard');
const viewer = crypto.randomUUID();
let token = location.hash.slice(1);
if (token) history.replaceState(null, '', '/');
try {
  if (token) sessionStorage.setItem('sparemouse', token);
  else token = sessionStorage.getItem('sparemouse');
} catch { /* With tab storage disabled, reopening the full viewer link still works. */ }

const headers = { Authorization: 'Bearer ' + token, 'X-Viewer': viewer };
const launch = 'npx -y https://github.com/wind127/sparemouse/releases/download/v0.1.0/sparemouse-0.1.0.tgz';
$('config').textContent = 'codex mcp add sparemouse -- ' + launch + ' mcp';
$('watch').textContent = launch + ' watch';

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
  $('count').textContent = count + ' typed';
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
  $('mode').textContent = !connected ? 'Disconnected' : loading ? 'Starting' : hand && !writer ? 'In use' : titles[mode];
  $('hint').textContent = desktop ? 'Your agent has a private Linux desktop. Save and export your work before closing it.'
    : mcp ? 'Your agent has its own browser. Step in whenever you need to.'
    : demo ? 'Keep typing on the left while a script builds a shortlist on the right.'
    : 'Keep writing while the browser turns your links into a source sheet.';
  $('browser').textContent = hand && writer ? 'You have control' : state.name || (desktop ? 'Linux desktop' : 'Agent browser');
  if (state.name) document.title = state.name + ' · SpareMouse';
  const visibleUrl = url.split(/[?#]/, 1)[0];
  $('address').textContent = desktop ? 'Offline · Linux' : url === 'about:blank' ? 'New tab' : visibleUrl.replace(/^https?:\/\//, '').replace(/\/$/, '');
  $('address').title = visibleUrl;
  $('empty').hidden = url !== 'about:blank' || !mcp;
  $('engine').textContent = state.engine + (desktop ? ' · Temporary container' : ' · Temporary profile');
  $('source').textContent = desktop ? 'MCP · No external network' : mcp ? 'MCP · ' + state.origins.join(', ') : demo ? 'Offline demo · Scripted actions' : 'Link sheet · Page metadata';
  $('native').hidden = !desktop || !writer;
  for (const button of $('native').querySelectorAll('button')) button.disabled = !available;
  $('who').textContent = mcp ? 'AI' : 'Script';
  $('links').hidden = mcp;
  $('links').disabled = !ready || !available;
  $('connect').hidden = mcp;
  $('remote').classList.toggle('owned', hand && writer);
  keyboard.disabled = !connected || !writer;
  $('task').textContent = demo ? 'Shortlist three design tools under $15/mo'
    : mcp ? 'Connected over MCP' : 'Build a sheet from ' + state.urls.length + ' links';
  let detail = label;
  if (loading) detail = 'Opening a fresh browser…';
  else if (mode === 'ready') detail = 'Start the demo, then try typing in launch.js.';
  else if (mode === 'done' && demo) {
    $('task').textContent = 'Shortlist ready';
    detail = rowCount + ' rows checked. Download the sheet or try your own links.';
  } else if (mode === 'switching') detail = 'Finishing the current action…';
  else if (mode === 'error') detail = state.error;
  else if (mode === 'paused') detail = reason ? 'Agent request · ' + reason : 'Automation paused. Your workspace stays open.';
  else if (hand) detail = writer ? (desktop ? 'Save in the active app first. Downloads use the last saved notes or first sheet.'
    : 'Click inside the browser to type. Esc returns to the controls.')
    : 'Another viewer has control. Pause to reclaim it.';
  if (!connected) detail = 'Reconnecting to the local browser…';
  if ($('step').textContent !== detail) $('step').textContent = detail;
  $('start').hidden = mcp || !ready;
  $('start').classList.toggle('primary', mode !== 'done');
  $('start').querySelector('span').textContent = demo && mode !== 'ready' ? 'Replay' : 'Start demo';
  $('pause-task').hidden = mode !== 'running' && !(hand && !writer);
  $('take').hidden = !['running', 'paused'].includes(mode);
  $('resume').hidden = mode !== 'paused' && !writer;
  $('resume').classList.toggle('primary', writer);
  $('resume').querySelector('span').textContent = writer ? 'Hand back' : 'Resume';
  $('download').hidden = mode !== 'done' || !rowCount;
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

async function listen() {
  if (!/^[0-9a-f]{64}$/.test(token || '')) {
    notice('Use the complete private link from your terminal, including everything after #.');
    return;
  }
  for (;;) {
    try {
      const response = await fetch('/stream', { headers });
      if (response.status === 401) {
        notice('That link is no longer valid. Open the full link from your terminal.');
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
            render(item.state);
          }
          if (item.frame) $('live').src = 'data:image/jpeg;base64,' + item.frame;
          if (item.pointer) point(item.pointer);
        }
      }
    } catch { /* Reconnect after a suspended viewer or interrupted stream. */ }
    connected = false;
    if (state) render(state);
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
$('connect').onclick = () => $('agent-modal').showModal();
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
    $('pages').setCustomValidity('Enter 1–20 full HTTP(S) page URLs without credentials.');
    $('pages').reportValidity();
    return;
  }
  $('sheet-modal').close();
  void submit({ command: 'start', kind: 'links', urls });
};
for (const button of document.querySelectorAll('.dismiss')) button.onclick = () => button.closest('dialog').close();
$('expand-view').onclick = () => {
  const expanded = document.body.classList.toggle('expanded');
  const title = expanded ? 'Show both panels' : 'Expand browser';
  $('expand-view').title = title;
  $('expand-view').setAttribute('aria-label', title);
};

// Preserve the user's keystroke order and bind every event to the control epoch at capture time.
let inputQueue = Promise.resolve();
let inputGeneration = 0;
function input(action) {
  if (!connected || !state?.writer) return;
  const generation = inputGeneration;
  const body = { command: 'input', id: state.id, epoch: state.epoch, action };
  inputQueue = inputQueue.then(() => {
    if (connected && generation === inputGeneration) return post(body);
  }).catch(error => {
    if (generation !== inputGeneration) return;
    inputGeneration++;
    notice(error.message + ' Later keystrokes were dropped. Check the field before continuing.');
  });
}
function position(event) {
  const rect = $('screen').getBoundingClientRect();
  return {
    x: Math.min(959, Math.max(0, Math.floor((event.clientX - rect.left) * 960 / rect.width))),
    y: Math.min(639, Math.max(0, Math.floor((event.clientY - rect.top) * 640 / rect.height)))
  };
}
keyboard.onclick = event => input({ type: 'point', ...position(event) });
keyboard.onwheel = event => {
  event.preventDefault();
  input({ type: 'scroll', ...position(event), deltaY: Math.max(-4096, Math.min(4096, Math.round(event.deltaY))) });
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

void listen();
