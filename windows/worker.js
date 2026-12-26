import { WindowsDriver, DriverError } from './driver.js';
import { createGuard } from './guard.js';
import { verifyPackages } from './installation.js';

// Never pass native stderr, application titles from other windows, or error
// details back through the agent's stdio channel.
async function run() {
  if (!process.send || process.platform !== 'win32') throw new Error();
  const [counters] = process.argv.slice(2);
  if (counters !== undefined && counters !== 'count') throw new Error();
  await verifyPackages(process.arch);
  const { CuaDriver } = await import('@trycua/cua-driver');
  const guard = await createGuard();
  const api = CuaDriver.create({ embedded: true });
  const driver = new WindowsDriver(api, guard, {
    onSdkCall: counters === 'count' ? sdkCall => process.send({ sdkCall }) : undefined });
  let busy = false, closing = false;

  async function close() {
    if (closing) return;
    closing = true;
    driver.suspend();
    setTimeout(() => process.exit(1), 2000).unref();
    try { await api.shutdown(); }
    finally {
      driver.close();
      api.uniffiDestroy?.();
      process.exit(0);
    }
  }
  process.once('disconnect', close);
  process.on('message', async ({ method, args }) => {
    if (closing) return;
    if (method === 'close') return close();
    if (method === 'suspend') return driver.suspend();
    if (busy || !['list', 'attach', 'observe', 'act', 'resume'].includes(method)) return close();
    busy = true;
    try {
      const value = await driver[method](args);
      if (!closing) process.send({ value });
    } catch (error) {
      if (!closing) process.send({ error: error instanceof DriverError ? error.message :
        'Windows could not verify the operation. Check the application before continuing.' });
    } finally { busy = false; }
  });
  process.send({ ready: true, windowsMode: 'direct' });
}

run().catch(() => {
  if (process.connected) process.send({ ready: false }, () => process.exit(1));
  else process.exit(1);
});
