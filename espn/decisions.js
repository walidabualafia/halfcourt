import { randomUUID } from 'node:crypto';
import { recommend } from './recommend.js';

// Additive tables keep earlier forecast stores usable, including on rollback.
export function createDecisions(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS protected_players (
      league INTEGER, season INTEGER, team INTEGER, player INTEGER,
      PRIMARY KEY(league,season,team,player)
    ) WITHOUT ROWID;
    CREATE TABLE IF NOT EXISTS decisions (
      id INTEGER PRIMARY KEY, league INTEGER, season INTEGER, team INTEGER,
      day TEXT, at INTEGER, incoming INTEGER, outgoing INTEGER,
      addition TEXT, removal TEXT, expected REAL, finish TEXT,
      UNIQUE(league,season,team,day,incoming,outgoing)
    );
    CREATE TABLE IF NOT EXISTS decision_starts (
      decision INTEGER, game INTEGER, player INTEGER, sign INTEGER,
      PRIMARY KEY(decision,game,player)
    ) WITHOUT ROWID;
  `);
  const pins = db.prepare(
    'SELECT player FROM protected_players WHERE league=? AND season=? AND team=?',
  );
  const pin = db.prepare('INSERT OR IGNORE INTO protected_players VALUES(?,?,?,?)');
  const unpin = db.prepare(
    'DELETE FROM protected_players WHERE league=? AND season=? AND team=? AND player=?',
  );
  const save = db.prepare(`INSERT OR IGNORE INTO decisions
    (league,season,team,day,at,incoming,outgoing,addition,removal,expected,finish)
    VALUES(?,?,?,?,?,?,?,?,?,?,?)`);
  const leg = db.prepare('INSERT INTO decision_starts VALUES(?,?,?,?)');
  const recent = db.prepare(`SELECT d.day,d.at,d.addition,d.removal,d.finish,d.expected,
    count(s.game) AS starts, count(r.game) AS graded,
    CASE WHEN count(s.game)>0 AND count(s.game)=count(r.game)
      THEN round(sum(s.sign*coalesce(r.fp,0)),2) END AS actual
    FROM decisions d
    LEFT JOIN decision_starts s ON s.decision=d.id
    LEFT JOIN results r ON r.league=d.league AND r.game=s.game AND r.player=s.player
    WHERE d.league=? AND d.season=? AND d.team=?
    GROUP BY d.id ORDER BY d.at DESC,d.id ASC LIMIT 30`);
  const scopes = new WeakMap();
  const maxAge = 35 * 60000;
  function refresh(league, scope, now) {
    const b = league.board;
    const ids = pins.all(...scope).map((r) => r.player);
    if (b) for (const p of b.roster) p.protected = ids.includes(p.id);
    const report = recommend(league, now);
    // A day can contain different suggestions after an injury or new lock.
    // Keep the first forecast of each pair, never rewrite it with later news.
    for (const c of report.choices) {
      const result = save.run(
        ...scope,
        b.today,
        now,
        c.add,
        c.drop,
        c.name,
        c.dropName,
        c.net,
        report.end,
      );
      if (result.changes)
        for (const s of c.legs) leg.run(result.lastInsertRowid, s.game, s.player, s.sign);
      delete c.legs;
    }
    const expires = Math.min(
      scopes.get(league).synced + maxAge,
      ...[...(b?.roster ?? []), ...(b?.candidates ?? [])]
        .map((p) => p.tip)
        .concat(b?.firstTip)
        .filter((t) => t > now),
    );
    league.advice = {
      ...report,
      expires,
      protected: ids,
      revision: randomUUID(),
      history: recent.all(...scope),
    };
  }
  function apply(league, scope, now, change) {
    db.exec('BEGIN IMMEDIATE');
    try {
      if (change) (change.protect ? pin : unpin).run(...scope, change.player);
      refresh(league, scope, now);
      db.exec('COMMIT');
    } catch (err) {
      db.exec('ROLLBACK');
      // Fail closed if the protection list cannot be read.
      if (league.board) for (const p of league.board.roster) p.protected = true;
      league.advice = {
        reason: 'Local decision storage unavailable. Drop suggestions paused.',
        choices: [],
        history: [],
      };
      if (change) throw err;
    }
  }
  return {
    attach(league, cfg, now = Date.now()) {
      const scope = [cfg.leagueId, cfg.season, cfg.teamId];
      scopes.set(league, { scope, synced: now });
      apply(league, scope, now);
      return league;
    },
    change(league, data, now = Date.now()) {
      const { scope, synced } = scopes.get(league) ?? {};
      if (
        !scope ||
        now >= synced + maxAge ||
        !league.advice?.revision ||
        data?.revision !== league.advice.revision
      )
        return false;
      if (typeof data.protect !== 'boolean' || !Number.isSafeInteger(data.player)) return false;
      const mine = league.teams.find((t) => t.id === league.teamId);
      if (!mine?.roster?.some((p) => p.id === data.player)) return false;
      apply(league, scope, now, data);
      return true;
    },
  };
}
