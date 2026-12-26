import { randomUUID } from 'node:crypto';
import { EventEmitter, once } from 'node:events';
import { setTimeout as delay } from 'node:timers/promises';
import { windowsMode, windowsStopped } from './windows.js';

function requireState(condition, message) {
  if (!condition) throw new Error(message);
}

function message(error) {
  // Errors may be sent to an agent. Never send the Playwright call log (it can include typed text).
  return String(error?.message || 'Browser operation failed.').split(/\r?\n/)[0].slice(0, 280);
}

/** One workspace, one writer. No waiting queue of agent actions to replay after a handoff. */
export class Session extends EventEmitter {
  #browser;
  #active;
  #controller;
  #revision = 0;
  #observed = false;
  #owner = '';
  #closed = false;
  #pace;
  #target;
  #snapshot;

  constructor({ browser, kind, origins, pace = 1, desktop = false, windows = false }) {
    super();
    this.#browser = browser;
    this.desktop = desktop;
    this.windows = windows;
    this.#pace = pace;
    this.id = randomUUID();
    this.kind = kind;
    this.origins = [...origins];
    this.mode = windows ? 'paused' : kind === 'mcp' ? 'running' : 'ready';
    this.epoch = 0;
    this.note = '';
    this.reason = windows ? 'Select a background window in the private viewer.' : '';
    this.label = kind === 'mcp' ? 'Waiting for the first tool call' : '';
    this.rows = [];
    this.error = '';
  }

  status() {
    const { mode, origins, note, reason } = this;
    return { mode, origins, note, reason, ...(this.windows ? { windowsMode } : {}) };
  }

  view(client) {
    const { id, kind, epoch, label, error } = this;
    return {
      ...this.status(), id, kind, epoch, label, error,
      rowCount: this.rows.length, writer: this.mode === 'human' && client === this.#owner,
      ...(this.windows ? { windows: { target: this.#target, snapshot: this.#snapshot } } : {})
    };
  }

  #change(mode) {
    if (this.windows && mode !== 'running') {
      this.#snapshot = undefined;
      this.#browser.suspend();
    }
    this.mode = mode;
    this.epoch++;
    this.#invalidate();
    this.emit('change');
  }

  #invalidate() {
    this.#revision++;
    this.#observed = false;
  }

  // A new document can replace the old one without changing its URL.
  navigated() {
    this.#invalidate();
    if (this.mode === 'human') this.epoch++;
  }

  #running() {
    requireState(!this.#closed && this.mode === 'running', 'Workspace unavailable (' + this.mode + '). Wait for the operator, then inspect again.');
  }

  #current(revision) {
    this.#running();
    requireState(this.#observed && revision === this.#revision, 'Stale revision. Inspect the page again.');
  }

  #idle() {
    requireState(!this.#active, 'Another action is in progress. Wait and inspect again.');
  }

  // Check and commit completion in the same synchronous turn.
  assertCurrent(revision) {
    this.#current(revision);
    this.#idle();
  }

  // A withdrawn worker cannot keep writing. Already dispatched input may still
  // take effect. Keep the slot reserved until the browser actually settles.
  withdrawTask() {
    if (this.mode !== 'running') return; // Do not interrupt the operator or change their epoch.
    this.#invalidate();
    const pending = this.#active;
    this.#controller?.abort(new Error('Task withdrawn. An action may have completed.'));
    return pending?.catch(() => {});
  }

  // Reserve the slot synchronously before exposing any promise to the caller.
  async #exclusive(work, interruptible = false, request) {
    this.#idle();
    const controller = new AbortController();
    if (interruptible) this.#controller = controller;
    // Cancel this operation only. Keep the slot until the browser finishes draining it.
    const signal = request ? AbortSignal.any([controller.signal, request]) : controller.signal;
    this.#active = Promise.resolve().then(() => {
      signal.throwIfAborted();
      return work(signal);
    });
    try {
      const value = await this.#active;
      signal.throwIfAborted();
      return value;
    } finally {
      this.#active = undefined;
      this.#controller = undefined;
    }
  }

  async #agentCall(work, request) {
    const epoch = this.epoch;
    try {
      const value = await this.#exclusive(work, true, request);
      request?.throwIfAborted();
      requireState(epoch === this.epoch, 'Control changed during the action. Inspect again before continuing.');
      return value;
    } catch (error) {
      if (this.windows && this.mode === 'error') throw new Error(windowsStopped);
      if (epoch !== this.epoch) throw new Error('Control changed. An action may have completed. Inspect before continuing.');
      if (this.windows) await this.#pauseWindow(request?.aborted
        ? 'Operation interrupted. Check the app before resuming.' : message(error));
      if (request?.aborted) {
        this.label = 'Request cancelled. Inspect before continuing.';
        this.emit('change');
        throw new Error(this.label);
      }
      throw new Error(message(error));
    }
  }

  async inspect(request) {
    this.#running();
    this.#idle();
    this.#invalidate();
    const revision = this.#revision;
    let snapshot = await this.#agentCall(signal => this.#browser.observe(signal), request);
    requireState(revision === this.#revision, 'Document changed. Inspect again.');
    this.#observed = true;
    if (this.windows) {
      if (!this.#target.screen) snapshot = { ...snapshot, image: undefined };
      this.label = 'Waiting for the next step';
      this.#snapshot = snapshot;
      this.emit('change');
    }
    return { ...snapshot, revision: this.#revision, note: this.note };
  }

  async picture(revision, request) {
    this.#current(revision);
    if (this.windows) {
      request?.throwIfAborted();
      requireState(this.#target.screen && this.#snapshot?.image, 'No approved window image. Use the controls from inspect.');
      return this.#snapshot.image;
    }
    const image = await this.#agentCall(signal => this.#browser.screenshot(signal), request);
    this.#current(revision);
    return image;
  }

  async perform(revision, action, request) {
    this.#current(revision);
    this.#idle();
    if (this.windows) {
      requireState(this.#target.write && ['click', 'fill', 'type'].includes(action?.type), 'Action not authorized.');
      this.#snapshot = undefined;
    }
    this.#invalidate();
    const labels = { goto: 'Opening a page', click: 'Clicking an element', fill: 'Filling a field',
      type: 'Typing', move: 'Moving the pointer', point: 'Clicking a point', press: 'Pressing a key', scroll: 'Scrolling' };
    requireState(Object.hasOwn(labels, action?.type), 'Unsupported action.');
    this.label = labels[action.type];
    this.emit('change');
    const result = await this.#agentCall(signal => this.#browser.act(action, signal), request);
    // The Windows adapter only returns these effects with background evidence.
    if (this.windows && !['confirmed', 'unverifiable', 'partial', 'suspected_noop'].includes(result?.effect) &&
        !(result?.effect === 'refused' && result.stale === true)) {
      await this.#pauseWindow(result?.effect === 'refused' ? 'Background action refused. Check the app before resuming.'
        : 'Background delivery could not be verified. Check the app. Do not repeat the action automatically.');
      return result;
    }
    this.label = 'Waiting for the next step';
    this.emit('change');
    return result;
  }

  // Operator-only. A grant cannot be switched to a new window in the same MCP session.
  async windowCommand({ command, epoch, key, write, screen }) {
    requireState(this.windows && !this.#closed && this.epoch === epoch, 'Window controls have changed.');
    if (command === 'revoke') return this.close();
    requireState(!this.#target && this.mode === 'paused', 'Start a new session to select another window.');
    if (command === 'windows') {
      const choices = await this.#exclusive(() => this.#browser.list());
      requireState(!this.#closed && this.epoch === epoch, 'Window controls have changed.');
      return { choices };
    }
    requireState(command === 'authorize' && typeof key === 'string' &&
      typeof write === 'boolean' && typeof screen === 'boolean', 'Select a window and its permissions.');
    const grant = await this.#exclusive(() => this.#browser.attach({ key, write, screen }));
    requireState(!this.#closed && this.epoch === epoch, 'Window controls have changed.');
    this.#target = grant;
    this.reason = '';
    this.#change('running');
  }

  async #pauseWindow(reason) {
    if (!this.windows || this.#closed || this.mode !== 'running') return;
    this.reason = reason;
    await this.control({ target: 'paused', epoch: this.epoch });
  }

  async requestHelp(revision, reason, request) {
    request?.throwIfAborted();
    this.#current(revision);
    this.#idle();
    requireState(typeof reason === 'string' && reason.trim() && reason.length <= 500, 'Provide a short reason.');
    this.reason = reason.trim();
    this.label = 'Your agent needs help';
    this.#change('paused');
  }

  /** Operator only. Invalidate permissions before waiting for already-dispatched input. */
  async control({ target, epoch, note = '' }, client) {
    requireState(!this.#closed && this.epoch === epoch, 'The controls changed. Try again.');
    requireState(!this.windows || this.#target, 'Select a window in the private viewer first.');
    const transitions = { running: ['paused', 'human'], paused: ['running', 'human'], human: ['paused', 'running'] };
    requireState(transitions[this.mode]?.includes(target), 'That action is unavailable right now.');
    requireState(typeof note === 'string' && note.length <= 500, 'Keep the handoff note under 500 characters.');
    if (this.mode === 'human' && target === 'running') {
      requireState(this.#owner === client, 'Another viewer has control. Pause before switching viewers.');
    }
    const previous = this.mode;
    this.#change('switching');
    const fence = this.epoch;
    this.#controller?.abort();
    await this.#active?.catch(() => {});
    if (this.#closed || this.epoch !== fence) return;
    if (this.windows && target === 'running') {
      try { await this.#exclusive(() => this.#browser.resume()); }
      catch (error) {
        if (!this.#closed && this.epoch === fence) this.#change(previous);
        throw error;
      }
      if (this.#closed || this.epoch !== fence) return;
    }
    this.#owner = target === 'human' ? client : '';
    if (target === 'running') {
      this.note = note.trim();
      this.reason = '';
      if (this.kind === 'mcp') this.label = 'Waiting for the next step';
    }
    this.#change(target);
  }

  async input({ epoch, action }, client) {
    requireState(!this.windows, 'Use the Windows application directly during manual control.');
    requireState(!this.#closed && this.mode === 'human' && epoch === this.epoch && this.#owner === client,
      'Take control before sending input.');
    return this.#exclusive(signal => this.#browser.input(action, signal));
  }

  async savedFile(kind, epoch, client) {
    const allowed = () => this.desktop && !this.#closed && this.mode === 'human' &&
      epoch === this.epoch && this.#owner === client;
    requireState(allowed(), 'Take control of the Linux desktop to export saved files.');
    requireState(kind === 'notes' || kind === 'sheet', 'Unknown export.');
    const file = await this.#exclusive(() => kind === 'notes' ? this.#browser.notes() : this.#browser.sheet());
    requireState(allowed(), 'Control changed before export finished.');
    return file;
  }

  // First-party recipes only. Finish the current atomic step, then stop at the gate.
  // No blind retries of a click or partial text entry after an interruption.
  async #ready() {
    while (!this.#closed && ['switching', 'paused', 'human'].includes(this.mode)) {
      await once(this, 'change');
    }
    this.#running();
  }

  async #recipeCall(work) {
    for (;;) {
      await this.#ready();
      if (this.mode === 'running') return this.#exclusive(work);
    }
  }

  async run(recipe) {
    requireState(!this.#closed && this.mode === 'ready', 'A task is already active.');
    this.#change('running');
    try {
      await recipe({
        act: action => this.#recipeCall(signal => this.#browser.act(action, signal)),
        observe: () => this.#recipeCall(signal => this.#browser.observe(signal)),
        wait: async ms => { await delay(ms * this.#pace); await this.#ready(); },
        progress: label => { this.label = label; this.emit('change'); },
        record: row => { this.rows.push({ ...row }); this.emit('change'); }
      });
      await this.#ready();
      if (!this.#closed) this.#change('done');
    } catch (error) {
      if (!this.#closed) this.fail(error);
    }
  }

  fail(error) {
    if (this.#closed || this.mode === 'error') return;
    this.error = this.windows ? windowsStopped : message(error);
    if (this.windows) this.reason = this.error;
    this.#controller?.abort();
    this.#change('error');
  }

  async close() {
    if (this.#closed) return;
    this.#closed = true;
    if (this.windows) {
      this.#target = undefined;
      this.reason = this.note = '';
    }
    this.#controller?.abort();
    this.#change('closed');
    await this.#browser.close();
  }
}
