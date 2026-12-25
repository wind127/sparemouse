import { headers, token } from './private.js';
import { language, activity, t } from './language.js';

const $ = id => document.getElementById(id);
let state, choices = [], busy = false, connected = false;
const modes = { running: 'Running', paused: 'Paused', human: 'Your turn',
  switching: 'Switching control', closed: 'Closed', error: 'Stopped' };

function notice(text = '') {
  $('notice').textContent = text;
  $('notice').hidden = !text;
}

function resetChoices() {
  choices = [];
  $('window').length = 1;
  $('window').selectedIndex = 0;
  $('write').checked = $('screen').checked = false;
}

function preview(snapshot, screen) {
  const list = $('controls');
  list.replaceChildren();
  for (const row of snapshot?.controls || []) {
    const item = document.createElement('li');
    const label = document.createElement('span');
    label.textContent = row.role;
    const detail = row.protected ? t('Protected field', '受保护的字段')
      : [row.label || row.automationId, row.value].filter(Boolean).join(' · ');
    item.append(label, detail);
    list.append(item);
  }
  $('control-status').textContent = !snapshot ? t('Waiting for the agent to inspect…', '等待 Agent 读取窗口…')
    : snapshot.truncated ? t('Partial list', '只显示部分控件')
    : list.children.length ? '' : t('No readable controls', '未找到可读取的控件');
  const image = screen && snapshot?.image;
  $('preview').hidden = !image;
  if (image) $('preview').src = 'data:' + image.mimeType + ';base64,' + image.data;
  else $('preview').removeAttribute('src');
  $('capture').textContent = !screen ? t('Image sharing is off.', '未开启截图共享。')
    : snapshot && !image ? t('Capture unavailable. Check the controls.', '本次截图不可用，请查看控件。')
    : t('Updates when the agent inspects or acts.', 'Agent 读取或操作时更新。');
}

function render(next) {
  if (!next) return;
  if (next.epoch !== state?.epoch) {
    $('note').value = '';
    resetChoices();
  }
  state = next;
  const { mode, writer, reason, name, windows: { target, snapshot } } = state;
  const active = connected && !busy && mode !== 'switching';
  const done = mode === 'closed' || mode === 'error';
  const running = mode === 'running';
  const manual = mode === 'human';
  $('heading').textContent = name || t('Windows workspace', 'Windows 本机窗口');
  $('mode').textContent = activity(!connected ? 'Disconnected' : manual && !writer ? 'In use' : modes[mode]);
  $('badge').dataset.mode = connected ? mode : 'error';
  $('ended').hidden = !done;
  $('setup').hidden = !!target || done;
  $('workspace').hidden = !target || done;
  $('refresh').disabled = !active;
  $('window').disabled = !active || !choices.length;
  $('authorize').disabled = !active || !$('window').value;
  const choice = choices[$('window').value];
  $('write').disabled = !active || !choice?.canWrite;
  $('screen').disabled = !active || !choice;
  $('write-note').textContent = choice && !choice.canWrite
    ? t('Read only. This window type may take focus on input.', '只读。此类窗口在输入时可能抢占焦点。')
    : t('Filling a field can replace a whole document.', '填写操作可能替换整个文档。');
  $('title').textContent = target ? target.app + ' · ' + (snapshot?.title || target.title) : '';
  $('scope').textContent = (target?.write ? t('Clicks and text', '点击与文字输入') : t('Read only', '只读')) +
    (target?.screen ? t(' · Images shared', ' · 共享截图') : t(' · No images', ' · 不共享截图'));
  $('take').hidden = manual || mode === 'switching';
  $('pause').hidden = !running && !(manual && !writer);
  $('resume').hidden = mode !== 'paused' && !writer;
  $('resume').textContent = writer ? t('Hand back', '交还') : t('Resume', '继续');
  $('handback-note').hidden = !writer;
  $('observations').hidden = !connected || !running;
  for (const btn of document.querySelectorAll('.actions button')) btn.disabled = !active;
  $('detail').textContent = mode === 'switching' ? t('Waiting for the current operation to settle…', '正在等待当前操作结束…')
    : manual ? writer ? t('Edit in the app, then switch away from it before handing back.', '请直接在应用中操作，完成后切回其他窗口再交还。')
      : t('Another viewer has control.', '另一位操作员已接管。')
    : reason ? activity(reason) : activity(state.label);
  preview(connected && running ? snapshot : null, target?.screen);
}

async function submit(command, options = {}) {
  if (busy || !connected) return;
  busy = true;
  notice();
  render(state);
  const { id, epoch } = state;
  try {
    const response = await fetch('/command', {
      method: 'POST', headers: { ...headers, 'Content-Type': 'application/json' },
      body: JSON.stringify({ id, epoch, command, ...options }),
    });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error);
    if (command === 'windows' && state.epoch === epoch && connected) {
      resetChoices();
      choices = result.choices;
      choices.forEach(({ app, title, pid }, index) => {
        $('window').add(new Option(app + ' · ' + title + ' (' + pid + ')', String(index)));
      });
      if (!choices.length) notice(t('No eligible windows. Check that your app is open in the background.',
        '未找到可用窗口，请确认应用在后台打开且没有最小化。'));
    }
  } catch (error) {
    if (command === 'authorize') resetChoices();
    notice(activity(error.message));
  } finally {
    busy = false;
    render(state);
  }
}

$('refresh').onclick = () => submit('windows');
$('window').onchange = () => {
  $('screen').checked = $('write').checked = false;
  render(state);
};
$('authorize').onclick = () => {
  const choice = choices[$('window').value];
  if (choice) void submit('authorize', { key: choice.key, write: $('write').checked, screen: $('screen').checked });
};
$('pause').onclick = () => submit('control', { target: 'paused' });
$('take').onclick = () => submit('control', { target: 'human' });
$('resume').onclick = () => submit('control', { target: 'running', note: $('note').value });
$('revoke').onclick = () => submit('revoke');

async function listen() {
  if (!/^[0-9a-f]{64}$/.test(token || '')) {
    return notice(t('Use the full private link from your terminal.', '请使用终端中的完整私密链接。'));
  }
  for (;;) {
    try {
      const response = await fetch('/stream', { headers });
      if (response.status === 401) return notice(t('Invalid viewer link.', '查看链接无效。'));
      if (!response.ok) throw new Error();
      const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
      let text = '';
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        text += value;
        let index;
        while ((index = text.indexOf('\n')) >= 0) {
          const item = JSON.parse(text.slice(0, index));
          text = text.slice(index + 1);
          if (item.state) {
            connected = true;
            render(item.state);
          }
        }
      }
    } catch { /* A suspended tab can lose its stream. Never retry a command. */ }
    connected = false;
    resetChoices();
    render(state);
    await new Promise(resolve => setTimeout(resolve, 1500));
  }
}

language(() => render(state));
void listen();
