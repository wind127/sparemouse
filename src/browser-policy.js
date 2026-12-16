import { createProxy } from './proxy.js';

export const VIEWPORT = Object.freeze({ width: 960, height: 640 });
export const KEYS = Object.freeze([
  'Enter', 'Tab', 'Backspace', 'Delete', 'Escape', 'Space', 'Shift+Tab', 'ControlOrMeta+A',
  'ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End', 'PageUp', 'PageDown',
]);
export const REF = /^(?:f\d+)?e\d+$/;

export function webURL(value) {
  const url = typeof value === 'string' && value.length <= 8192 &&
    /^https?:\/\/[^/\\\s]/i.test(value) && !/[\\\u0000-\u001f\u007f]/.test(value) && URL.parse(value);
  if (!url || !['http:', 'https:'].includes(url.protocol) || url.username || url.password) {
    throw new Error('Expected an absolute HTTP(S) URL without credentials.');
  }
  return url;
}

function resource(value) {
  const url = webURL(value);
  url.hash = '';
  return url.href;
}

// Chromium interprets wildcard, leading-dot and delimiter characters as proxy rules.
export function origin(value) {
  const url = webURL(value);
  if (url.href !== url.origin + '/' ||
      !/^(?:[a-z0-9_-]+(?:\.[a-z0-9_-]+)*\.?|\[[a-f0-9:]+\])$/.test(url.hostname)) {
    throw new Error('Expected an exact HTTP(S) origin without path or wildcards.');
  }
  return url.origin;
}

export function browserPolicy(origins, fixtures) {
  const files = new Map();
  for (const [key, file] of fixtures instanceof Map ? fixtures : Object.entries(fixtures)) {
    files.set(resource(key), file);
  }
  const allowed = new Set(files.size ? [] : origins.map(origin));

  // Playwright only routes the first request of an HTTP redirect chain. Apply
  // the same policy to Chromium's network stack, including loopback redirects.
  async function network() {
    const args = ['--force-webrtc-ip-handling-policy=disable_non_proxied_udp', '--disable-quic'];
    const direct = ['<-loopback>'];
    const tunnels = new Set();
    const upstream = process.env.SPAREMOUSE_HTTPS_PROXY;
    for (const value of allowed) {
      const url = new URL(value);
      const https = url.protocol === 'https:';
      const authority = url.hostname + ':' + (url.port || (https ? '443' : '80'));
      if (https && upstream !== undefined) tunnels.add(authority);
      else direct.push(url.protocol + '//' + authority);
    }
    if (tunnels.size) return { args, ...await createProxy(upstream, tunnels, direct.join(',')) };
    // Without an explicit proxy there is no listener. Only exact bypass rules
    // allow connections. Everything else points to a proxy that cannot resolve.
    args.push('--proxy-server=http://blocked.invalid:1',
      '--host-resolver-rules=MAP blocked.invalid ~NOTFOUND',
      '--proxy-bypass-list=' + direct.join(';'));
    return { args };
  }

  function check(value) {
    const url = webURL(value);
    if (!files.has(resource(value)) && !allowed.has(url.origin)) {
      throw new Error('URL is outside the allowed origins or demo fixtures.');
    }
    return url.href;
  }

  async function install(context, page) {
    await context.routeWebSocket('**/*', socket => socket.close({ code: 1008 }));
    await context.route('**/*', route => {
      const request = route.request();
      let url;
      try {
        if (request.isNavigationRequest() && request.frame().page() !== page) {
          return route.abort('blockedbyclient');
        }
        url = check(request.url());
      } catch {
        return route.abort('blockedbyclient');
      }
      const file = files.get(resource(url));
      if (file) return route.fulfill({ body: file.body, contentType: file.contentType });
      return route.continue();
    });
  }

  return { network, check, install, offline: allowed.size === 0 };
}
