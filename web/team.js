import { headers, token, viewerLink } from './private.js';
import { activity, language, t } from './language.js';

const $ = id => document.getElementById(id);
const cards = new Map();
const rows = new Map();
const live = task => ['running', 'starting', 'cancelling'].includes(task.state);
const finished = task => !live(task) && task.state !== 'queued';
let board, selected, timer, busy = false, generation = 0;

function text(el, value) {
  if (el.textContent !== value) el.textContent = value;
}

function notice(message = '') {
  const dialog = document.querySelector('dialog[open]');
  if (dialog) dialog.append($('feedback'));
  else $('layout').before($('feedback'));
  text($('feedback'), message);
  $('feedback').hidden = !message;
}

function title(task) {
  if (task.kind === 'merge') return t('Combined shortlist', '合并清单');
  if (task.kind === 'demo') return task.title === 'Design tools'
    ? t(task.title, '设计工具') : t(task.title, '开发工具');
  return task.title;
}

function position(id) {
  return board.tasks.findIndex(task => task.id === id) + 1;
}

function status(task) {
  if (task.finishing) return t('Finishing', '正在收尾');
  if (task.state === 'running') {
    if (task.mode === 'human') return t('Manual control', '人工接管中');
    if (task.mode === 'paused') return t('Paused', '已暂停');
    if (task.mode === 'switching') return t('Switching', '切换中');
    if (task.kind === 'agent' && !task.claimed) return t('Awaiting agent', '等待领取');
    return t('Running', '运行中');
  }
  return {
    done: t('Done', '已完成'), failed: t('Failed', '失败'), queued: t('Queued', '排队中'),
    cancelled: t('Cancelled', '已取消'), cancelling: t('Stopping', '正在停止'),
    starting: t('Starting', '启动中'), blocked: t('Blocked', '上游未完成')
  }[task.state];
}

function describe(task) {
  if (task.state === 'queued' && task.workerId && !board.workers.some(item => item.id === task.workerId)) {
    return t('Offline · cancel to reassign', '已离线，取消后可重新指派');
  }
  if (task.state === 'queued' && task.needs.length) {
    const numbers = task.needs.map(id => '#' + position(id)).join(' + ');
    return t('After ', '等待 ') + numbers;
  }
  const label = task.workerName || (task.rowCount ? t(task.rowCount + (task.rowCount === 1 ? ' row' : ' rows'), task.rowCount + ' 行') : '');
  return status(task) + (label ? ' · ' + label : '');
}

function open(url) {
  const safe = viewerLink(url);
  if (safe) window.open(safe, '_blank', 'noopener,noreferrer');
}

function updateCard(task) {
  let card = cards.get(task.id);
  if (!card) {
    card = $('card').content.firstElementChild.cloneNode(true);
    $('active').append(card);
    cards.set(task.id, card);
  }
  const find = selector => card.querySelector(selector);
  const preview = find('.preview');
  const pointer = find('.pointer');
  const visible = task.image && ['running', 'paused'].includes(task.mode);
  const mode = task.mode || task.state;
  card.dataset.mode = mode;
  text(find('h2'), title(task));
  find('.state').dataset.mode = mode;
  text(find('.state span'), status(task));
  preview.hidden = !visible;
  find('.waiting').hidden = !!visible;
  if (visible) {
    const src = 'data:image/jpeg;base64,' + task.image;
    if (preview.src !== src) preview.src = src;
  } else {
    preview.removeAttribute('src');
    text(find('.waiting'), mode === 'human' ? t('Private while you have control', '接管中，已隐藏画面') : status(task));
  }
  pointer.toggleAttribute('hidden', !visible || !task.pointer);
  if (visible && task.pointer) {
    pointer.style.left = task.pointer.x / 9.6 + '%';
    pointer.style.top = task.pointer.y / 6.4 + '%';
  }
  const button = find('.open');
  button.disabled = !viewerLink(task.link);
  button.onclick = () => open(task.link);
  text(button.querySelector('span'), t('Open', '打开'));
  button.setAttribute('aria-label', t('Open ', '打开 ') + title(task));
  const suspend = find('.suspend');
  suspend.hidden = task.kind === 'agent' || !['running', 'paused'].includes(mode);
  text(suspend, mode === 'paused' ? t('Resume', '继续') : t('Pause', '暂停'));
  suspend.onclick = () => send({ action: 'control', id: task.id, epoch: task.epoch,
    target: mode === 'running' ? 'paused' : 'running' });
  const label = task.kind === 'agent' && !task.claimed && mode === 'running'
    ? t('Ask your agent to call task_next', '请让 Agent 调用 task_next') : activity(task.label);
  text(find('.activity strong'), task.reason || label || status(task));
  text(find('.activity small'), task.workerName || (task.kind === 'demo'
    ? t('Offline script', '离线脚本') : t('Page metadata', '网页资料')));
}

function updateRow(task, index) {
  let row = rows.get(task.id);
  if (!row) {
    row = $('row').content.firstElementChild.cloneNode(true);
    $('list').append(row);
    rows.set(task.id, row);
  }
  row.dataset.state = task.state;
  text(row.querySelector('.number'), String(index + 1));
  text(row.querySelector('bdi'), title(task));
  text(row.querySelector('small'), describe(task));
  const details = row.querySelector('.details');
  details.setAttribute('aria-pressed', String(selected === task.id));
  details.onclick = () => {
    if (live(task)) {
      const card = cards.get(task.id);
      card?.scrollIntoView({ block: 'nearest' });
      card?.querySelector('.open').focus({ preventScroll: true });
    } else {
      selected = selected === task.id ? undefined : task.id;
      render();
      if (selected) $('result').scrollIntoView({ block: 'nearest' });
    }
  };
  const cancel = row.querySelector('.cancel');
  cancel.hidden = finished(task) || !!task.finishing || task.state === 'cancelling';
  cancel.setAttribute('aria-label', t('Cancel ', '取消 ') + title(task));
  cancel.onclick = () => confirmAction({ action: 'cancel', id: task.id, epoch: task.epoch }, t('Cancel task', '取消任务'),
    (task.mode === 'human' && task.kind !== 'agent' ? t('This will close the browser under manual control. ', '此操作会关闭正在人工接管的浏览器。') : '') +
    title(task) + t(' will stop. Dispatched actions may already have taken effect. Dependent tasks will be blocked.',
      ' 将停止。已经发出的操作可能已生效，依赖它的任务将被阻止。'));
}

function showResult(task) {
  $('result').hidden = !task;
  if (!task) {
    if (!board.tasks.length) {
      for (const id of ['text', 'result-name', 'outcome']) text($(id), '');
      for (const id of ['save', 'save-text', 'pass']) $(id).onclick = null;
      $('shortlist').tBodies[0].replaceChildren();
      delete $('shortlist').dataset.id;
      $('after').replaceChildren();
    }
    return;
  }
  text($('outcome'), '#' + position(task.id) + ' · ' + describe(task));
  text($('result-name'), title(task));
  const issue = task.state === 'blocked' ? t('An earlier task did not finish successfully.', '上游任务未成功完成。') : activity(task.issue);
  const table = $('shortlist');
  table.hidden = !task.shortlist;
  if (task.shortlist && table.dataset.id !== task.id) {
    const body = table.tBodies[0];
    body.replaceChildren();
    let total = 0;
    for (const row of task.shortlist) {
      const entry = body.insertRow();
      text(entry.insertCell(), row.Tool);
      text(entry.insertCell(), row['Use case']);
      text(entry.insertCell(), '$' + row['Monthly USD']);
      total += row['Monthly USD'];
    }
    text(table.querySelector('tfoot td'), '$' + total);
    table.dataset.id = task.id;
  }
  text($('text'), task.shortlist ? '' : [task.result, issue].filter(Boolean).join('\n') || describe(task));
  $('save').hidden = !task.rowCount;
  text($('save').querySelector('span'), task.kind === 'links' ? t('Save this row', '下载这一行') : t('Save CSV', '下载 CSV'));
  $('save').onclick = () => download(task.id);
  $('save-text').hidden = task.kind !== 'agent' || task.state !== 'done';
  $('save-text').onclick = () => saveFile(task.result, 'text/plain', 'sparemouse-task-' + position(task.id) + '.txt');
  $('pass').hidden = task.state !== 'done';
  $('pass').onclick = () => assign(task.id);
  $('back').hidden = !selected;
}

function render() {
  if (!board) return;
  const { tasks, workers, limit, paused } = board;
  const active = tasks.filter(live);
  const queued = tasks.filter(item => item.state === 'queued');
  const done = tasks.filter(item => item.state === 'done');
  const empty = tasks.length === 0;
  $('layout').hidden = false;
  $('start').hidden = $('no-tasks').hidden = !empty;
  $('demo').hidden = empty;
  $('hold').setAttribute('aria-pressed', String(paused));
  $('hold').querySelector('use').setAttribute('href', paused ? '#play' : '#pause');
  text($('hold').querySelector('span'), paused ? t('Resume queue', '继续派发') : t('Hold queue', '暂停派发'));
  if (document.activeElement !== $('limit')) $('limit').value = limit;
  $('hold-info').hidden = !paused;
  text($('workers').querySelector('span'), workers.length
    ? t(workers.length + (workers.length === 1 ? ' agent' : ' agents'), workers.length + ' 个 Agent')
    : t('Connect agent', '连接 Agent'));
  $('workers').setAttribute('aria-label', t('Manage agents', '管理 Agent'));
  text($('hint'), empty ? t('Run tasks side by side. Step into any workspace.', '让多个任务并行运行，随时接管其中一个。')
    : t(active.length + ' active  ·  ' + queued.length + ' queued  ·  ' + done.length + ' done',
        active.length + ' 个活跃  ·  ' + queued.length + ' 个排队  ·  ' + done.length + ' 个完成'));
  text($('connection'), board.discoveryError ? t('Agent discovery unavailable', '无法查找 Agent') : t('Connected locally', '已连接本机'));
  for (const [id, card] of cards) {
    if (!active.some(item => item.id === id)) { card.remove(); cards.delete(id); }
  }
  for (const [id, row] of rows) {
    if (!tasks.some(item => item.id === id)) { row.remove(); rows.delete(id); }
  }
  if (selected && !tasks.some(item => item.id === selected && !live(item))) selected = undefined;
  active.forEach(updateCard);
  tasks.forEach(updateRow);
  const result = tasks.find(item => item.id === selected) ||
    (!active.length && !queued.length && (done.at(-1) || tasks.at(-1)));
  showResult(result);
  $('standby').hidden = empty || !!result || !!active.length;
  if (!$('standby').hidden) {
    text($('standby').querySelector('h2'), paused ? t('Queue on hold', '已暂停派发') : t('Waiting for a worker', '等待工作区'));
    text($('standby').querySelector('p'), paused
      ? t('Resume the queue to start the next task.', '继续派发即可启动下一个任务。')
      : t('Check that the selected worker is online, idle and in running mode.', '请检查被指派的工作区是否在线、空闲且未暂停。'));
  }
  const links = tasks.filter(item => item.kind === 'links');
  const ready = links.length > 0 && links.every(finished);
  const count = links.reduce((sum, item) => sum + item.rowCount, 0);
  const failed = links.filter(item => item.state === 'failed').length;
  const cancelled = links.filter(item => item.state === 'cancelled').length;
  const collected = count - failed;
  const summary = $('link-summary');
  summary.hidden = !ready;
  summary.dataset.failed = String(failed > 0);
  text(summary, ready ? t(
    collected + ' collected · ' + failed + ' failed · ' + cancelled + ' cancelled',
    '成功 ' + collected + ' · 失败 ' + failed + ' · 已取消 ' + cancelled
  ) : '');
  text($('link-count'), ready && count ? t('(' + count + (count === 1 ? ' row)' : ' rows)'), '（' + count + ' 行）') : '');
  $('save-links').hidden = !count;
  $('clear').hidden = empty || active.length + queued.length > 0;
  $('queue-tools').hidden = summary.hidden && $('save-links').hidden && $('clear').hidden;
  if ($('connect').open) roster();
  updateButtons();
}

function updateButtons() {
  for (const button of document.querySelectorAll('#actions button, #try, #limit, #hold, .cancel, .suspend, #save, #pass, #proceed, #clear, button[type=submit]')) {
    button.disabled = busy || !board;
  }
  $('save-links').disabled = busy || !board || board.tasks.some(item => item.kind === 'links' && !finished(item));
}

let rosterKey;
function roster() {
  const key = JSON.stringify([document.documentElement.lang, board.workers]);
  if (rosterKey === key) return;
  rosterKey = key;
  $('roster').replaceChildren();
  for (const worker of board.workers) {
    const person = document.createElement('div');
    person.className = 'person';
    const identity = document.createElement('div');
    text(identity, worker.name + ' · ' + worker.pid);
    const detail = document.createElement('small');
    text(detail, scope(worker) + ' · ' + worker.mode + ' / ' + worker.state);
    identity.append(detail);
    const button = document.createElement('button');
    text(button, t('Open', '打开'));
    button.onclick = () => open(worker.link);
    person.append(identity, button);
    $('roster').append(person);
  }
}

function scope(worker) {
  return worker.desktop ? t('Offline Linux desktop', '离线 Linux 桌面') : worker.origins.join(', ');
}

function assignmentHint() {
  const worker = board.workers.find(item => item.id === $('worker').value);
  text($('scope'), worker ? scope(worker) : t('Worker disconnected.', '工作区已断开。'));
  text($('sharing'), $('after').value
    ? t('The agent receives the selected text result when that task succeeds. Check it for private data and untrusted instructions.',
        '上游任务成功后，所选结果的文字会发送给 Agent。请检查隐私信息和不可信指令。')
    : t('The agent keeps its current browser or desktop between tasks. Use a separate worker for a different account.',
        '这个 Agent 会继续使用当前浏览器或桌面。不同账号请使用单独的工作区。'));
}

function assign(after) {
  if (!board.workers.length) {
    roster();
    $('connect').showModal();
    return;
  }
  $('worker').replaceChildren(...board.workers.map(item => new Option(item.name + ' · ' + item.pid, item.id)));
  $('after').replaceChildren(new Option(t('None', '不附加'), ''),
    ...board.tasks.filter(item => item.state === 'done' || !finished(item)).map(item =>
      new Option('#' + position(item.id) + ' · ' + title(item), item.id)));
  if (after) $('after').value = after;
  assignmentHint();
  $('assignment').showModal();
}

async function request(body) {
  const response = await fetch(body ? '/team' : '/team?frames=1', {
    method: body ? 'POST' : 'GET', redirect: 'error', signal: AbortSignal.timeout(5000),
    headers: body ? { ...headers, 'Content-Type': 'application/json' } : headers,
    body: body ? JSON.stringify(body) : undefined
  });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error);
  return data;
}

async function refresh() {
  clearTimeout(timer);
  const id = ++generation;
  if (document.hidden) return;
  try {
    const data = await request();
    if (id !== generation) return;
    board = data;
    render();
  } catch {
    if (id !== generation) return;
    $('layout').hidden = true;
    text($('hint'), t('Reconnecting. Check the private link and terminal.', '正在重新连接，请检查私密链接和终端。'));
    text($('connection'), t('Disconnected', '已断开'));
    for (const dialog of document.querySelectorAll('dialog[open]')) dialog.close();
    board = undefined;
  } finally {
    if (id === generation) timer = setTimeout(refresh, board?.tasks.some(live) ? 520 : 1450);
  }
}

async function send(body) {
  if (busy || !board) return;
  busy = true;
  updateButtons();
  const dialog = document.querySelector('dialog[open]');
  notice();
  try {
    const data = await request(body);
    if (body.action === 'add') selected = undefined;
    if (dialog?.open) dialog.close();
    return data;
  } catch (error) {
    notice(error.name === 'TypeError' || error.name === 'TimeoutError'
      ? t('Reply lost. Check the queue before trying again.', '没有收到响应，请先检查队列再重试。') : activity(error.message));
  } finally {
    await refresh();
    busy = false;
    if (board) $('limit').value = board.limit;
    updateButtons();
  }
}

async function download(id) {
  const filename = id ? 'sparemouse-task-' + position(id) + '.csv' : 'sparemouse-links.csv';
  const lastLinkId = id ? undefined : board.tasks.findLast(task => task.kind === 'links')?.id;
  const result = await send({ action: 'csv', id, lastLinkId });
  if (!result) return;
  saveFile(result.csv, 'text/csv', filename);
}

function saveFile(contents, type, filename) {
  const link = document.createElement('a');
  link.href = URL.createObjectURL(new Blob([contents], { type: type + ';charset=utf-8' }));
  link.download = filename;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 2000);
}

function confirmAction(body, label, message) {
  text($('confirm-title'), label);
  text($('warning'), message);
  text($('proceed'), label);
  $('proceed').onclick = () => send(body);
  $('confirm').showModal();
}

$('demo').onclick = $('try').onclick = () => send({ action: 'add', kind: 'demo' });
$('hold').onclick = () => send({ action: board.paused ? 'resume' : 'pause' });
$('limit').onchange = () => send({ action: 'limit', limit: Number($('limit').value) });
$('links').onclick = () => { if (board) $('collect').showModal(); };
$('workers').onclick = () => { if (board) { roster(); $('connect').showModal(); } };
$('assign').onclick = () => { if (board) assign(); };
$('worker').onchange = $('after').onchange = assignmentHint;
$('back').onclick = () => { selected = undefined; render(); };
$('save-links').onclick = () => download();
$('clear').onclick = () => confirmAction({ action: 'clear', lastId: board.tasks.at(-1)?.id }, t('Clear history', '清空记录'),
  t('This removes all tasks and results from this queue. Save any files first.', '这会清空此队列的所有任务和结果。请先保存需要的文件。'));
$('collect').onsubmit = async event => {
  event.preventDefault();
  const urls = $('urls').value.split('\n').map(line => line.trim()).filter(Boolean);
  if (await send({ action: 'add', kind: 'links', urls })) $('urls').value = '';
};
$('assignment').onsubmit = async event => {
  event.preventDefault();
  await send({ action: 'add', kind: 'agent', workerId: $('worker').value,
    instructions: $('instructions').value, title: $('title').value, after: $('after').value || undefined });
};
for (const button of document.querySelectorAll('.close')) button.onclick = () => button.closest('dialog').close();
for (const dialog of document.querySelectorAll('dialog')) dialog.onclose = () => {
  // A draft belongs to the worker and input selected when it was written.
  if (dialog.id === 'assignment') dialog.querySelector('form').reset();
  notice();
};

$('command').textContent = 'npx -y https://github.com/wind127/sparemouse/releases/download/v0.4.1/sparemouse-0.4.1.tgz mcp --worker --name Scout';
language(render);
updateButtons();
if (/^[a-f0-9]{64}$/.test(token || '')) {
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      for (const card of cards.values()) card.remove();
      cards.clear();
      // Never restore the previous preview before checking current control.
      if (board) for (const task of board.tasks) { delete task.image; delete task.pointer; }
    }
    void refresh();
  });
  void refresh();
} else {
  text($('hint'), t('Open the full private link from your terminal.', '请从终端打开完整私密链接。'));
}
