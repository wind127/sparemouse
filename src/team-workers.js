import { running } from './discovery.js';

// Keep bearer links in the operator process. Agents only see their own assignment.
export async function contact(worker, body, path = '/worker') {
  const address = new URL(worker.url);
  const response = await fetch(address.origin + path, {
    method: body ? 'POST' : 'GET',
    headers: { Authorization: 'Bearer ' + address.hash.slice(1), 'X-Viewer': 'sparemouse-team',
      ...(body ? { 'Content-Type': 'application/json' } : {}) },
    body: body ? JSON.stringify({ ...body, id: worker.id }) : undefined,
    redirect: 'error', signal: AbortSignal.timeout(1800)
  });
  if (!response.ok) throw new Error('Worker request rejected.');
  const data = await response.json();
  if (data.id !== worker.id) throw new Error('Workspace changed.');
  return data;
}

export async function listWorkers() {
  const candidates = (await running()).filter(item => item.worker);
  const workers = await Promise.all(candidates.map(async worker => {
    try {
      const { state, mode, desktop, origins } = await contact(worker, { action: 'status' });
      return { ...worker, name: worker.name || 'Worker ' + worker.pid, state, mode, desktop, origins };
    } catch { /* A worker may have quit after discovery. */ }
  }));
  return workers.filter(Boolean);
}
