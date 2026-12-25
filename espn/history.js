import { createCalibration } from './calibration.js';
import { createDecisions } from './decisions.js';
import { DatabaseSync } from 'node:sqlite';
import { nba, slot, SyncError } from './league.js';
import { statLines } from './board.js';

const minute = 60000;
const hour = 60 * minute;
const day = 24 * hour;
const version = 1;
export const methods = [
  { key: 'season', label: 'Season average' },
  { key: '7', label: 'Last 7 days' },
  { key: '15', label: 'Last 15 days' },
  { key: '30', label: 'Last 30 days' },
  { key: 'espn', label: 'ESPN season projection' },
  { key: 'injuries', label: 'Season + injuries' },
];

// Times are epoch milliseconds. A game ID is unique across seasons. Results
// depend on league scoring, so forecasts and results are kept per league.
const schema = `
  CREATE TABLE players (id INTEGER PRIMARY KEY, name TEXT NOT NULL);
  CREATE TABLE games (
    id INTEGER PRIMARY KEY, season INTEGER NOT NULL, period INTEGER NOT NULL,
    start INTEGER NOT NULL, home INTEGER NOT NULL, away INTEGER NOT NULL,
    official INTEGER NOT NULL
  );
  CREATE TABLE status (
    league INTEGER, player INTEGER, at INTEGER, nba TEXT, injury TEXT,
    team INTEGER, slot TEXT, PRIMARY KEY (league, player, at)
  ) WITHOUT ROWID;
  CREATE TABLE forecasts (
    league INTEGER, game INTEGER, player INTEGER, method TEXT, at INTEGER NOT NULL,
    injury TEXT NOT NULL, fp REAL NOT NULL, minutes REAL,
    PRIMARY KEY (league, game, player, method)
  ) WITHOUT ROWID;
  CREATE TABLE results (
    league INTEGER, game INTEGER, player INTEGER, played INTEGER NOT NULL,
    fp REAL, minutes REAL, PRIMARY KEY (league, game, player)
  ) WITHOUT ROWID;
  PRAGMA user_version = ${version};
`;

const text = (v) => (typeof v === 'string' ? v.trim().slice(0, 120) : '');

// Rostered players first, then the free-agent pool. Only listed fields are kept.
function everyone(raw, pool) {
  const found = new Map();
  const add = (p, extra) => {
    if (!Number.isSafeInteger(p?.id) || p.id <= 0 || !text(p.fullName) || found.has(p.id)) return;
    found.set(p.id, { p, injury: text(p.injuryStatus) || 'UNKNOWN', ...extra });
  };
  for (const team of raw.teams)
    for (const e of team.roster?.entries ?? [])
      add(e.playerPoolEntry?.player ?? e.player, { team: team.id, slot: slot(e.lineupSlotId) });
  for (const item of pool.players) add(item?.player, { team: null, slot: null });
  return [...found.values()];
}

function scheduled(schedule) {
  const games = new Map();
  for (const team of schedule.settings.proTeams)
    for (const list of Object.values(team.proGamesByScoringPeriod ?? {}))
      for (const g of list)
        if (
          [g.id, g.date, g.scoringPeriodId, g.homeProTeamId, g.awayProTeamId].every(
            Number.isInteger,
          )
        )
          games.set(g.id, g);
  return [...games.values()];
}

export function openHistory(file) {
  const db = new DatabaseSync(file);
  const found = db.prepare('PRAGMA user_version').get().user_version;
  if (found === 0) db.exec('BEGIN;' + schema + 'COMMIT;');
  else if (found !== version) {
    db.close();
    throw new Error('Unsupported history database version ' + found);
  }

  function transaction(work) {
    db.exec('BEGIN');
    try {
      work();
      db.exec('COMMIT');
    } catch (e) {
      db.exec('ROLLBACK');
      throw e;
    }
  }

  const calibration = createCalibration(db);
  const decisions = createDecisions(db, calibration);
  const savePlayer = db.prepare(
    'INSERT INTO players VALUES (?, ?) ON CONFLICT DO UPDATE SET name = excluded.name',
  );
  const saveGame = db.prepare(`INSERT INTO games VALUES (?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT DO UPDATE SET period = excluded.period, start = excluded.start,
      home = excluded.home, away = excluded.away, official = excluded.official`);
  const latest = db.prepare(`SELECT player, nba, injury, team, slot FROM status s
    WHERE league = ? AND at = (SELECT max(at) FROM status WHERE league = s.league AND player = s.player)`);
  const saveStatus = db.prepare('INSERT OR REPLACE INTO status VALUES (?, ?, ?, ?, ?, ?, ?)');
  const clearForecast = db.prepare('DELETE FROM forecasts WHERE league = ? AND game = ?');
  const saveForecast = db.prepare('INSERT INTO forecasts VALUES (?, ?, ?, ?, ?, ?, ?, ?)');
  // Allow time for final box scores. Missing lines stay pending until the cutoff.
  const unsettled = db.prepare(`WITH needed AS (
    SELECT league,player,game FROM forecasts WHERE league=?
    UNION SELECT d.league,s.player,s.game FROM decision_starts s
    JOIN decisions d ON d.id=s.decision WHERE d.league=?
    )
    SELECT f.player, f.game, g.period, g.season, g.start
    FROM needed f JOIN games g ON g.id = f.game
    LEFT JOIN results r ON r.league = f.league AND r.game = f.game AND r.player = f.player
    WHERE f.league = ? AND g.season = ? AND g.official = 1 AND r.game IS NULL
      AND g.start BETWEEN ? AND ? ORDER BY g.start, f.player`);
  const saveResult = db.prepare('INSERT INTO results VALUES (?, ?, ?, ?, ?, ?)');

  let offset = 0;
  return {
    decisions,
    calibration,
    // Replace forecasts for games starting in the next 36 hours. Once a game is
    // about to start its rows are never touched again. The extra minute covers
    // the time spent waiting for ESPN after `now` was taken.
    record({ raw, pool, schedule, injuries }, now) {
      const { id: league, seasonId: season } = raw;
      const at = now.getTime();
      const players = everyone(raw, pool);
      const games = scheduled(schedule);
      const known = new Map(latest.all(league).map((r) => [r.player, r]));
      transaction(() => {
        for (const { p, injury, team, slot } of players) {
          savePlayer.run(p.id, text(p.fullName));
          const row = { nba: nba[p.proTeamId] ?? '—', injury, team, slot };
          const old = known.get(p.id);
          if (!old || Object.keys(row).some((k) => row[k] !== old[k]))
            saveStatus.run(league, p.id, at, row.nba, injury, team, slot);
        }
        for (const g of games)
          saveGame.run(
            g.id,
            season,
            g.scoringPeriodId,
            g.date,
            g.homeProTeamId,
            g.awayProTeamId,
            Number(g.statsOfficial === true),
          );
        const measures = [{ key: 'fp' }];
        for (const g of games) {
          if (g.date <= at + minute || g.date > at + 36 * hour) continue;
          clearForecast.run(league, g.id);
          if (g.validForLocking === false || g.startTimeTBD === true) continue;
          for (const { p, injury } of players) {
            if (p.proTeamId !== g.homeProTeamId && p.proTeamId !== g.awayProTeamId) continue;
            const lines = statLines(p, season, measures);
            lines.espn = statLines(p, season, measures, 1).season;
            lines.injuries = injuries?.get(p.id);
            for (const { key } of methods)
              if (Number.isFinite(lines[key]?.fp))
                saveForecast.run(
                  league,
                  g.id,
                  p.id,
                  key,
                  at,
                  injury,
                  lines[key].fp,
                  lines[key].minutes ?? null,
                );
          }
        }
      });
    },

    // Player-games ready to score, oldest first. Batches keep the ESPN filter
    // header small. A longer backlog clears over the next syncs.
    pending({ leagueId, season }, now) {
      const at = now.getTime();
      const rows = unsettled.all(
        leagueId,
        leagueId,
        leagueId,
        season,
        at - 21 * day,
        at - 6 * hour,
      );
      // Rotate when missing lines would otherwise monopolize every request.
      const players = [...new Set(rows.map((r) => r.player))];
      if (players.length <= 400) return rows;
      offset %= players.length;
      const batch = new Set([...players.slice(offset), ...players.slice(0, offset)].slice(0, 400));
      offset += 400;
      return rows.filter((r) => batch.has(r.player));
    },

    settle({ leagueId }, rows, pool) {
      if (!Array.isArray(pool?.players)) throw new SyncError('ESPN did not return game results.');
      const byId = new Map(pool.players.map((x) => [x?.player?.id, x?.player]));
      transaction(() => {
        for (const { player, game, period, season } of rows) {
          const p = byId.get(player);
          if (!Array.isArray(p?.stats)) continue; // Retry until the 21-day cutoff.
          const line = p.stats.find(
            (s) =>
              s.statSplitTypeId === 5 &&
              s.statSourceId === 0 &&
              s.seasonId === season &&
              s.scoringPeriodId === period,
          );
          const minutes = line?.stats?.[40];
          if (
            !line?.stats ||
            !Number.isFinite(line.appliedTotal) ||
            (!(minutes > 0) && line.appliedTotal !== 0)
          )
            continue;
          if (minutes > 0) saveResult.run(leagueId, game, player, 1, line.appliedTotal, minutes);
          else saveResult.run(leagueId, game, player, 0, null, null);
        }
      });
    },

    // Every method is judged on the same player-games, so a method cannot look
    // better by having no forecast for the hard ones.
    report({ leagueId, season }) {
      const rows = db
        .prepare(
          `WITH shared AS (
            SELECT f.game, f.player FROM forecasts f JOIN games g ON g.id = f.game
            WHERE f.league = ? AND g.season = ?
            GROUP BY f.game, f.player HAVING count(*) = ?
          )
          SELECT f.method, count(*) n, avg(abs(f.fp - r.fp)) miss, avg(f.fp - r.fp) bias,
            avg(abs(f.minutes - r.minutes)) minutes
          FROM shared JOIN forecasts f USING (game, player)
          JOIN results r ON r.league = f.league AND r.game = f.game AND r.player = f.player
          WHERE f.league = ? AND r.played = 1 GROUP BY f.method`,
        )
        .all(leagueId, season, methods.length, leagueId);
      const totals = db
        .prepare(
          `SELECT min(f.at) since, count(DISTINCT f.game) games,
            (SELECT count(*) FROM results r JOIN games g ON g.id = r.game
             WHERE r.league = ? AND g.season = ? AND r.played = 0
               AND EXISTS (SELECT 1 FROM forecasts x WHERE x.league = r.league
                 AND x.game = r.game AND x.player = r.player)) sat
          FROM forecasts f JOIN games g ON g.id = f.game WHERE f.league = ? AND g.season = ?`,
        )
        .get(leagueId, season, leagueId, season);
      return {
        since: totals.since === null ? null : new Date(totals.since).toISOString(),
        games: totals.games,
        sat: totals.sat,
        scored: rows[0]?.n ?? 0,
        methods: methods
          .flatMap(({ key, label }) => {
            const r = rows.find((x) => x.method === key);
            return r ? [{ key, label, miss: r.miss, bias: r.bias, minutes: r.minutes }] : [];
          })
          .sort((a, b) => a.miss - b.miss),
      };
    },

    close: () => db.close(),
  };
}
