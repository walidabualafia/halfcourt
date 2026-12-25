import { attachVariation } from './calibration.js';
import { buildBoard, poolFilter, statLines } from './board.js';
import { absenceModel, injuryLines } from './absences.js';
import { unavailable } from '../ui/waivers.js';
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

const leagueViews = ['mTeam', 'mRoster', 'mSettings', 'mMatchupScore', 'mStandings'];

async function readESPN(cfg, request, views, { schedule = false, filter } = {}) {
  const base = 'https://lm-api-reads.fantasy.espn.com/apis/v3/games/fba/seasons/' + cfg.season;
  const url = new URL(schedule ? base : base + '/segments/0/leagues/' + cfg.leagueId);
  for (const view of views) url.searchParams.append('view', view);
  const headers = { Accept: 'application/json' };
  if (!schedule && cfg.swid) headers.Cookie = 'SWID=' + cfg.swid + '; espn_s2=' + cfg.espn_s2;
  if (filter) headers['X-Fantasy-Filter'] = JSON.stringify(filter);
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
    return JSON.parse(Buffer.concat(parts).toString('utf8'));
  } catch (e) {
    if (e instanceof SyncError) throw e;
    throw new SyncError('ESPN could not be reached or its response format changed.');
  }
}

export async function fetchLeague(input, request = fetch) {
  const cfg = validateConfig(input);
  return normalizeLeague(await readESPN(cfg, request, leagueViews), cfg);
}

// Games the player appeared in, oldest first.
function gameLog(player, season) {
  const position = player.defaultPositionId; // PG, SG, SF, PF, C from 1.
  const games = (player.stats ?? [])
    .filter(
      (s) =>
        s.seasonId === season &&
        s.statSplitTypeId === 5 &&
        s.statSourceId === 0 &&
        s.stats?.[40] > 0 &&
        Number.isFinite(s.appliedTotal),
    )
    .map((s) => ({
      period: s.scoringPeriodId,
      team: s.proTeamId,
      fp: s.appliedTotal,
      minutes: s.stats[40],
    }))
    .sort((a, b) => a.period - b.period);
  return { id: player.id, group: position <= 2 ? 0 : position === 5 ? 2 : 1, games };
}

// Small batches limit peak memory. Each player's log is about 50 KB of JSON.
async function readGameLogs(cfg, request, ids) {
  const players = [];
  for (let i = 0; i < ids.length; i += 40) {
    const filter = {
      players: {
        filterIds: { value: ids.slice(i, i + 40) },
        filterStatsForTopScoringPeriodIds: { value: 200 },
      },
    };
    const batch = await readESPN(cfg, request, ['kona_player_info'], { filter });
    if (!Array.isArray(batch?.players)) throw new SyncError('ESPN did not return game results.');
    players.push(...batch.players.map((x) => gameLog(x?.player ?? {}, cfg.season)));
  }
  return players.filter((p) => p.games.length);
}

// Past games change once a day and are large, so reuse them between syncs. An
// old model still beats none when ESPN fails. After a day, stop trusting it.
export function createInjuryModel() {
  const hour = 3600000;
  let model = null,
    builtAt = 0,
    scope;
  return async function get(cfg, request, ids, now) {
    const key = cfg.leagueId + ':' + cfg.season;
    if (scope !== key) {
      model = null;
      scope = key;
    }
    const age = now.getTime() - builtAt;
    if (model && age < 6 * hour) return model;
    try {
      model = absenceModel(await readGameLogs(cfg, request, ids));
      builtAt = now.getTime();
    } catch (e) {
      console.error('Injury model not refreshed:', e.message);
      if (age > 24 * hour) model = null;
    }
    return model;
  };
}

// ESPN's current view of every rostered player and the free-agent pool.
function currentPlayers(raw, pool, season) {
  const people = new Map();
  const add = (p, status) => {
    if (!Number.isSafeInteger(p?.id) || people.has(p.id)) return;
    people.set(p.id, {
      name: typeof p.fullName === 'string' ? p.fullName.trim().slice(0, 120) : '',
      team: p.proTeamId,
      out: unavailable.has(p.injuryStatus ?? status),
      season: statLines(p, season, [{ key: 'fp' }]).season,
    });
  };
  for (const t of raw.teams)
    for (const e of t.roster?.entries ?? [])
      add(e.playerPoolEntry?.player ?? e.player, e.injuryStatus);
  for (const item of pool.players) add(item?.player);
  return people;
}

// Game logs for every rostered player and the most-owned free agents.
export async function fetchGameLogs(input, request = fetch) {
  const cfg = validateConfig(input);
  const raw = await readESPN(cfg, request, leagueViews);
  const league = normalizeLeague(raw, cfg);
  if (league.scoring !== 'H2H_POINTS')
    throw new SyncError('The backtest supports H2H points leagues only.');
  const rostered = new Set(league.teams.flatMap((t) => (t.roster ?? []).map((p) => p.id)));
  const pool = await readESPN(cfg, request, ['kona_player_info'], { filter: poolFilter });
  const pooled = (pool?.players ?? []).map((x) => x?.player?.id).filter(Number.isSafeInteger);
  const ids = [...new Set([...rostered, ...pooled])];
  return { players: await readGameLogs(cfg, request, ids), rostered: rostered.size };
}

// History is optional. A failure here is reported without hiding the league.
async function updateHistory(history, data, cfg, request, now) {
  const { league } = data;
  if (league.scoring !== 'H2H_POINTS') {
    league.historyError = 'Forecast history supports H2H points leagues only.';
    return;
  }
  try {
    history.calibration.settle(data.raw, cfg);
    history.record(data, now);
    const rows = history.pending(cfg, now);
    if (rows.length) {
      const filter = {
        players: {
          filterIds: { value: [...new Set(rows.map((r) => r.player))] },
          // At most this many games fit in the 21 days a result stays pending.
          filterStatsForTopScoringPeriodIds: { value: 21 },
        },
      };
      history.settle(cfg, rows, await readESPN(cfg, request, ['kona_player_info'], { filter }));
    }
  } catch (e) {
    if (!(e instanceof SyncError)) console.error('Forecast history failed:', e.message);
    league.historyError = e instanceof SyncError ? e.message : 'Forecast history was not updated.';
  }
  try {
    league.accuracy = history.report(cfg);
  } catch {
    league.historyError ??= 'Forecast history could not be read.';
  }
}

// Keep the roster available when a secondary ESPN view fails. Never pair an
// earlier pool with a new roster, or let the browser control an upstream URL.
export async function fetchDashboard(
  input,
  request = fetch,
  now = new Date(),
  history = null,
  injuryModel = null,
) {
  const cfg = validateConfig(input);
  const raw = await readESPN(cfg, request, leagueViews);
  const league = normalizeLeague(raw, cfg);
  league.dailyLimit = raw.settings.acquisitionSettings?.matchupLimitPerScoringPeriod === true;
  try {
    const [pool, schedule] = await Promise.all([
      readESPN(cfg, request, ['kona_player_info'], { filter: poolFilter }).catch((e) => {
        league.poolError = e instanceof SyncError ? e.message : 'Player pool unavailable.';
        return null;
      }),
      readESPN(cfg, request, ['proTeamSchedules_wl'], { schedule: true }),
    ]);
    const complete = Array.isArray(pool?.players);
    if (!complete) league.poolError ??= 'Player pool unavailable.';
    // Keep the matchup and lineup accessible even when waiver data is missing.
    try {
      league.board = buildBoard(raw, league, complete ? pool : { players: [] }, schedule, now);
    } catch (e) {
      league.boardError = e instanceof SyncError ? e.message : 'Planner unavailable.';
    }
    let injuries = null;
    if (complete && injuryModel && league.scoring === 'H2H_POINTS') {
      const people = currentPlayers(raw, pool, cfg.season);
      const model = await injuryModel(cfg, request, [...people.keys()], now);
      if (model) injuries = injuryLines(model, people);
      if (league.board) attachVariation(league.board, model, league.scoringPeriod);
      if (league.board)
        for (const p of [
          ...league.board.roster,
          ...(league.board.opponent?.roster ?? []),
          ...league.board.candidates,
        ]) {
          const line = injuries?.get(p.id);
          if (line) p.lines.injuries = line;
        }
    }
    if (history && !complete)
      league.historyError = 'Player pool unavailable. Forecast recording skipped.';
    if (history && complete)
      await updateHistory(history, { raw, league, pool, schedule, injuries }, cfg, request, now);
  } catch (e) {
    league.boardError =
      e instanceof SyncError
        ? e.message
        : 'Player pool or NBA schedule unavailable. The next sync will retry.';
  }
  return league;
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
