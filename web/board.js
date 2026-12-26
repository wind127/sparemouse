import { token, headers, viewerLink } from './private.js';
import { t, language, activity as localLabel, windowsPause, windowsScope } from './language.js';

const $ = id => document.getElementById(id);
const sessions = $('sessions');
const cards = new Map();
const modes = {
  running: 'Running', paused: 'Paused', human: 'Manual control',
  switching: 'Switching', error: 'Stopped',
};

function text(element, value) {
  const safe = String(value || '').replace(/[0-9a-f]{64}/gi, '[private]');
  if (element.textContent !== safe) element.textContent = safe;
}

function status(mode, label, message = '') {
  $('status').dataset.mode = mode;
  text($('status').querySelector('span'), label);
  text($('feedback'), message);
  $('feedback').hidden = !message;
}

function makeCard() {
  const root = $('workspace').content.firstElementChild.cloneNode(true);
  const card = {
    root, state: root.querySelector('.state'), open: root.querySelector('.open'),
    name: root.querySelector('.workspace-name'),
    preview: root.querySelector('.preview'), placeholder: root.querySelector('.placeholder'),
  };
  card.name.id = 'workspace-' + crypto.randomUUID();
  root.setAttribute('aria-labelledby', card.name.id);
  card.open.setAttribute('aria-describedby', card.name.id);
  // Keep viewer secrets out of the DOM, address hints and page referrers.
  card.open.addEventListener('click', () => {
    if (card.link) window.open(card.link, '_blank', 'noopener,noreferrer');
  });
  card.preview.addEventListener('error', () => {
    card.preview.hidden = true;
    card.placeholder.hidden = false;
  });
  sessions.append(root);
  return card;
}

function preview(card, image, message, mimeType) {
  text(card.placeholder.querySelector('span'), message);
  if (card.image === image) return;
  card.image = image;
  card.preview.hidden = !image;
  card.placeholder.hidden = !!image;
  if (image) card.preview.src = (mimeType === 'image/png' ? 'data:image/png;base64,' : 'data:image/jpeg;base64,') + image;
  else card.preview.removeAttribute('src');
}

function suspend(message) {
  for (const card of cards.values()) {
    preview(card, '', message);
    // Invalidate stale destinations without blurring the currently focused button.
    card.link = '';
    card.open.setAttribute('aria-disabled', 'true');
  }
}

function update(card, session) {
  const { name, site, label, reason, engine, link, windowsMode, scope } = session;
  const mode = Object.hasOwn(modes, session.mode) ? session.mode : 'error';
  const visible = mode === 'running' || mode === 'paused';
  card.root.dataset.mode = card.state.dataset.mode = mode;
  text(card.name, name);
  text(card.state.querySelector('span'), localLabel(modes[mode]));
  card.open.firstChild.data = t('Open', '打开');
  card.open.title = t('Open in a new tab', '在新标签页中打开');
  card.preview.alt = t('Workspace preview', '工作区预览');
  text(card.root.querySelector('.site'), visible ? site : '');
  text(card.root.querySelector('.engine'), engine);
  const access = card.root.querySelector('.windows-access');
  const direct = windowsMode === 'direct';
  access.hidden = !direct;
  text(access, direct ? 'Windows Direct · ' + windowsScope(scope) : '');
  const paused = direct ? windowsPause(session) : reason || t('Automation paused', '自动操作已暂停');
  const activity = mode === 'paused' ? paused
    : mode === 'human' ? t('A viewer has control', '操作员已接管')
    : mode === 'switching' ? t('Transferring control', '正在交接控制权')
    : mode === 'error' ? t('Open the workspace for details', '打开工作区查看详情') : localLabel(label);
  text(card.root.querySelector('.activity'), activity);
  const message = mode === 'human' ? t('Preview hidden during manual control', '人工接管中，已隐藏画面')
    : direct && mode === 'paused' ? t('Preview hidden while paused', '暂停期间已隐藏画面')
    : direct && mode === 'running' && !scope?.screen ? t('Image sharing is off.', '未开启截图共享。')
    : visible ? t('Waiting for a preview', '正在等待画面') : t('Preview unavailable', '暂时无法预览');
  preview(card, visible && site && typeof session.image === 'string' ? session.image : '', message, session.mimeType);
  card.link = viewerLink(link);
  card.open.removeAttribute('aria-disabled');
  card.open.disabled = !card.link;
}

function render(list) {
  const live = new Set();
  for (const session of list) {
    if (!session?.id || live.has(session.id)) continue;
    live.add(session.id);
    if (!cards.has(session.id)) cards.set(session.id, makeCard());
    update(cards.get(session.id), session);
  }
  // Keep existing button nodes and tab order stable across polls.
  for (const [id, card] of cards) {
    if (!live.has(id)) {
      card.root.remove();
      cards.delete(id);
    }
  }
  $('empty-board').hidden = cards.size > 0;
  $('hint').hidden = !cards.size;
  status(cards.size ? 'running' : '', t(cards.size + ' connected', '已连接 ' + cards.size + ' 个'));
}

let timer;
let pending;
let authorized = /^[a-f0-9]{64}$/.test(token || '');

function unauthorized() {
  authorized = false;
  render([]);
  $('empty-board').hidden = true;
  status('error', t('Link required', '需要链接'), t('Open the full private board link from your terminal.', '请从终端打开完整的工作区总览私密链接。'));
}

async function poll() {
  if (!authorized || document.hidden || pending) return;
  const controller = new AbortController();
  pending = controller;
  const timeout = setTimeout(() => controller.abort(), 6000);
  try {
    const response = await fetch('/sessions', {
      headers,
      cache: 'no-store', redirect: 'error', signal: controller.signal,
    });
    if (pending !== controller) return;
    if (response.status === 401 || response.status === 403) return unauthorized();
    if (!response.ok) throw new Error();
    const data = await response.json();
    if (!Array.isArray(data.sessions)) throw new Error();
    if (pending === controller) render(data.sessions);
  } catch {
    if (pending !== controller) return;
    suspend(t('Waiting for the local connection', '正在等待本机连接'));
    $('empty-board').hidden = true;
    status('error', t('Reconnecting', '重新连接中'), t('Keep the board running in your terminal. Retrying automatically.', '请保持总览服务运行。正在自动重试。'));
  } finally {
    clearTimeout(timeout);
    if (pending === controller) {
      pending = null;
      if (authorized && !document.hidden) timer = setTimeout(poll, 1000);
    }
  }
}

document.addEventListener('visibilitychange', () => {
  clearTimeout(timer);
  if (document.hidden) {
    pending?.abort();
    pending = null;
    // A person may take control in the viewer while the board is backgrounded.
    suspend(t('Refreshing preview', '正在刷新预览'));
  } else void poll();
});

language(() => {
  if (!authorized) return unauthorized();
  clearTimeout(timer);
  void poll();
});
if (authorized) void poll();
else unauthorized();
