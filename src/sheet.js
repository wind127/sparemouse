import { origin, webURL } from './browser-policy.js';

/** Explicit page list. Derive exact origins, never a wildcard domain. */
export function sources(values) {
  if (!Array.isArray(values) || values.length < 1 || values.length > 20) {
    throw new Error('Enter between 1 and 20 page URLs.');
  }
  const urls = values.map(value => {
    try {
      const url = webURL(value);
      origin(url.origin);
      return url.href;
    } catch {
      throw new Error('Use full http:// or https:// URLs without credentials.');
    }
  });
  return { urls, origins: [...new Set(urls.map(url => new URL(url).origin))] };
}

export function linkRow(source, status = '') {
  return { Source: source, 'Final URL': '', Title: '', Heading: '', Description: '', Status: status };
}

export function collect(urls) {
  return async ({ act, record, progress, wait }) => {
    let failed = 0;
    let document;
    for (const [index, source] of urls.entries()) {
      progress('Reading ' + (index + 1) + ' of ' + urls.length + ' · ' + new URL(source).hostname);
      const row = linkRow(source);
      try {
        const navigation = await act({ type: 'goto', url: source });
        // A fragment change on the same page makes no request. Preserve the last
        // document status so a fragment of a 404 page cannot become a success.
        const path = navigation.url.split('#', 1)[0];
        if (navigation.status != null || path !== document?.path) {
          document = { path, status: navigation.status };
        }
        if (document.status >= 400) throw new Error('HTTP ' + document.status);
        await wait(450);
        const result = await act({ type: 'read' });
        Object.assign(row, { 'Final URL': result.url, Title: result.title, Heading: result.heading,
          Description: result.description, Status: 'OK' });
      } catch (error) {
        failed++;
        row.Status = 'Failed: ' + String(error.message).split(/\r?\n/)[0].slice(0, 180);
      }
      record(row);
    }
    progress(failed ? failed + ' of ' + urls.length + ' pages failed. See Status in the CSV.' : 'Your source sheet is ready.');
  };
}

function cell(value) {
  let text = String(value ?? '').replaceAll('\0', '');
  // A CSV file may be opened by a spreadsheet that interprets formulas.
  if (/^(?:[\t\r\n]|\s*[=+\-@＝＋－＠])/.test(text)) text = "'" + text;
  return '"' + text.replaceAll('"', '""') + '"';
}

export function csv(rows) {
  const headers = Object.keys(rows[0] ?? {});
  return tableCsv([headers, ...rows.map(row => headers.map(key => row[key]))]);
}

export function tableCsv(lines) {
  return '\uFEFF' + lines.map(line => line.map(cell).join(',')).join('\r\n') + '\r\n';
}
