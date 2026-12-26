import { EventEmitter } from 'node:events';
import { createBrowser } from './browser.js';
import { Session } from './session.js';
import { createWindows } from './windows.js';
import { collect, csv, sources, tableCsv } from './sheet.js';
import { fixtures, runDemo } from '../demo/index.js';

const demoHome = 'https://demo.test/';

/** A viewer stays connected across fresh, disposable browser processes. */
export class Desk extends EventEmitter {
  #pace;
  #closing = false;
  #loading = false;
  #generation = 0;
  #openWindows;

  constructor({ pace = 1, name = '', desktop = false, managed = false,
    windows = false, openWindows = createWindows } = {}) {
    super();
    this.name = name;
    this.managed = managed;
    this.desktop = desktop;
    if (windows) this.#openWindows = openWindows;
    this.#pace = pace;
    this.setMaxListeners(0);
  }

  view(client) {
    return { ...this.session.view(client), url: this.url, loading: this.#loading,
      engine: this.engine, name: this.name, desktop: this.desktop, managed: this.managed, pointer: this.pointer, urls: this.urls };
  }

  async open(kind = 'demo', pages = []) {
    if (this.#loading || this.#closing) throw new Error('Browser is starting or closing.');
    if (this.#openWindows) {
      if (this.session || kind !== 'mcp' || pages.length || this.desktop || this.managed) {
        throw new Error('Windows requires a separate MCP workspace.');
      }
      const browser = await this.#openWindows({
        onCrash: error => this.session?.fail(error),
      });
      this.url = 'about:blank';
      this.engine = browser.name;
      this.session = new Session({ browser, kind, windows: true, origins: [] });
      this.session.on('change', () => this.emit('state'));
      this.emit('state');
      return;
    }
    if (this.desktop && (kind !== 'mcp' || pages.length)) throw new Error('Desktop workspaces are offline and use MCP.');
    const list = kind === 'links' ? sources(pages) : { urls: [], origins: pages };
    const offline = !this.desktop && (kind === 'demo' || (kind === 'mcp' && !list.origins.length));
    const origins = offline ? [new URL(demoHome).origin] : list.origins;
    if (origins.includes(this.origin)) throw new Error('The workspace itself cannot be a source.');
    this.#loading = true;
    if (this.session) this.emit('state');
    // Prepare the next browser separately. A launch failure keeps the previous results available.
    const next = this.#generation + 1;
    let browser, frame, failure, url = 'about:blank';
    const live = () => this.#generation === next && !this.#closing;
    try {
      const launch = this.desktop ? (await import('./desktop.js')).createDesktop : createBrowser;
      browser = await launch({
        origins, fixtures: offline ? fixtures : {},
        onFrame: image => {
          frame = image;
          if (live()) {
            this.frame = image;
            this.emit('frame', image);
          }
        },
        onPointer: pointer => {
          if (!live()) return;
          this.pointer = pointer;
          this.emit('pointer', pointer);
        },
        onLocation: location => {
          url = location;
          if (!live()) return;
          this.url = url;
          this.session.navigated();
          this.emit('state');
        },
        onCrash: error => {
          failure = error;
          if (live()) this.session.fail(error);
        }
      });
      if (offline) await browser.act({ type: 'goto', url: demoHome });
      frame = await browser.screenshot();
      if (failure) throw failure;
      if (this.#closing) throw new Error('Desk closed.');
      const previous = this.session;
      const session = new Session({ browser, origins, kind, pace: this.#pace, desktop: this.desktop });
      session.on('change', () => { if (live()) this.emit('state'); });
      this.#generation = next;
      Object.assign(this, { url, frame, session, urls: list.urls, engine: browser.name, pointer: null });
      this.emit('frame', frame);
      if (previous) await previous.close().catch(() => {});
    } catch (error) {
      if (browser) await browser.close().catch(() => {});
      throw error;
    } finally {
      this.#loading = false;
      if (this.session) this.emit('state');
    }
  }

  async command(body, client) {
    const session = this.session;
    if (this.#closing || this.#loading || body?.id !== session.id) throw new Error('The workspace has changed.');
    if (session.windows && ('windowsMode' in body || 'mode' in body)) throw new Error('Windows supports Direct mode only.');
    switch (body.command) {
      case 'windows':
      case 'authorize':
      case 'revoke': return session.windowCommand(body);
      case 'control': return session.control(body, client);
      case 'input': return session.input(body, client);
      case 'notes': return { text: await session.savedFile('notes', body.epoch, client) };
      case 'sheet': return { csv: tableCsv(await session.savedFile('sheet', body.epoch, client)) };
      case 'csv': {
        if (session.mode !== 'done' || !session.rows.length) throw new Error('No completed sheet yet.');
        return { csv: csv(session.rows) };
      }
      case 'start': {
        if (this.managed) throw new Error('Start new tasks from the team queue.');
        if (session.kind === 'mcp' || !['ready', 'done', 'error'].includes(session.mode)) {
          throw new Error('Finish the current task first.');
        }
        if (!['links', 'demo'].includes(body.kind)) throw new Error('Unknown task.');
        if (body.kind !== 'demo' || session.kind !== 'demo' || session.mode !== 'ready') {
          await this.open(body.kind, body.urls);
        }
        const recipe = body.kind === 'demo' ? runDemo : collect(this.urls);
        void this.session.run(recipe);
        return;
      }
      default: throw new Error('Unknown command.');
    }
  }

  async close() {
    this.#closing = true;
    await this.session?.close();
  }
}
