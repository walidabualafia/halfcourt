import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { createSimulation } from '../ui/simulation.js';
import { planTeam } from '../ui/waivers.js';
import { streamPlan } from '../ui/stream.js';
import { attachVariation } from '../espn/calibration.js';
import { openHistory } from '../espn/history.js';
import { createInjuryModel, fetchDashboard } from '../espn/sync.js';

const cfg = { teamId: 1, leagueId: 42, season: 2027 };
const now = Date.parse('2026-12-17T16:00:00Z');
const dates = ['2026-12-17', '2026-12-18', '2026-12-19'];
function player(id, rate, errors = [0]) {
  return {
    id,
    name: 'Player ' + id,
    nba: 'ABC',
    current: 11,
    slots: [11],
    positions: ['PG'],
    droppable: true,
    injury: 'ACTIVE',
    days: [true, false, false],
    gameIds: [100 + id, null, null],
    lines: { season: { fp: rate } },
    errors,
    status: 'FREEAGENT',
  };
}
function fixture() {
  const board = {
    today: dates[0],
    dates,
    end: { date: dates[2] },
    through: dates[2],
    roster: [player(1, 20)],
    slots: [11],
    measures: [{ key: 'fp' }],
    limit: 2,
    used: 1,
    openSpot: false,
    poolErrors: [-2, 2],
    opponent: { id: 2, roster: [player(2, 20)] },
    candidates: [],
  };
  return {
    board,
    scoring: 'H2H_POINTS',
    teamId: 1,
    period: 8,
    teams: [
      { id: 1, name: 'Our team' },
      { id: 2, name: 'Rival' },
    ],
    matchups: [{ home: { teamId: 2, score: 100 }, away: { teamId: 1, score: 100 } }],
  };
}
test('10,000 paired trials preserve ties, home/away, repeated runs and identical lineups', () => {
  const league = fixture();
  const first = createSimulation(league, now).report;
  assert.deepEqual([first.trials, first.win, first.tie, first.loss], [10000, 0, 1, 0]);
  assert.deepEqual(first.mine, { low: 120, high: 120, mean: 120 });
  league.board.roster[0].errors = [-10, 10];
  const sim = createSimulation(league, now);
  assert.ok(Math.abs(sim.report.win - 0.5) < 0.025);
  assert.deepEqual(sim.report, createSimulation(league, now).report);
  assert.deepEqual([sim.report.mine.low, sim.report.mine.high], [110, 130]);
  assert.equal(
    sim.report.win,
    sim.evaluate(
      planTeam(league.board, league.board.roster, { key: 'fp', span: 'season', now, last: 2 }).days,
    ),
  );
  assert.equal(sim.report.win + sim.report.loss + sim.report.tie, 1);
  league.matchups[0].home.score = 130;
  assert.equal(createSimulation(league, now).report.win, 0);
});

test('uncertain next starts affect both sides, subsequent games remain available', () => {
  const l = fixture();
  l.board.roster[0].injury = 'QUESTIONABLE';
  l.board.roster[0].days[2] = true;
  l.matchups[0].home.score = 110;
  let s = createSimulation(l, now).report;
  assert.deepEqual([s.swings[0].plays, s.swings[0].sits, s.swings[0].ours], [1, 0, true]);
  assert.ok(Math.abs(s.win - 0.5) < 0.025);
  assert.equal(s.mine.low, 120);
  assert.equal(s.mine.high, 140);
  l.board.roster[0].injury = 'ACTIVE';
  l.board.opponent.roster[0].injury = 'DOUBTFUL';
  l.matchups[0].home.score = 125;
  s = createSimulation(l, now).report;
  assert.deepEqual([s.swings[0].plays, s.swings[0].sits, s.swings[0].ours], [0, 1, false]);
  assert.ok(Math.abs(s.win - 0.75) < 0.025);
  assert.equal(s.target, 5);
  assert.equal(s.finalStarts, 1);
});

test('no simulated odds for live, incomplete or unsupported matchups', () => {
  for (const change of [
    (l) => (l.board.roster[0].tip = now - 1),
    (l) => (l.board.opponent.roster[0].tip = now),
    (l) => (l.board.roster[0].lines = {}),
    (l) => (l.matchups[0].home.score = null),
    (l) => (l.board.opponent = null),
    (l) => (l.board.opponent.id = 9),
    (l) => (l.board.weeklyLock = true),
    (l) => (l.board.poolErrors = []),
    (l) => (l.board.through = dates[0]),
    (l) => (l.scoring = 'H2H_CATEGORY'),
    (l) => (l.board.today = dates[1]),
    (l) => {
      l.board.roster[0].injury = 'OUT';
      l.board.opponent.roster[0].injury = 'OUT';
    },
  ]) {
    const l = fixture();
    change(l);
    const { report } = createSimulation(l, now);
    assert.ok(report.reason, String(change));
    assert.equal(report.win, undefined);
  }
});

test('opponent tip expires the forecast even if our lineup has no starts that day', (t) => {
  const h = openHistory(':memory:');
  t.after(() => h.close());
  const l = fixture();
  l.board.roster[0].days = [false, true, false];
  l.board.opponent.roster[0].tip = now + 120000;
  h.decisions.attach(l, cfg, now);
  assert.equal(l.advice.expires, now + 120000);
  assert.equal(l.simulation.finalStarts, 0);
});

test('past appearances only, last 30 centered, pooled fallback for sparse players', () => {
  const b = fixture().board;
  delete b.roster[0].errors;
  delete b.opponent.roster[0].errors;
  const games = Array.from({ length: 34 }, (_, i) => ({ period: i + 1, fp: i + 1 }));
  games.push({ period: 35, fp: 9999 });
  attachVariation(b, { find: (id) => ({ games: id === 1 ? games : games.slice(0, 4) }) }, 35);
  assert.equal(b.roster[0].errors.length, 30);
  assert.equal(b.roster[0].errors[0], -14.5);
  assert.equal(b.roster[0].errors.at(-1), 14.5);
  assert.equal(b.opponent.roster[0].errors, undefined);
  assert.equal(createSimulation({ ...fixture(), board: b }, now).report.pooled, 1);
});

test('risk-aware pickups and streaming can prefer upside when trailing and certainty when ahead', (t) => {
  const h = openHistory(':memory:');
  t.after(() => h.close());
  const l = fixture();
  l.matchups[0].home.score = 115;
  l.board.candidates = [player(3, 30), player(4, 27, [-15, 15])];
  h.decisions.attach(l, cfg, now);
  assert.equal(l.advice.choices[0].add, 4);
  assert.equal(l.advice.choices[1].win, 0);
  const run = (objective) => streamPlan(l, { now, budget: 1, objective });
  assert.equal(run('points').moves[0].id, 3);
  const plan = run('win');
  assert.equal(plan.moves[0].id, 4);
  assert.equal(plan.win, l.advice.choices[0].win);
  assert.equal(plan.baseline, 0);
  l.matchups[0].home.score = 105;
  h.decisions.attach(l, cfg, now);
  assert.equal(l.advice.choices[0].add, 3);
  assert.equal(run('win').win, 1);
  l.matchups[0].home.score = 95;
  h.decisions.attach(l, cfg, now);
  assert.equal(run('win').moves.length, 0, 'keep the add when already winning every trial');
});

test('calibration freezes one forecast, ignores unfinished games and grades the correct side across restarts', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'halfcourt-sim-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, 'history.sqlite');
  let h = openHistory(file);
  const scope = [42, 2027, 1];
  const l = fixture();
  const record = (win) => h.calibration.record(scope, l, { win }, now);
  assert.equal(record(0.75).pending, 1);
  assert.equal(record(0.1).pending, 1);
  h.close();
  h = openHistory(file);
  t.after(() => h.close());
  const game = { matchupPeriodId: 8, home: { teamId: 2 }, away: { teamId: 1 }, winner: 'AWAY' };
  const settle = (period, winner) =>
    h.calibration.settle(
      { status: { currentMatchupPeriod: period }, schedule: [{ ...game, winner }] },
      cfg,
    );
  settle(8, 'HOME');
  settle(9, 'UNDECIDED');
  assert.equal(record(0.95).graded, 0);
  settle(9, 'AWAY');
  settle(9, 'AWAY');
  const graded = record(0.1);
  assert.equal(graded.graded, 1);
  assert.equal(graded.brier, 0.0625);
  assert.equal(graded.bins[0].expected, 0.75);
  assert.equal(graded.bins[0].observed, 1);
  assert.equal(h.calibration.record([42, 2027, 2], l, {}, now).graded, 0);
  assert.equal(h.calibration.record([42, 2028, 1], l, {}, now).graded, 0);
  game.home.totalPoints = game.away.totalPoints = 100;
  settle(9, 'AWAY');
  assert.equal(record(0.5).brier, 0.5625);
  settle(9, 'TIE');
  assert.equal(record(0.5).brier, 0.5625);
});

test('ESPN sync shares cached historical logs and keeps hold odds independent of local preferences', async (t) => {
  const h = openHistory(':memory:');
  t.after(() => h.close());
  const model = createInjuryModel();
  const player = (id) => ({
    id,
    proTeamId: id,
    defaultPositionId: 1,
    eligibleSlots: [0, 11],
    fullName: 'Name ' + id,
    injuryStatus: 'ACTIVE',
    stats: [
      {
        statSourceId: 0,
        statSplitTypeId: 0,
        seasonId: 2027,
        appliedAverage: id === 3 ? 35 : 28,
        stats: { 42: 10 },
        averageStats: { 40: 30 },
      },
    ],
  });
  const teams = [1, 2].map((id) => ({
    id,
    name: 'Team ' + id,
    roster: { entries: [{ lineupSlotId: 11, playerPoolEntry: { player: player(id) } }] },
  }));
  const raw = {
    id: 42,
    seasonId: 2027,
    scoringPeriodId: 20,
    status: { currentMatchupPeriod: 8 },
    teams,
    settings: {
      scoringSettings: { scoringType: 'H2H_POINTS' },
      rosterSettings: { lineupSlotCounts: { 11: 1, 12: 0 } },
    },
    schedule: [
      {
        matchupPeriodId: 8,
        home: { teamId: 1, totalPoints: 100, pointsByScoringPeriod: { 20: 0, 21: 0, 22: 0 } },
        away: { teamId: 2, totalPoints: 104 },
      },
    ],
  };
  const games = [1, 2, 3].flatMap((id) =>
    [0, 2].map((i) => ({
      id: id * 10 + i,
      scoringPeriodId: 20 + i,
      date: now + 21600000 + i * 86400000,
      homeProTeamId: id,
      awayProTeamId: id + 10,
    })),
  );
  let reads = 0;
  const request = async (url, { headers, method }) => {
    assert.equal(method, 'GET');
    const view = url.searchParams.get('view');
    if (view === 'mTeam') return Response.json(raw);
    if (view === 'proTeamSchedules_wl')
      return Response.json({ settings: { proTeams: [{ proGamesByScoringPeriod: { 1: games } }] } });
    const filter = JSON.parse(headers['X-Fantasy-Filter']).players;
    if (!filter.filterIds)
      return Response.json({ players: [{ player: player(3), status: 'FREEAGENT' }] });
    reads++;
    return Response.json({
      players: [1, 2, 3].map((id) => ({
        player: {
          ...player(id),
          stats: Array.from({ length: 10 }, (_, i) => ({
            seasonId: 2027,
            statSourceId: 0,
            statSplitTypeId: 5,
            scoringPeriodId: i + 1,
            proTeamId: id,
            stats: { 40: 30 },
            appliedTotal: 20 + i * 2,
          })),
        },
      })),
    });
  };
  for (let i = 0; i < 2; i++) {
    const time = now + i * 60000;
    const l = await fetchDashboard(cfg, request, new Date(time), h, model);
    h.decisions.attach(l, cfg, time);
    assert.equal(l.simulation.trials, 10000);
    const baseline = l.simulation.win;
    assert.equal(l.calibration.pending, 1);
    if (!i) assert.equal(l.advice.choices.length, 1);
    h.decisions.change(l, { player: 3, blacklist: true, revision: l.advice.revision }, time);
    assert.equal(l.advice.choices.length, 0);
    assert.equal(l.simulation.win, baseline);
  }
  assert.equal(reads, 1);
});
