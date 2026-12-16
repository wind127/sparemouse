import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { collect, csv, linkRow, sources } from './sheet.js';
import { runDemo } from '../demo/index.js';
import { listWorkers, contact } from './team-workers.js';

const terminal = new Set(['done', 'failed', 'cancelled', 'blocked']);

function concurrency(value) {
  if (!Number.isInteger(value) || value < 1 || value > 4) throw new Error('Choose 1 to 4 slots.');
  return value;
}

function field(value, size) {
  if (typeof value !== 'string' || !value.trim() || value.length > size) {
    throw new Error('Provide text between 1 and ' + size + ' characters.');
  }
  return value.trim();
}

function task(kind, title, properties = {}) {
  return { id: randomUUID(), kind, title, state: 'queued', needs: [], rows: [], result: '', issue: '', ...properties };
}

function summarize(item) {
  if (item.kind === 'links') {
    const [row] = item.rows;
    if (row.Status !== 'OK') throw new Error(row.Status);
    item.result = [row.Title, row.Heading, row.Description].filter(Boolean).join('\n').slice(0, 4000);
    if (!item.result) item.result = 'No page metadata.';
  } else {
    item.result = item.rows.map(row =>
      row.Tool + ' · $' + row['Monthly USD'] + '/mo · ' + row['Use case']).join('\n');
  }
}

// A task can depend only on existing entries. The resulting append-only order
// is also a topological order, including when an upstream task is cancelled.
export class Team {
  #tasks = new Map();
  #active = new Map();
  #workers = new Map();
  #paused = false;
  #closed = false;
  #timer;
  #discovering;
  #discoveryError = false;
  #origin;
  #limit;
  #launch;
  #discover;
  #contact;

  constructor({ jobs = 2, launch, discover = listWorkers, request = contact }) {
    this.#limit = concurrency(jobs);
    this.#launch = launch;
    this.#discover = discover;
    this.#contact = request;
  }

  start(origin) {
    this.#origin = origin;
    this.#timer = setInterval(() => this.#refresh(), 1200);
    this.#timer.unref();
    this.#refresh();
  }

  #refresh() {
    if (this.#discovering || this.#closed) return;
    this.#discovering = this.#discover().then(workers => {
      if (this.#closed) return;
      this.#workers = new Map(workers.map(worker => [worker.id, worker]));
      this.#discoveryError = false;
      this.#pump();
    }).catch(() => {
      this.#workers.clear();
      this.#discoveryError = true;
    }).finally(() => { this.#discovering = null; });
  }

  #batch(body) {
    switch (body.kind) {
      case 'demo': {
        const first = task('demo', 'Design tools', { category: 'Design' });
        const second = task('demo', 'Developer tools', { category: 'Code' });
        return [first, second, task('merge', 'Combined shortlist', { needs: [first.id, second.id] })];
      }
      case 'links': {
        const { urls, origins } = sources(body.urls);
        if (origins.includes(this.#origin)) throw new Error('The queue itself cannot be a source.');
        if (urls.some(url => /^http:\/\/127\.0\.0\.1:\d+\/#\w{64}/.test(url))) {
          throw new Error('Keep private viewer links out of the queue.');
        }
        return urls.map(url => {
          const source = new URL(url);
          return task('links', (source.host + source.pathname).slice(0, 160), { url });
        });
      }
      case 'agent': {
        const worker = this.#workers.get(body.workerId);
        if (!worker) throw new Error('Choose a connected worker.');
        if ([body.title, body.instructions].some(value => /http:\/\/127\.0\.0\.1:\d+\/#[a-f0-9]{64}/i.test(value))) {
          throw new Error('Keep private viewer links out of the queue.');
        }
        const needs = [];
        if (body.after !== undefined) {
          if (!this.#tasks.has(body.after)) throw new Error('Choose a task already in this queue.');
          needs.push(body.after);
        }
        return [task('agent', field(body.title, 80), { needs, workerId: worker.id,
          workerName: worker.name, instructions: field(body.instructions, 2000) })];
      }
      default: throw new Error('Choose a task type.');
    }
  }

  async command(body, client) {
    if (this.#closed) throw new Error('This queue has closed.');
    const item = this.#tasks.get(body?.id);
    const job = this.#active.get(body?.id);
    switch (body?.action) {
      case 'pause': this.#paused = true; break;
      case 'resume': this.#paused = false; break;
      case 'limit': this.#limit = concurrency(body.limit); break;
      case 'add': {
        const batch = this.#batch(body);
        if (this.#tasks.size + batch.length > 100) throw new Error('Queue full. Save results and clear finished tasks.');
        for (const entry of batch) this.#tasks.set(entry.id, entry);
        this.#pump();
        return { ids: batch.map(entry => entry.id) };
      }
      case 'cancel':
        if (item?.state === 'queued') this.#finish(item, 'cancelled');
        else if (job && !job.committed) {
          if (job.workspace && job.workspace.desk.session.epoch !== body.epoch) {
            throw new Error('Control changed. Check the workspace before cancelling.');
          }
          this.#cancel(job);
        } else throw new Error('This task has already ended.');
        break;
      case 'control':
        if (!job?.workspace || !['paused', 'running'].includes(body.target)) {
          throw new Error('Use the workspace viewer to change control.');
        }
        await job.workspace.desk.session.control({ target: body.target, epoch: body.epoch }, client);
        break;
      case 'csv': {
        let rows = item?.rows;
        if (body.id === undefined) {
          const links = [...this.#tasks.values()].filter(entry => entry.kind === 'links');
          if (body.lastLinkId !== undefined && body.lastLinkId !== links.at(-1)?.id) {
            throw new Error('The link list changed. Review it before exporting.');
          }
          if (links.some(entry => !terminal.has(entry.state))) {
            throw new Error('Wait for all link tasks to finish before exporting the sheet.');
          }
          rows = links.flatMap(entry => entry.rows);
        }
        if (item && !terminal.has(item.state)) throw new Error('Wait for the task to finish.');
        if (!rows?.length) throw new Error('No rows available yet.');
        return { csv: csv(rows) };
      }
      case 'clear':
        if ([...this.#tasks.values()].some(entry => !terminal.has(entry.state))) {
          throw new Error('Finish or cancel remaining work first.');
        }
        // Only append and clear can change membership. The last UUID fences an
        // old confirmation, even if another tab has already cleared and refilled.
        if (!body.lastId || body.lastId !== [...this.#tasks.keys()].at(-1)) {
          throw new Error('The queue changed. Review the latest results before clearing.');
        }
        this.#tasks.clear();
        break;
      default: throw new Error('Unknown queue command.');
    }
    this.#pump();
    return {};
  }

  #finish(item, state, issue = '') {
    item.state = state;
    item.issue = issue;
    item.endedAt = Date.now();
  }

  #pump() {
    if (this.#closed) return;
    for (const item of this.#tasks.values()) {
      if (item.state !== 'queued') continue;
      const parents = item.needs.map(id => this.#tasks.get(id));
      if (parents.some(dep => terminal.has(dep.state) && dep.state !== 'done')) {
        this.#finish(item, 'blocked', 'An earlier task did not finish successfully.');
        continue;
      }
      if (this.#paused || parents.some(dep => dep.state !== 'done')) continue;
      if (item.kind === 'merge') {
        item.rows = parents.flatMap(dep => dep.rows).sort((a, b) => a['Monthly USD'] - b['Monthly USD']);
        summarize(item);
        this.#finish(item, 'done');
        continue;
      }
      if (this.#active.size >= this.#limit) continue;
      const worker = this.#workers.get(item.workerId);
      if (item.kind === 'agent' && (worker?.mode !== 'running' || worker.state !== 'idle' ||
          [...this.#active.values()].some(job => job.worker?.id === item.workerId))) continue;
      item.state = 'starting';
      item.startedAt = Date.now();
      const job = { item, worker };
      this.#active.set(item.id, job);
      job.promise = this.#run(job, parents[0]?.result);
    }
  }

  #cancel(job) {
    if (job.committed) return;
    job.cancel = true;
    job.item.state = 'cancelling';
    if (job.workspace) {
      job.closing ??= job.workspace.close();
      job.closing.catch(() => {}); // #browser awaits cleanup when the recipe unwinds.
    }
  }

  async #run(job, input) {
    const { item } = job;
    try {
      if (job.worker) await this.#agent(job, input);
      else await this.#browser(job);
      this.#finish(item, job.cancel ? 'cancelled' : 'done', item.issue);
    } catch (error) {
      if (job.cancel && !job.worker) {
        item.rows = [];
        return this.#finish(item, 'cancelled', item.issue);
      }
      // Keep diagnostics in the operator view. Only stable failure labels enter the sheet.
      if (item.kind === 'links') {
        const row = item.rows[0];
        if (!row) {
          const status = job.workspace ? 'Failed: Browser stopped before capture' : 'Failed: Browser did not start';
          item.rows = [linkRow(item.url, status)];
        } else if (row.Status !== 'OK' && !/^Failed: HTTP [45]\d\d$/.test(row.Status)) {
          item.rows = [linkRow(item.url, 'Failed: Page could not be collected')];
        }
      }
      const reason = String(error?.message || 'Task failed.').split(/\r?\n/)[0].slice(0, 280);
      this.#finish(item, 'failed', reason);
    } finally {
      this.#active.delete(item.id);
      // Never hand a worker a second assignment using a pre-dispatch idle snapshot.
      const worker = this.#workers.get(item.workerId);
      if (worker) worker.state = 'checking';
      if (job.worker) this.#refresh();
      this.#pump();
    }
  }

  async #browser(job) {
    const { item } = job;
    const workspace = await this.#launch({ kind: item.kind, pages: item.url ? [item.url] : [], name: item.title });
    job.workspace = workspace;
    try {
      if (job.cancel) return;
      const { session } = workspace.desk;
      item.state = 'running';
      await session.run(item.kind === 'demo' ? api => runDemo(api, item.category) : collect([item.url]));
      if (job.cancel) return;
      if (session.mode !== 'done') throw new Error(session.error || 'Browser stopped.');
      item.rows = session.rows;
      summarize(item);
      job.committed = true;
    } finally {
      try { await (job.closing ??= workspace.close()); }
      catch {
        // Cleanup must not replace a collection error or invalidate a saved result.
        if (job.committed) item.issue = 'Result saved. Check that the browser closed.';
        else if (job.cancel) item.issue = 'Cancelled. Check that the browser closed.';
      }
    }
  }

  // Never send an assignment twice. A lost reply is resolved by asking about
  // this exact task on the original process, never by matching a display name.
  async #agent(job, input) {
    const { worker, item } = job;
    const request = (action, extra) => this.#contact(worker, { action, taskId: item.id, ...extra });
    let reply = await request('assign', { instructions: item.instructions, input }).catch(() => null);
    let misses = 0;
    let retireAttempts = 0;
    let failed = false;
    for (;;) {
      if (!reply) {
        if (++misses > 3) {
          if (!job.committed) {
            const retired = await request('withdraw').catch(() => null);
            if (retired && job.cancel) return;
            throw new Error(retired ? 'Lost contact. Assignment withdrawn. Check for completed actions.'
              : 'Lost contact. Cancellation unconfirmed. Check the worker before submitting another task.');
          }
          await request('ack').catch(() => {});
          item.issue = 'Result saved. Check that the worker is idle before assigning again.';
          return;
        }
        job.status = undefined;
      } else {
        misses = 0;
        if (reply.retired === 'expired') {
          if (job.committed) return;
          throw new Error('Assignment expired after the worker lost contact with this queue.');
        }
        if (reply.retired === 'ack' && job.committed) return;
        if (reply.retired === 'withdraw' && (job.cancel || failed)) {
          if (failed) throw new Error('Worker stopped before completing its task.');
          return;
        }
        if (!reply.matches) throw new Error('Worker did not accept this assignment. Check its current task.');
        job.status = reply;
        if (reply.state === 'finished') {
          if (!job.committed) retireAttempts = 0;
          job.committed = true;
          job.cancel = false;
          item.result = reply.result;
        } else if (['error', 'closed'].includes(reply.mode)) failed = true;
        if (job.committed || job.cancel || failed) {
          if (retireAttempts >= 3) {
            if (!job.committed) throw new Error('Could not confirm withdrawal. Check the worker directly.');
            item.issue = 'Result saved. Check that the worker is idle before assigning again.';
            return;
          }
          retireAttempts++;
          let retired;
          try {
            retired = await request(job.committed ? 'ack' : 'withdraw');
          } catch { /* A status read below distinguishes a lost reply from a lost request. */ }
          if (retired) {
            if (failed) throw new Error('Worker stopped before completing its task.');
            return;
          }
        } else item.state = 'running';
      }
      await delay(350);
      reply = await request('status').catch(() => null);
    }
  }

  async #entry(item, frames) {
    const { id, kind, title, state, needs, workerId, workerName, startedAt, endedAt, result, issue } = item;
    const data = { id, kind, title, state, needs, workerId, workerName, startedAt, endedAt, result, issue,
      rowCount: item.rows.length };
    if (['demo', 'merge'].includes(kind) && state === 'done') data.shortlist = item.rows;
    const job = this.#active.get(id);
    if (job?.committed) return { ...data, finishing: true };
    if (job?.workspace) {
      const { desk, url } = job.workspace;
      const { mode, label, epoch } = desk.session;
      Object.assign(data, { link: url, mode, label, epoch });
      if (frames && ['running', 'paused'].includes(mode)) {
        data.image = desk.frame?.toString('base64');
        data.pointer = desk.pointer;
      }
    } else if (job?.worker && job.status) {
      data.link = job.worker.url;
      data.mode = job.status.mode;
      data.claimed = job.status.state === 'claimed';
      if (frames && ['running', 'paused'].includes(data.mode)) {
        try {
          const preview = await this.#contact(job.worker, undefined, '/preview');
          const { mode, label, image, pointer, reason } = preview;
          Object.assign(data, { mode, label, image, pointer, reason });
        } catch { /* A slow preview does not stop the worker or the queue. */ }
      }
    }
    return data;
  }

  async view(frames = false) {
    const workers = [...this.#workers.values()].map(({ id, name, pid, state, mode, desktop, origins, url }) =>
      ({ id, name, pid, state, mode, desktop, origins, link: url }));
    return { paused: this.#paused, limit: this.#limit, workers, discoveryError: this.#discoveryError,
      tasks: await Promise.all([...this.#tasks.values()].map(item => this.#entry(item, frames))) };
  }

  async close() {
    this.#closed = true;
    clearInterval(this.#timer);
    for (const item of this.#tasks.values()) {
      if (item.state === 'queued') this.#finish(item, 'cancelled');
    }
    const jobs = [...this.#active.values()];
    for (const job of jobs) this.#cancel(job);
    await Promise.all(jobs.map(job => job.promise));
  }
}
