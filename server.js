import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { createSync, createInjuryModel, readConfig, fetchDashboard } from './espn/sync.js';
import { openHistory } from './espn/history.js';
import { evaluate } from './docs/engine.js';

const assets = new Map([
  ['/', 'text/html'],
  ['/index.html', 'text/html'],
  ['/app.js', 'text/javascript'],
  ['/engine.js', 'text/javascript'],
  ['/app.css', 'text/css'],
  ['/example.json', 'application/json'],
]);

const leaguePages = new Map([
  ['/league', ['league.html', 'text/html']],
  ['/waivers.js', ['waivers.js', 'text/javascript']],
  ['/matchup.js', ['matchup.js', 'text/javascript']],
  ['/league.js', ['league.js', 'text/javascript']],
  ['/league.css', ['league.css', 'text/css']],
]);

function localRequest(req) {
  const host = req.headers.host;
  return (
    /^(localhost|127[.]0[.]0[.]1|\[::1\])(:[0-9]+)?$/i.test(host) &&
    (!req.headers.origin || req.headers.origin === 'http://' + host) &&
    (!req.headers['sec-fetch-site'] ||
      ['none', 'same-origin'].includes(req.headers['sec-fetch-site']))
  );
}

export function makeServer(sync = null) {
  return createServer({ requestTimeout: 15000, headersTimeout: 10000 }, async (req, res) => {
    const send = (status, body, type = 'application/json') => {
      res.writeHead(status, {
        'Content-Type': type + '; charset=utf-8',
        'Content-Security-Policy':
          "default-src 'self'; object-src 'none'; frame-ancestors 'none'; base-uri 'none'",
        'X-Content-Type-Options': 'nosniff',
        'Cache-Control': 'no-store',
      });
      res.end(Buffer.isBuffer(body) ? body : JSON.stringify(body));
    };
    const path = req.url.split('?')[0];
    try {
      if (req.method === 'GET' && path === '/healthz') return send(200, { ok: true });
      if (sync && req.method === 'GET' && (path === '/api/league' || leaguePages.has(path))) {
        if (!localRequest(req)) return send(403, { error: 'Use a localhost connection.' });
        if (path === '/api/league') {
          if (req.headers['x-halfcourt'] !== 'league')
            return send(403, { error: 'Missing request header.' });
          return send(200, sync.snapshot());
        }
        const [name, type] = leaguePages.get(path);
        return send(200, await readFile(new URL('./ui/' + name, import.meta.url)), type);
      }
      if (req.method === 'GET' && assets.has(path)) {
        const file = path === '/' ? '/index.html' : path;
        return send(
          200,
          await readFile(new URL('./docs' + file, import.meta.url)),
          assets.get(path),
        );
      }
      if (req.method !== 'POST' || path !== '/api/evaluate')
        return send(404, { error: 'Not found' });
      if (req.headers['content-type']?.split(';')[0].trim() !== 'application/json')
        return send(415, { error: 'Expected application/json' });
      const parts = [];
      let size = 0;
      for await (const chunk of req) {
        size += chunk.length;
        if (size > 65536) return send(413, { error: 'Request exceeds 64 KiB' });
        parts.push(chunk);
      }
      const data = JSON.parse(Buffer.concat(parts).toString('utf8'));
      return send(200, evaluate(data));
    } catch (err) {
      if (err instanceof SyntaxError) return send(400, { error: 'Invalid JSON' });
      if (err instanceof TypeError) return send(422, { error: err.message });
      return send(500, { error: 'Internal error' });
    }
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const port = Number(process.env.PORT ?? 8080);
  const host = process.env.BIND_ADDRESS ?? '127.0.0.1';
  const file = process.env.HALFCOURT_ESPN_FILE;
  const historyFile = process.env.HALFCOURT_HISTORY_FILE;
  const history = file && historyFile ? openHistory(historyFile) : null;
  const injuryModel = createInjuryModel();
  const sync = file
    ? createSync(async () =>
        fetchDashboard(await readConfig(file), fetch, new Date(), history, injuryModel),
      )
    : null;
  const app = makeServer(sync).listen(port, host, () => {
    sync?.start();
    console.log('Halfcourt listening on ' + host + ':' + port + (sync ? '/league' : ''));
  });
  app.on('close', () => {
    sync?.stop();
    history?.close();
  });
  process.on('SIGTERM', () => app.close());
}
