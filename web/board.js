const $ = id => document.getElementById(id);
const sessions = $('sessions');
const cards = new Map();
const viewer = crypto.randomUUID();
const modes = {
  running: 'Running', paused: 'Paused', human: 'Manual control',
  switching: 'Switching', error: 'Stopped',
};

let token = location.hash.slice(1);
if (token) history.replaceState(null, '', '/');
try {
  if (token) sessionStorage.setItem('sparemouse', token);
  else token = sessionStorage.getItem('sparemouse');
} catch { /* The full link still works when tab storage is disabled. */ }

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

function viewerLink(value) {
  if (typeof value !== 'string') return '';
  const match = /^http:\/\/127\.0\.0\.1:([1-9]\d{0,4})\/#[a-f0-9]{64}$/.exec(value);
  return match && Number(match[1]) <= 65535 ? value : '';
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

function preview(card, image, message) {
  text(card.placeholder.querySelector('span'), message);
  if (card.image === image) return;
  card.image = image;
  card.preview.hidden = !image;
  card.placeholder.hidden = !!image;
  if (image) card.preview.src = 'data:image/jpeg;base64,' + image;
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
  const { name, site, label, reason, engine, link } = session;
  const mode = Object.hasOwn(modes, session.mode) ? session.mode : 'error';
  const visible = mode === 'running' || mode === 'paused';
  card.root.dataset.mode = card.state.dataset.mode = mode;
  text(card.name, name);
  text(card.state.querySelector('span'), modes[mode]);
  text(card.root.querySelector('.site'), visible ? site : '');
  text(card.root.querySelector('.engine'), engine);
  const activity = mode === 'paused' ? reason || 'Automation paused'
    : mode === 'human' ? 'A viewer has control'
    : mode === 'switching' ? 'Transferring control'
    : mode === 'error' ? 'Open the workspace for details' : label;
  text(card.root.querySelector('.activity'), activity);
  const message = mode === 'human' ? 'Preview hidden during manual control'
    : visible ? 'Waiting for a preview' : 'Preview unavailable';
  preview(card, visible && site && typeof session.image === 'string' ? session.image : '', message);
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
  status(cards.size ? 'running' : '', cards.size + ' connected');
}

let timer;
let pending;
let authorized = /^[a-f0-9]{64}$/.test(token || '');

function unauthorized() {
  authorized = false;
  render([]);
  $('empty-board').hidden = true;
  status('error', 'Link required', 'Open the full private board link from your terminal.');
}

async function poll() {
  if (!authorized || document.hidden || pending) return;
  const controller = new AbortController();
  pending = controller;
  const timeout = setTimeout(() => controller.abort(), 6000);
  try {
    const response = await fetch('/sessions', {
      headers: { Authorization: 'Bearer ' + token, 'X-Viewer': viewer },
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
    suspend('Waiting for the local connection');
    $('empty-board').hidden = true;
    status('error', 'Reconnecting', 'Keep the board running in your terminal. Retrying automatically.');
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
    suspend('Refreshing preview');
  } else void poll();
});

if (authorized) void poll();
else unauthorized();
