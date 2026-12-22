import { open } from 'node:fs/promises';
import { constants } from 'node:fs';
import { validateConfig, normalizeLeague, SyncError } from './league.js';

export async function readConfig(file) {
  let handle;
  try {
    handle = await open(file, constants.O_RDONLY | constants.O_NOFOLLOW);
    const info = await handle.stat();
    if (!info.isFile() || info.size > 32768 || info.mode & 0o077 || info.uid !== process.getuid())
      throw new Error();
    return validateConfig(JSON.parse(await handle.readFile('utf8')));
  } catch (err) {
    if (err instanceof SyncError) throw err;
    throw new SyncError(
      'Check your local ESPN configuration, owner and mode 600. Run make espn-config.',
    );
  } finally {
    await handle?.close();
  }
}

export async function fetchLeague(input, request = fetch) {
  const cfg = validateConfig(input);
  const url = new URL(
    'https://lm-api-reads.fantasy.espn.com/apis/v3/games/fba/seasons/' +
      cfg.season +
      '/segments/0/leagues/' +
      cfg.leagueId,
  );
  for (const view of ['mTeam', 'mRoster', 'mSettings', 'mMatchupScore', 'mStandings'])
    url.searchParams.append('view', view);
  const headers = { Accept: 'application/json' };
  if (cfg.swid) headers.Cookie = 'SWID=' + cfg.swid + '; espn_s2=' + cfg.espn_s2;
  try {
    const res = await request(url, {
      method: 'GET',
      headers,
      redirect: 'manual',
      signal: AbortSignal.timeout(20000),
    });
    if (!res.ok || !res.headers.get('content-type')?.toLowerCase().includes('application/json')) {
      await res.body?.cancel();
      if (res.status === 429)
        throw new SyncError('ESPN rate limited the request. Wait for the next scheduled sync.');
      if (res.status === 404)
        throw new SyncError('League not found. Check the league ID and season end year.');
      if (res.status >= 500) throw new SyncError('ESPN is temporarily unavailable.');
      throw new SyncError(
        'ESPN did not grant access. Check the league and renew private cookies locally.',
      );
    }
    const parts = [];
    let size = 0;
    for await (const chunk of res.body) {
      size += chunk.length;
      if (size > 16 * 1024 * 1024) throw new SyncError('League data exceeded the 16 MiB limit.');
      parts.push(chunk);
    }
    return normalizeLeague(JSON.parse(Buffer.concat(parts).toString('utf8')), cfg);
  } catch (e) {
    if (e instanceof SyncError) throw e;
    throw new SyncError('ESPN could not be reached or its response format changed.');
  }
}

// Only the server timer polls ESPN. Opening or reloading a tab reads memory.
export function createSync(load, clock = () => new Date().toISOString()) {
  let state = { league: null, updatedAt: null, error: null },
    pending = null,
    timer;
  function refresh() {
    if (pending) return pending;
    pending = Promise.resolve()
      .then(load)
      .then((league) => {
        state = { league, updatedAt: clock(), error: null };
      })
      .catch((e) => {
        state = {
          ...state,
          error: e instanceof SyncError ? e.message : 'League sync failed. Check local setup.',
        };
      })
      .finally(() => {
        pending = null;
      });
    return pending;
  }
  return {
    refresh,
    snapshot: () => ({ ...state, refreshing: Boolean(pending) }),
    start() {
      if (timer) return;
      refresh();
      timer = setInterval(refresh, 30 * 60 * 1000);
      timer.unref();
    },
    stop() {
      clearInterval(timer);
      timer = null;
    },
  };
}
