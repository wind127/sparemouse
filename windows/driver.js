import { randomUUID } from 'node:crypto';

// This code runs in the private driver process. No raw Cua tool names, arguments,
// window handles, element tokens, diagnostics or suggested retries cross MCP.
export class DriverError extends Error {}
const check = (ok, reason = 'Window is unavailable. Check the target before resuming.') => {
  if (!ok) throw new DriverError(reason);
};
const string = (value, limit = 512) => typeof value === 'string' ? value.slice(0, limit) : '';
const effects = new Set(['confirmed', 'refused', 'unverifiable', 'partial', 'suspected_noop']);
const routes = new Set(['accessibility', 'synthetic_events', 'system_api']);
const chrome = /^(?:Close|Minimize|Maximize|Restore|System menu|关闭|最小化|最大化|还原|系统菜单)$/i;

function visibleWindow(w) {
  return Number.isInteger(w.pid) && w.pid > 0 && typeof w.windowId === 'bigint' &&
    w.windowId > 0n && w.windowId <= BigInt(Number.MAX_SAFE_INTEGER) &&
    w.isOnScreen && !w.minimized && !w.kind && w.title && w.appName;
}

function protectedField(row, rows) {
  for (let depth = 0; row; depth++) {
    if (depth > 64 || row.is_password || (row.role === 'Edit' && row.is_password !== false)) return true;
    if (row.parent_index == null) break;
    row = rows.get(row.parent_index);
  }
  return false;
}

function allowed(row, rows) {
  if (!row.enabled || protectedField(row, rows) || row.in_web_content || !row.element_token ||
      !Array.isArray(row.actions)) return [];
  let parent = row;
  for (let depth = 0; parent; depth++) {
    if (depth > 64 || parent.role === 'TitleBar') return [];
    if (parent.parent_index == null) break;
    parent = rows.get(parent.parent_index);
    if (!parent) return [];
  }
  if (row.role === 'Button' && row.actions.includes('invoke') &&
      !chrome.test(row.label) && !chrome.test(row.automation_id)) return ['click'];
  const field = (row.role === 'Edit' && row.is_password === false) || row.role === 'Document';
  if (field && row.actions.includes('set_value')) return ['fill', 'type'];
  return [];
}

function control(row, rows) {
  const role = string(row.role, 64);
  if (protectedField(row, rows)) return { role, protected: true };
  return { role, label: string(row.label), automationId: string(row.automation_id, 128),
    ...(typeof row.value === 'string' ? { value: string(row.value, 4096) } : {}),
    ...(row.enabled === false ? { disabled: true } : {}) };
}

// Exclude the snapshot token itself. A fresh read always issues a new one.
function fingerprint(row) {
  return JSON.stringify([row.element_index, row.parent_index, row.role, row.automation_id,
    row.label, row.value, row.selected, row.checked, row.frame]);
}

function imageOf(result, data) {
  // BitBlt may contain covering windows. Cua marks such images as composited.
  if (data.screenshot_composited || data.screenshot_frame_valid !== true || data.screenshot_error ||
      result.images?.length !== 1) return;
  const { mimeType, dataBase64 } = result.images[0];
  if (['image/png', 'image/jpeg'].includes(mimeType) && typeof dataBase64 === 'string' &&
      dataBase64.length > 0 && dataBase64.length <= 8_000_000) return { mimeType, data: dataBase64 };
}

export class WindowsDriver {
  #api;
  #guard;
  #choices = new Map();
  #refs = new Map();
  #target;
  #unlock;
  #suspended = true;
  #dispatching = false;
  #serial = 0;

  constructor(api, guard) {
    this.#api = api;
    this.#guard = guard;
  }

  async list() {
    check(!this.#target, 'This workspace is already bound.');
    this.#choices.clear();
    const { windows } = await this.#api.listWindows({ onScreenOnly: true });
    const choices = [];
    for (const w of windows.filter(visibleWindow)) {
      const identity = this.#guard.identity(w);
      if (!identity || !this.#guard.safe(w)) continue;
      const key = randomUUID();
      const canWrite = this.#guard.canWrite(w);
      this.#choices.set(key, { ...w, identity, canWrite, expires: Date.now() + 60_000 });
      choices.push({ key, title: string(w.title), app: string(w.appName, 128), pid: w.pid, canWrite });
    }
    return choices;
  }

  async attach({ key, write, screen }) {
    const selected = this.#choices.get(key);
    this.#choices.clear();
    check(!this.#target && selected && selected.expires > Date.now() &&
      typeof write === 'boolean' && typeof screen === 'boolean', 'Refresh and select one window.');
    const { windows } = await this.#api.listWindows({ pid: selected.pid, onScreenOnly: true });
    const w = windows.find(w => w.pid === selected.pid && w.windowId === selected.windowId);
    check(w && visibleWindow(w) && selected.title === w.title && selected.appName === w.appName &&
      this.#guard.identity(w) === selected.identity && this.#guard.safe(w), 'Window changed. Refresh and select again.');
    check(!write || (selected.canWrite && this.#guard.canWrite(w)), 'Only read access is available for this window.');
    this.#unlock = this.#guard.lock(w);
    check(this.#unlock, 'Another SpareMouse agent is already using that window.');
    this.#target = { ...selected, write, screen };
    this.#suspended = false;
    return { title: string(w.title), app: string(w.appName, 128), write, screen };
  }

  safe() {
    return !this.#target || this.#suspended || this.#guard.safe(this.#target, this.#dispatching);
  }

  #ready() {
    const target = this.#target;
    check(target && !this.#suspended && this.#guard.safe(target) && (!target.write || this.#guard.canWrite(target)) &&
      this.#guard.identity(target) === target.identity);
    // Keep the HWND as bigint until the checked, exact conversion at the JSON boundary.
    return { pid: target.pid, window_id: Number(target.windowId) };
  }

  suspend() {
    this.#suspended = true;
    this.#refs.clear();
  }

  resume() {
    this.#guard.rearm();
    this.#suspended = false;
    try { this.#ready(); }
    catch (error) { this.suspend(); throw error; }
  }

  async #snapshot(screen) {
    const target = this.#ready();
    const result = await this.#api.callTool('get_window_state', JSON.stringify({
      ...target, include_accessibility_tree: true, include_screenshot: screen, tree_format: 'elements',
      max_elements: 400, max_image_dimension: 1024, timeout_ms: 2000,
    }));
    this.#ready();
    const data = JSON.parse(result.structuredJson || '{}');
    check(!result.isError && data.pid === target.pid && data.window_id === target.window_id &&
      !data.owned_windows?.length && data.window_enabled !== false &&
      Array.isArray(data.elements) && data.snapshot_id, 'Window changed, has a dialog or cannot be read.');
    const rows = new Map(data.elements.map(row => [row.element_index, row]));
    return { data, rows, image: screen ? imageOf(result, data) : undefined };
  }

  async observe() {
    this.#refs.clear();
    const { data, rows, image } = await this.#snapshot(this.#target?.screen);
    const controls = [];
    for (const row of rows.values()) {
      const next = control(row, rows);
      const actions = this.#target.write ? allowed(row, rows) : [];
      if (actions.length && row.element_token === data.snapshot_id + ':' + row.element_index) {
        next.ref = 'w' + ++this.#serial;
        next.actions = actions;
        this.#refs.set(next.ref, { index: row.element_index, id: fingerprint(row), title: data.window_title, actions });
      }
      controls.push(next);
    }
    const observations = data.observations || [];
    for (const row of observations.slice(0, 400)) controls.push(control(row, rows));
    return { controls, image, title: string(data.window_title),
      truncated: !!(data.elements_complete === false || data.truncated || data.observations_truncated || observations.length > 400) };
  }

  async act({ ref, type, text }) {
    const entry = this.#refs.get(ref);
    this.#refs.clear();
    check(this.#target?.write && entry?.actions.includes(type), 'Inspect again and use an approved control.');
    if (type !== 'click') {
      check(typeof text === 'string' && text.length <= 16384 && !text.includes('\0'), 'Invalid text.');
    }
    // Verify again immediately before dispatch, including after any asynchronous read.
    const { rows, data } = await this.#snapshot(false);
    const row = rows.get(entry.index);
    check(data.window_title === entry.title && row && fingerprint(row) === entry.id && allowed(row, rows).includes(type) &&
      row.element_token === data.snapshot_id + ':' + row.element_index, 'Control changed. Inspect again.');
    const args = { ...this.#ready(), element_token: row.element_token, delivery_mode: 'background' };
    if (type === 'fill') args.value = text;
    if (type === 'type') args.text = text;
    const name = { click: 'click', fill: 'set_value', type: 'type_text' }[type];
    // During a UIA call Cua can disable a XAML window to prevent activation.
    // No other request can run here. Both #ready checks require enabled=true.
    let result;
    this.#dispatching = true;
    try { result = await this.#api.callTool(name, JSON.stringify(args)); }
    finally { this.#dispatching = false; }
    this.#ready();
    const report = JSON.parse(result.structuredJson || '{}');
    // A refusal may have no delivery. Never call a write successful based on
    // the request alone or infer background delivery from a missing mode.
    if (report.effect === 'refused' && report.delivery == null) return { effect: 'refused' };
    const background = report.delivery?.mode === 'background' && routes.has(report.route);
    const effect = background && effects.has(report.effect) && (!result.isError || report.effect === 'refused')
      ? report.effect : 'unknown';
    return { effect };
  }

  close() {
    this.suspend();
    this.#choices.clear();
    this.#unlock?.();
    this.#unlock = undefined;
  }
}
