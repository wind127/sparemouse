import { z } from 'zod';

const taskId = z.uuid();
const privateLink = /http:\/\/127\.0\.0\.1:[1-9]\d{0,4}\/#[0-9a-f]{64}/i;
const content = max => z.string().max(max).refine(value => !privateLink.test(value), 'Keep private viewer links out of tasks.');
const nonblank = value => value.trim().length > 0;
const id = z.string();
const commands = z.discriminatedUnion('action', [
  z.strictObject({ id, action: z.literal('status'), taskId: taskId.optional() }),
  z.strictObject({
    id, action: z.literal('assign'), taskId,
    instructions: content(2000).min(1).refine(nonblank), input: content(4000).default(''),
  }),
  z.strictObject({ id, action: z.literal('ack'), taskId }),
  z.strictObject({ id, action: z.literal('withdraw'), taskId }),
]);

export const taskNext = z.strictObject({ waitMs: z.int().min(0).max(20_000).optional() });
export const taskFinish = z.strictObject({
  taskId, epoch: z.int().nonnegative(), revision: z.int().nonnegative(),
  result: content(4000).min(1).refine(nonblank, 'Provide a non-empty result.'),
});

// One opt-in worker, one assignment. The operator owns delivery and acknowledgement.
// The agent may only claim and finish. Never expose operator links or other task IDs.
export class WorkerInbox {
  #session;
  #task;
  #retired = new Map();
  #draining = false;
  #waiting = new Set();
  #timer;
  #timeoutMs;

  constructor(session, { timeoutMs = 30_000 } = {}) {
    this.#session = session;
    this.#timeoutMs = timeoutMs;
  }

  get #state() {
    if (this.#draining) return 'draining';
    if (!this.#task) return 'idle';
    if (this.#task.result !== undefined) return 'finished';
    return this.#task.epoch === this.#session.epoch ? 'claimed' : 'assigned';
  }

  #running() {
    if (this.#session.mode !== 'running') {
      throw new Error('Workspace unavailable (' + this.#session.mode + '). Wait for handback, then call task_next.');
    }
  }

  assertClaimed() {
    this.#running();
    if (this.#state !== 'claimed') throw new Error('Claim the current assignment with task_next first.');
  }

  #onChange = () => {
    if (this.#session.mode === 'closed') this.#retire('expired');
  };

  // Only the assigning team knows the ID to poll. Neither worker activity nor
  // discovery scans may keep an abandoned assignment or uncollected result alive.
  #renew() {
    clearTimeout(this.#timer);
    this.#timer = setTimeout(() => this.#retire('expired'), this.#timeoutMs);
    this.#timer.unref();
  }

  #retire(reason) {
    clearTimeout(this.#timer);
    this.#timer = undefined;
    this.#session.off('change', this.#onChange);
    const interrupt = this.#state !== 'finished';
    // Keep bounded receipts for lost replies, without retaining the task text.
    this.#retired.set(this.#task.taskId, reason);
    if (this.#retired.size > 256) this.#retired.delete(this.#retired.keys().next().value);
    this.#task = undefined;
    if (interrupt) {
      this.#draining = true;
      const pending = this.#session.withdrawTask();
      if (pending) pending.then(() => { this.#draining = false; });
      else this.#draining = false;
    }
  }

  command(body) {
    const parsed = commands.safeParse(body);
    if (!parsed.success || parsed.data.id !== this.#session.id) throw new Error('Invalid worker command or workspace.');
    const { action, taskId, instructions, input } = parsed.data;
    if (action === 'assign') {
      if (this.#task?.taskId === taskId) {
        if (instructions !== this.#task.instructions || input !== this.#task.input) {
          throw new Error('The task ID already refers to a different assignment.');
        }
      } else {
        this.#running();
        if (this.#draining) throw new Error('Previous input is still draining. Wait for the worker to become idle.');
        if (this.#task) throw new Error('Worker already has an assignment.');
        if (this.#retired.has(taskId)) throw new Error('This task was already cleared. Use a new task ID.');
        this.#task = { taskId, instructions, input };
        this.#session.on('change', this.#onChange);
        this.#renew();
        for (const wake of this.#waiting) wake();
      }
    } else if (action === 'ack' || action === 'withdraw') {
      if (taskId !== this.#task?.taskId) throw new Error('No matching assignment.');
      if (action === 'ack' && this.#state !== 'finished') throw new Error('Only a finished task can be acknowledged.');
      if (action === 'withdraw' && this.#state === 'finished') throw new Error('Acknowledge the finished task instead.');
      this.#retire(action);
    }

    const { id, mode, desktop, origins, epoch } = this.#session;
    const state = this.#state;
    const matches = !!this.#task && this.#task.taskId === taskId;
    if (matches && action === 'status') this.#renew();
    const retired = action === 'status' && this.#retired.get(taskId);
    return { id, mode, desktop, origins: [...origins], epoch, state, matches,
      ...(retired ? { retired } : {}),
      ...(matches && state === 'finished' ? { result: this.#task.result } : {}) };
  }

  async next(args = {}, signal) {
    signal?.throwIfAborted();
    const { waitMs = 0 } = taskNext.parse(args);
    this.#running();
    const { epoch } = this.#session;
    if (waitMs && (!this.#task || this.#state === 'finished')) {
      await new Promise(resolve => {
        const wake = () => {
          clearTimeout(timer);
          this.#waiting.delete(wake);
          signal?.removeEventListener('abort', wake);
          this.#session.off('change', wake);
          resolve();
        };
        const timer = setTimeout(wake, waitMs);
        this.#waiting.add(wake);
        this.#session.once('change', wake);
        signal?.addEventListener('abort', wake, { once: true });
      });
      signal?.throwIfAborted();
      this.#running();
      if (epoch !== this.#session.epoch) throw new Error('Control changed. Call task_next again.');
    }
    if (!this.#task || this.#state === 'finished') return { state: this.#state };
    if (this.#task.epoch !== epoch) {
      // Even a revision observed before the first claim cannot authorize a task.
      this.#session.navigated();
      this.#task.epoch = epoch;
    }
    const { taskId, instructions, input } = this.#task;
    return { taskId, epoch, instructions, input };
  }

  finish(args, signal) {
    signal?.throwIfAborted();
    const { taskId, epoch, revision, result } = taskFinish.parse(args);
    this.assertClaimed();
    if (taskId !== this.#task.taskId || epoch !== this.#task.epoch) {
      throw new Error('The task or control epoch changed. Call task_next again.');
    }
    this.#session.assertCurrent(revision);
    this.#session.navigated();
    this.#task.result = result;
    return { finished: true };
  }
}
