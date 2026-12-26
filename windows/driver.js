import { randomInt, randomUUID } from 'node:crypto';

// This code runs in the private driver process. No raw Cua tool names, arguments,
// window handles, element tokens, diagnostics or suggested retries cross MCP.
export class DriverError extends Error {}
const check = (ok, reason = 'Window is unavailable. Check the target before resuming.') => {
  if (!ok) throw new DriverError(reason);
};
const string = (value, limit = 512) => typeof value === 'string' ? value.slice(0, limit) : '';
const effects = new Set(['confirmed', 'unverifiable', 'partial', 'suspected_noop']);
const routes = new Set(['accessibility', 'synthetic_events', 'system_api']);
const expired = new Set(['stale_element_token', 'invalid_element_token', 'target_changed']);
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
    if (!row) return true;
  }
  return false;
}

function allowed(row, rows) {
  if (row.enabled === false || typeof row.element_token !== 'string' ||
      !row.element_token || /^\d+$/.test(row.element_token) || !Array.isArray(row.actions)) return [];
  let parent = row;
  for (let depth = 0; parent; depth++) {
    if (depth > 64 || parent.role === 'TitleBar') return [];
    if (parent.parent_index == null) break;
    parent = rows.get(parent.parent_index);
    if (!parent) return [];
  }
  const management = chrome.test(row.label) || chrome.test(row.automation_id);
  const actions = [];
  if (!management && row.actions.some(a => ['invoke', 'toggle', 'select', 'click'].includes(a))) actions.push('click');
  if (row.actions.includes('set_value')) actions.push('fill');
  if (row.actions.includes('type_text') || (actions.includes('fill') && ['Edit', 'Document'].includes(row.role))) {
    actions.push('type');
  }
  return actions;
}

function control(row, rows) {
  const role = string(row.role, 64);
  if (protectedField(row, rows)) return { role, protected: true };
  return { role, label: string(row.label), automationId: string(row.automation_id, 128),
    ...(typeof row.selected === 'boolean' ? { selected: row.selected } : {}),
    ...(typeof row.value === 'string' ? { value: string(row.value, 4096) } : {}),
    ...(row.enabled === false ? { disabled: true } : {}) };
}

function imageOf(result, data) {
  // BitBlt may contain covering windows. Cua marks such images as composited.
  if (data.screenshot_composited || data.screenshot_frame_valid !== true || data.screenshot_error ||
      result.images?.length !== 1) return;
  const { mimeType, dataBase64 } = result.images[0];
  if (['image/png', 'image/jpeg'].includes(mimeType) && typeof dataBase64 === 'string' &&
      dataBase64.length > 0 && dataBase64.length <= 8_000_000) return { mimeType, data: dataBase64 };
}

// Cua 0.86 returns ActionResult.error.code or a snapshot-store ToolResult
// with status/refusal. A diagnostic string or an error code on its own is
// never evidence that a particular action did not execute.
function outcome(report, isError) {
  const background = report.delivery?.mode === 'background' && routes.has(report.route);
  if (report.effect === 'refused' || (isError && report.status === 'refused' && report.effect == null)) {
    if ((report.delivery != null && !background) || report.delivery?.delivered_count > 0) return { effect: 'unknown' };
    const code = report.error?.code ?? report.refusal?.code;
    if (expired.has(code)) return { effect: 'refused', stale: true };
    return { effect: 'refused' };
  }
  return { effect: background && !isError && effects.has(report.effect) ? report.effect : 'unknown' };
}

export class WindowsDriver {
  #api;
  #guard;
  #onSdkCall;
  #lost = false;
  #choices = new Map();
  #refs = new Map();
  #target;
  #unlock;
  #suspended = true;
  // Identical revision numbers can occur on different MCP connections.
  // Stay within the existing w + 15 digits schema without sharing a counter.
  #serial = randomInt(2 ** 47);

  constructor(api, guard, { onSdkCall } = {}) {
    this.#onSdkCall = onSdkCall;
    this.#api = api;
    this.#guard = guard;
  }

  async #call(name, args) {
    this.#onSdkCall?.(name);
    try {
      const result = await this.#api.callTool(name, JSON.stringify(args));
      return { result, data: JSON.parse(result.structuredJson || '{}') };
    } catch {
      throw new DriverError('Windows could not verify the operation. Check the application before continuing.');
    }
  }

  async list() {
    check(!this.#target, 'This workspace is already bound.');
    this.#choices.clear();
    const track = this.#guard.track?.();
    let candidates = [];
    try {
      const { windows } = await this.#api.listWindows({ onScreenOnly: true });
      candidates = windows.filter(visibleWindow);
    } finally { track?.(candidates); }
    const choices = [];
    for (const w of candidates) {
      const identity = this.#guard.identity(w);
      if (!identity) continue;
      const key = randomUUID();
      this.#choices.set(key, { ...w, identity, expires: Date.now() + 60_000 });
      // The viewer can request input. Support for each control comes from Cua.
      choices.push({ key, title: string(w.title), app: string(w.appName, 128), pid: w.pid, canWrite: true });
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
    check(w && visibleWindow(w) && selected.appName === w.appName && this.#guard.identity(w) === selected.identity,
      'Window changed. Refresh and select again.');
    this.#unlock = this.#guard.lock(w);
    check(this.#unlock, 'Another SpareMouse agent is already using that window.');
    this.#target = { ...selected, write, screen };
    this.#suspended = false;
    return { title: string(w.title), app: string(w.appName, 128), write, screen };
  }

  #lostWindow() {
    this.#lost = true;
    this.suspend();
    throw new DriverError('Authorized window instance changed. Reconnect and select the window again.');
  }

  #ready() {
    const target = this.#target;
    check(target && !this.#suspended);
    if (this.#lost || this.#guard.identity(target) !== target.identity) this.#lostWindow();
    // Keep the HWND as bigint until the checked, exact conversion at the JSON boundary.
    return { pid: target.pid, window_id: Number(target.windowId) };
  }

  suspend() {
    this.#suspended = true;
    this.#refs.clear();
  }

  resume() {
    this.#suspended = false;
    try { this.#ready(); }
    catch (error) { this.suspend(); throw error; }
  }

  async observe() {
    this.#refs.clear();
    const target = this.#ready();
    const { result, data } = await this.#call('get_window_state', {
      ...target, include_accessibility_tree: true, include_screenshot: this.#target.screen, tree_format: 'elements',
      max_elements: 400, max_image_dimension: 1024, timeout_ms: 2000,
    });
    this.#ready();
    if ((data.pid != null && data.pid !== target.pid) ||
        (data.window_id != null && data.window_id !== target.window_id)) this.#lostWindow();
    check(!result.isError && data.pid === target.pid && data.window_id === target.window_id &&
      !data.owned_windows?.length && Array.isArray(data.elements) && data.snapshot_id, 'Window changed, has a dialog or cannot be read.');
    const rows = new Map(data.elements.map(row => [row.element_index, row]));
    const controls = [];
    for (const row of rows.values()) {
      const next = control(row, rows);
      const actions = this.#target.write && !next.protected ? allowed(row, rows) : [];
      if (actions.length) {
        next.ref = 'w' + ++this.#serial;
        next.actions = actions;
        this.#refs.set(next.ref, { token: row.element_token, actions });
      }
      controls.push(next);
    }
    const observations = data.observations || [];
    for (const row of observations.slice(0, 400)) controls.push(control(row, rows));
    const truncated = !!(data.elements_complete === false || data.truncated || data.observations_truncated || observations.length > 400);
    const withhold = !this.#target.screen || truncated || data.degraded || controls.some(c => c.protected);
    return { controls, image: withhold ? undefined : imageOf(result, data), title: string(data.window_title), truncated };
  }

  async act({ ref, type, text }) {
    const entry = this.#refs.get(ref);
    this.#refs.clear();
    if (!entry && this.#target?.write && !this.#suspended) return { effect: 'refused', stale: true };
    check(this.#target?.write && entry?.actions.includes(type), 'Inspect again and use an approved control.');
    if (type !== 'click') {
      check(typeof text === 'string' && text.length <= 16384 && !text.includes('\0'), 'Invalid text.');
    }
    // Consume exactly the SDK token supplied by the last observation.
    const args = { ...this.#ready(), element_token: entry.token, delivery_mode: 'background' };
    if (type === 'fill') args.value = text;
    if (type === 'type') args.text = text;
    const name = { click: 'click', fill: 'set_value', type: 'type_text' }[type];
    const { data, result } = await this.#call(name, args);
    this.#ready();
    return outcome(data, result.isError);
  }

  close() {
    this.suspend();
    this.#choices.clear();
    this.#unlock?.();
    this.#unlock = undefined;
    this.#guard.close?.();
  }
}
