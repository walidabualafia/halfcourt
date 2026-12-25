import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeLeague } from '../espn/league.js';
import { buildBoard } from '../espn/board.js';
import { planTeam, compare, restriction } from '../ui/waivers.js';
import { outlook, afterPickup } from '../ui/matchup.js';

const cfg = { teamId: 1, leagueId: 42, season: 2027 };
const start = Date.parse('2026-12-17T18:00:00Z'); // Thursday
const game = Date.parse('2026-12-17T23:00:00Z');
const hour = 3600000;
function fixture() {
  const player = (id, team, fp, eligibleSlots = [0, 11]) => ({
    id,
    fullName: 'Player ' + id,
    proTeamId: team,
    eligibleSlots,
    injuryStatus: 'ACTIVE',
    stats: [
      {
        statSourceId: 0,
        statSplitTypeId: 0,
        seasonId: 2027,
        appliedAverage: fp,
        stats: { 42: 10 },
      },
    ],
  });
  const entry = (p, lineupSlotId) => ({ lineupSlotId, playerPoolEntry: { player: p } });
  const teams = [
    {
      id: 1,
      name: 'Home',
      transactionCounter: { matchupAcquisitionTotals: { 8: 2 } },
      roster: {
        entries: [
          entry(player(1, 1, 25), 0),
          entry(player(2, 2, 15), 11),
          entry(player(3, 3, 40), 12),
        ],
      },
    },
    {
      id: 2,
      name: 'Away',
      transactionCounter: { matchupAcquisitionTotals: { 8: 1 } },
      roster: { entries: [entry(player(4, 2, 30), 11)] },
    },
  ];
  const raw = {
    id: 42,
    seasonId: 2027,
    scoringPeriodId: 50,
    status: { currentMatchupPeriod: 8 },
    settings: {
      scoringSettings: { scoringType: 'H2H_POINTS' },
      rosterSettings: {
        lineupLocktimeType: 'INDIVIDUAL_GAME',
        lineupSlotCounts: { 0: 1, 11: 1, 12: 1 },
      },
      acquisitionSettings: { matchupAcquisitionLimit: 3 },
    },
    teams,
    schedule: [
      {
        matchupPeriodId: 8,
        home: {
          teamId: 2,
          totalPoints: 550,
          pointsByScoringPeriod: { 50: 0, 51: 0, 52: 0, 53: 0 },
        },
        away: { teamId: 1, totalPoints: 490 },
      },
    ],
  };
  const pool = { players: [{ status: 'FREEAGENT', player: player(5, 3, 60) }] };
  const games = [1, 2, 3].flatMap((team) =>
    [0, 1, 3, 4, 6, 9].map((day) => ({
      date: game + day * 24 * hour + (team - 1) * hour,
      scoringPeriodId: 50 + day,
      homeProTeamId: team,
      awayProTeamId: team + 10,
    })),
  );
  const schedule = { settings: { proTeams: [{ proGamesByScoringPeriod: { 1: games } }] } };
  function build() {
    const league = normalizeLeague(raw, cfg);
    league.board = buildBoard(raw, league, pool, schedule, new Date(start));
    return league;
  }
  return { build, raw, games, pool };
}
const options = {
  key: 'fp',
  span: 'season',
  now: start,
  last: 3,
  first: 0,
  drop: 2,
  status: 'FREEAGENT',
};

test('matchup follows ESPN scoring IDs across a long period, with a labelled fallback', () => {
  const { raw, build } = fixture();
  const side = raw.schedule[0].home;
  assert.deepEqual(build().board.end, { date: '2026-12-20', estimated: false });
  side.pointsByScoringPeriod[60] = 0;
  assert.deepEqual(build().board.end, { date: '2026-12-27', estimated: false });
  assert.equal(build().board.dates[10], build().board.end.date);
  assert.equal(build().board.dates.length, 31);
  side.pointsByScoringPeriod = { 50: 0 };
  assert.deepEqual(build().board.end, { date: '2026-12-20', estimated: true });
  raw.schedule.push({ matchupPeriodId: 9, home: { pointsByScoringPeriod: { 61: 0 } } });
  assert.deepEqual(build().board.end, { date: '2026-12-27', estimated: false });
});

test('optimized home and away lineups combine only remaining production with the current score', () => {
  const league = fixture().build();
  const result = outlook(league, options);
  assert.equal(result.mine.score, 490);
  assert.equal(result.mine.adds, 1);
  assert.equal(result.rival.adds, 2);
  assert.equal(result.mine.plan.starts, 6);
  assert.equal(result.mine.plan.games, 9);
  assert.equal(result.mine.total, 685);
  assert.equal(result.rival.total, 640);
  assert.equal(result.margin, 45);
  assert.equal(result.mine.plan.days[0].gain, 25);
  assert.deepEqual(result.mine.plan.days[0].starters.map((p) => p.id).sort(), [1, 3]);
  assert.equal(outlook(league, { ...options, last: 0 }).margin, -25);
});

test('lock an active position even when the starter is out, keep tipped bench players on the bench', () => {
  const league = fixture().build();
  const b = league.board;
  b.roster[0].injury = 'OUT';
  const now = game + 1;
  let result = outlook(league, { ...options, now });
  const day = result.mine.plan.days[0];
  assert.equal(day.slots[0].id, 1);
  assert.equal(day.slots[1].id, 3);
  assert.equal(day.points, 40);
  assert.equal(day.gain, 25);
  assert.equal(result.margin, null);
  assert.equal(compare(b, { ...options, now, last: 0 }).rows[0].net, 20);
  b.roster[2].lineupLocked = true;
  assert.equal(planTeam(b, b.roster, { ...options, now }).days[0].points, 15);
  assert.equal(planTeam(b, b.roster, { ...options, now }).days[1].points, 55);
  assert.match(compare(b, { ...options, now, drop: 1 }).blocked, /locked/);
  assert.equal(compare(b, { ...options, now: game + 3 * hour }).rows.length, 0);
});

test('first-game locks freeze unstarted starters and block same-day swaps only', () => {
  const b = fixture().build().board;
  b.lineupLock = 'FIRSTGAME_SCORINGPERIOD';
  const opts = { ...options, now: game };
  assert.equal(planTeam(b, b.roster, opts).days[0].points, 15);
  assert.match(restriction(b, opts), /first game/);
  assert.equal(compare(b, { ...opts, first: 1 }).rows.length, 1);
});

test('no claims today, no adds after cap, no unlocked recommendations for injured players', () => {
  const b = fixture().build().board;
  assert.match(restriction(b, { ...options, status: 'WAIVERS' }), /claim/);
  b.used = 3;
  assert.match(compare(b, options).blocked, /No adds/);
  assert.equal(compare(b, options).rows.length, 0);
  assert.equal(compare(b, { ...options, first: 4, last: 5 }).rows.length, 1);
  b.dailyLimit = true;
  assert.equal(compare(b, options).rows.length, 1);
  b.candidates[0].injury = 'OUT';
  assert.equal(compare(b, options).rows.length, 0);
});

test('no manufactured final margin with a bye, a missing rate or category scoring', () => {
  const { raw, build } = fixture();
  const league = build();
  league.board.roster[0].lines = {};
  assert.equal(outlook(league, options).margin, null);
  league.scoring = 'H2H_CATEGORY';
  assert.equal(outlook(league, options).margin, null);
  raw.schedule[0].home = null;
  assert.equal(outlook(build(), options).rival, null);
});

test('the same pickup can lose points this matchup but win in a rolling week', () => {
  const b = fixture().build().board;
  b.slots = [11];
  b.roster = [b.roster[1]];
  b.roster[0].lines.season.fp = 22;
  b.roster[0].days = [false, false, true, true, false, true, false, false];
  const p = b.candidates[0];
  p.lines.season.fp = 30;
  p.days = [false, true, false, false, true, false, true, true];
  const q = structuredClone(p);
  q.id = 6;
  q.lines.season.fp = 27;
  q.days = [false, true, false, true, false, true, false, false];
  b.candidates.push(q);
  const order = (last) =>
    compare(b, { ...options, first: 1, last }).rows.map((r) => [r.player.id, r.net]);
  assert.deepEqual(order(7), [
    [5, 54],
    [6, 15],
  ]);
  assert.deepEqual(order(3), [
    [6, 10],
    [5, -14],
  ]);
});

test('preserve flex for a later tip, ignore a locked bench game in the live score', () => {
  const { build } = fixture();
  const league = build();
  const b = league.board;
  const day = outlook(league, options).mine.plan.days[0];
  assert.deepEqual(
    day.slots.map((p) => p.id),
    [1, 3],
  );
  b.roster[2].tip = game - hour;
  const after = outlook(league, { ...options, now: game - hour });
  assert.equal(after.live, false);
  assert.equal(after.mine.plan.days[0].points, 40);
  assert.equal(after.mine.plan.days[0].slots[1].id, 2);
});

test('an official game stays locked and contributes no new points', () => {
  const { build, games } = fixture();
  games[0].statsOfficial = true;
  const result = outlook(build(), { ...options, now: game + 1 });
  assert.equal(result.live, false);
  assert.equal(result.mine.plan.days[0].points, 40);
  assert.equal(result.mine.plan.days[0].slots[0].id, 1);
  assert.equal(result.mine.total, 660);
});

test('waiver impact applies only the net change and never crosses matchup boundaries', () => {
  const end = { date: '2026-12-20', estimated: false };
  assert.match(afterPickup(-18, 26, end, end.date, end.date), /deficit → a lead of 8 FP/);
  assert.match(afterPickup(-18, 10, end, end.date, end.date), /deficit of 8 FP/);
  assert.match(afterPickup(-18, 18, end, end.date, end.date), /a tie/);
  assert.equal(afterPickup(null, 26, end, end.date, end.date), '');
  assert.equal(afterPickup(-18, 26, end, end.date, '2026-12-21'), '');
  assert.equal(afterPickup(-18, 26, end, '2026-12-19', '2026-12-19'), '');
});

test('trade partners include other managers beyond this matchup and exclude IR and owner fields', () => {
  const { raw, build } = fixture();
  const third = structuredClone(raw.teams[1]);
  third.id = 3;
  third.owners = ['private-marker'];
  third.isTransactionLocked = true;
  third.roster.entries[0].playerPoolEntry.player.id = 8;
  const injured = structuredClone(third.roster.entries[0]);
  injured.lineupSlotId = 13;
  injured.playerPoolEntry.player.id = 9;
  third.roster.entries.push(injured);
  raw.teams.push(third);
  const b = build().board;
  assert.equal(b.capacity, 3);
  assert.deepEqual(
    b.tradePartners.map((t) => t.id),
    [2, 3],
  );
  assert.equal(b.tradePartners[1].locked, true);
  assert.deepEqual(
    b.tradePartners[1].roster.map((p) => p.id),
    [8],
  );
  assert.doesNotMatch(JSON.stringify(b.tradePartners), /private-marker|playerPoolEntry/);
});
