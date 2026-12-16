import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { createServer, request } from 'node:http';

function reject(socket, status) {
  const challenge = status === 407 ? 'Proxy-Authenticate: Basic realm="SpareMouse"\r\n' : '';
  socket.end('HTTP/1.1 ' + status + ' Rejected\r\n' + challenge + 'Connection: close\r\nContent-Length: 0\r\n\r\n');
}

// Start one authenticated CONNECT filter for a single browser. The upstream
// gets a fresh request with only a validated authority, never browser headers.
export async function createProxy(value, authorities, bypass) {
  const port = /^http:\/\/127\.0\.0\.1:([1-9]\d{0,4})\/?$/.exec(value)?.[1];
  if (!port || Number(port) > 65535) {
    throw new Error('SPAREMOUSE_HTTPS_PROXY requires an HTTP proxy on IPv4 loopback with an explicit port and no credentials.');
  }
  const username = 'sparemouse';
  const password = randomBytes(32).toString('hex');
  const auth = 'Basic ' + Buffer.from(username + ':' + password).toString('base64');
  const sockets = new Set();
  // A synthetic HTTP reply would commit a document on a forbidden origin.
  const server = createServer({ maxHeaderSize: 8192 }, req => req.socket.destroy());
  server.maxConnections = 64;
  server.setTimeout(10_000);
  server.on('connection', socket => {
    sockets.add(socket);
    socket.once('close', () => sockets.delete(socket));
    socket.on('error', () => socket.destroy());
  });
  server.on('connect', (req, client, head) => {
    if (req.headers['proxy-authorization'] !== auth) return reject(client, 407);
    if (!authorities.has(req.url)) return reject(client, 403);

    const upstream = request({
      host: '127.0.0.1', port, agent: false, method: 'CONNECT',
      path: req.url, headers: { host: req.url },
    });
    let tunnel;
    const timer = setTimeout(() => upstream.destroy(), 10_000).unref();
    client.once('close', () => {
      clearTimeout(timer);
      upstream.destroy();
      tunnel?.destroy();
    });
    upstream.once('error', () => {
      if (!client.destroyed && !tunnel) reject(client, 502);
    });
    upstream.once('connect', (response, socket, data) => {
      clearTimeout(timer);
      if (client.destroyed || response.statusCode !== 200) {
        socket.destroy();
        if (!client.destroyed) reject(client, 502);
        return;
      }
      tunnel = socket;
      client.setTimeout(0);
      socket.on('error', () => client.destroy());
      socket.once('close', () => client.destroy());
      client.write('HTTP/1.1 200 Connection Established\r\n\r\n');
      if (data.length) client.write(data);
      if (head.length) socket.write(head);
      client.pipe(socket).pipe(client);
    });
    upstream.end();
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening').catch(() => { throw new Error('Could not start the local HTTPS filter.'); });
  let closing;
  return {
    proxy: { server: 'http://127.0.0.1:' + server.address().port, username, password, bypass },
    close() {
      return closing ??= new Promise(resolve => {
        server.close(resolve);
        for (const socket of sockets) socket.destroy();
      });
    },
  };
}
