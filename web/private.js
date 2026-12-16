// The fragment never goes to the server. Keep it off the visible address bar and out of the DOM.
let token = location.hash.slice(1);
if (token) history.replaceState(null, '', '/');
try {
  if (token) sessionStorage.setItem('sparemouse', token);
  else token = sessionStorage.getItem('sparemouse');
} catch { /* When tab storage is disabled, reopen the full viewer link. */ }

export { token };
export const headers = { Authorization: 'Bearer ' + token, 'X-Viewer': crypto.randomUUID() };

export function viewerLink(value) {
  if (typeof value !== 'string') return '';
  const match = /^http:\/\/127\.0\.0\.1:([1-9]\d{0,4})\/#[a-f0-9]{64}$/.exec(value);
  return match && Number(match[1]) <= 65535 ? value : '';
}
