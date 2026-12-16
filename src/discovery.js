import { mkdir, writeFile, readFile, readdir, unlink } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';

const directory = () => process.env.SPAREMOUSE_RUNTIME_DIR || join(homedir(), '.sparemouse', 'run');

// Only operator processes read this directory. Never return this link in an MCP tool result.
export async function advertise(url, id, name = '', worker = false) {
  const root = directory();
  await mkdir(root, { recursive: true, mode: 0o700 });
  const file = join(root, id + '.json');
  const record = { pid: process.pid, url, name, ...(worker === true ? { worker: true } : {}) };
  await writeFile(file, JSON.stringify(record), { mode: 0o600, flag: 'wx' });
  return async () => { await unlink(file).catch(() => {}); };
}

export async function running() {
  const root = directory();
  let files;
  try {
    files = await readdir(root);
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    return [];
  }
  const sessions = await Promise.all(files.map(async file => {
    if (!/^[0-9a-f-]{36}\.json$/.test(file)) return;
    try {
      const { pid, url, name = '', worker } = JSON.parse(await readFile(join(root, file), 'utf8'));
      if (!Number.isSafeInteger(pid) || pid < 1 || !/^http:\/\/127\.0\.0\.1:\d+\/#[a-f0-9]{64}$/.test(url)) return;
      if (typeof name !== 'string' || !/^[\p{L}\p{N} _.-]{0,40}$/u.test(name)) return;
      process.kill(pid, 0); // Liveness check only. No signal is delivered.
      // A crashed session can leave its file behind. Verify the random instance ID
      // before disclosing the viewer link or contacting a reused port with credentials.
      const id = file.slice(0, -5);
      const ping = await fetch(new URL('/alive', url), {
        method: 'HEAD', redirect: 'error', signal: AbortSignal.timeout(1200)
      });
      if (ping.headers.get('x-workspace-id') === id) {
        return { pid, url, id, name, ...(worker === true ? { worker: true } : {}) };
      }
    } catch { /* The owner may have just stopped. Ignore incomplete or stale files. */ }
  }));
  return sessions.filter(Boolean).sort((a, b) => a.name.localeCompare(b.name) || a.pid - b.pid);
}

export async function previews() {
  const sessions = await running();
  const rows = await Promise.all(sessions.map(async ({ url, id, pid, name }) => {
    const address = new URL(url);
    try {
      const response = await fetch(address.origin + '/preview', {
        headers: { Authorization: 'Bearer ' + address.hash.slice(1), 'X-Viewer': 'sparemouse-board' },
        redirect: 'error', signal: AbortSignal.timeout(1500)
      });
      if (!response.ok) return;
      const preview = await response.json();
      if (preview.id === id) return { ...preview, link: url, name: name || 'Workspace ' + pid, pid };
    } catch { /* A workspace may close while the board refreshes. */ }
  }));
  return rows.filter(Boolean);
}
