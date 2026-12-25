import test from 'node:test';
import assert from 'node:assert/strict';
import { streamPlan, budgetFor } from '../ui/stream.js';

const now = Date.parse('2026-12-17T16:00Z');
const dates = ['2026-12-17', '2026-12-18', '2026-12-19', '2026-12-20'];
function player(id, rate, games, extra = {}) {
  return {
    id,
    name: 'Player ' + id,
    nba: 'ABC',
    status: 'FREEAGENT',
    slots: [11],
    current: 11,
    droppable: true,
    injury: 'ACTIVE',
    lines: { season: { fp: rate } },
    days: dates.map((_, i) => games.includes(i)),
    ...extra,
  };
}
function board() {
  return {
    dates,
    today: dates[0],
    end: { date: dates[2] },
    through: dates[3],
    slots: [11],
    measures: [{ key: 'fp' }],
    roster: [player(1, 20, [0])],
    openSpot: false,
    candidates: [player(2, 22, [1]), player(3, 23, [2])],
    used: 1,
    limit: 3,
  };
}
function plan(b, options = {}) {
  return streamPlan({ scoring: 'H2H_POINTS', board: b }, { now, budget: 2, ...options });
}
test('wait for a rostered start, stream into an empty day, then drop yesterday’s pickup', () => {
  const b = board(),
    copy = structuredClone(b),
    p = plan(b);
  assert.deepEqual(
    p.moves.map((m) => [m.date, m.id, m.dropId]),
    [
      [dates[1], 2, 1],
      [dates[2], 3, 2],
    ],
  );
  assert.deepEqual(
    p.days.map((d) => d.net),
    [0, 22, 23],
  );
  assert.deepEqual([p.holding, p.planned, p.net, p.extraStarts], [20, 65, 45, 2]);
  assert.deepEqual(b, copy);
  assert.equal(plan(b, { budget: 1 }).net, 23);
});

test('a single multi-game add beats two streams and ties conserve moves', () => {
  const b = board();
  b.candidates.push(player(4, 23, [1, 2]));
  const p = plan(b);
  assert.equal(p.net, 46);
  assert.deepEqual(
    p.moves.map((m) => m.id),
    [4],
  );
  assert.deepEqual(p.moves[0].starts, dates.slice(1, 3));
  b.candidates = [player(7, 55, [3])];
  assert.equal(plan(b).net, 0);
});

test('same-day pickups must fit together and never recycle an acquired player', () => {
  const b = board();
  b.roster = [player(1, 10, []), player(2, 12, [])];
  b.slots = [11, 11];
  b.candidates = [player(5, 30, [0, 2]), player(6, 20, [0]), player(7, 50, [1])];
  const p = plan(b, { budget: 2 });
  assert.equal(p.net, 110);
  assert.equal(p.moves[0].id, 5);
  b.candidates.pop();
  const both = plan(b);
  assert.equal(both.net, 80);
  assert.ok(both.moves.every((m) => m.starts[0] === dates[0]));
  b.slots = [11];
  const single = plan(b);
  assert.equal(single.net, 60);
  assert.equal(single.moves.length, 1);
  b.limit = 4;
  b.candidates = [player(5, 30, [0, 2]), player(7, 50, [1])];
  b.roster = [b.roster[0]];
  const repeat = plan(b, { budget: 3 });
  assert.equal(repeat.net, 80);
  assert.equal(repeat.moves.length, 2);
});

test('daily limits apply to each day, and multiple empty spots are used before any drop', () => {
  const b = board();
  Object.assign(b, {
    dailyLimit: true,
    limit: 1,
    slots: [11, 11, 11],
    openSpot: true,
    openSpots: 2,
  });
  b.candidates = [player(5, 30, [0]), player(6, 25, [0]), player(7, 15, [1])];
  assert.equal(budgetFor(b), null);
  const p = plan(b, { today: 1 });
  assert.equal(p.net, 45);
  assert.deepEqual(
    p.moves.map((m) => m.dropId),
    [null, null],
  );
  assert.equal(plan(b, { today: 0 }).net, 15);
  assert.match(plan(b, { today: 2 }).reason, /remaining/);
});

test('available adds, locks and incomplete input gate moves', () => {
  const b = board();
  assert.equal(budgetFor(b), 2);
  assert.match(plan(b, { budget: 3 }).reason, /budget/);
  assert.equal(budgetFor({ ...b, used: null }), null);
  assert.match(plan({ ...b, used: null }, { budget: 4 }).reason, /budget/);
  assert.equal(plan({ ...b, used: 3 }).moves.length, 0);
  for (const patch of [
    { weeklyLock: true },
    { transactionsLocked: true },
    { through: dates[1] },
    { end: null },
    { today: dates[1] },
  ])
    assert.equal(plan({ ...b, ...patch }).moves.length, 0);
  b.roster[0].lines.season.fp = null;
  assert.match(plan(b).reason, /missing/);
  assert.equal(
    streamPlan({ board: board(), scoring: 'H2H_CATEGORY' }, { now, budget: 2 }).moves.length,
    0,
  );
});

test('protections, blacklists, waiver claims, position limits and injuries survive every step', () => {
  const b = board();
  b.candidates.push(
    player(5, 100, [1, 2], { blacklisted: true }),
    player(6, 80, [1, 2], { status: 'WAIVERS' }),
    player(7, 75, [1, 2], { injury: 'OUT' }),
    player(8, 70, [1, 2], { position: 2 }),
  );
  b.positionLimits = { 2: 0 };
  assert.equal(plan(b).net, 45);
  b.candidates[0].droppable = false;
  assert.equal(plan(b).net, 23);
  b.roster[0].protected = true;
  assert.equal(plan(b).net, 0);
  b.roster[0].protected = false;
  b.roster[0].injury = 'OUT';
  assert.equal(plan(b).net, 0);
});

test('locks only block today and injury estimates use season fallbacks', () => {
  const b = board();
  b.candidates = [player(5, 45, [0, 1])];
  b.candidates[0].lines.injuries = { fp: 55 };
  assert.equal(plan(b, { span: 'injuries' }).net, 90);
  assert.equal(plan(b).net, 70);
  b.firstTip = now - 1;
  b.lineupLock = 'FIRSTGAME';
  assert.equal(plan(b).net, 45);
  b.lineupLock = 'INDIVIDUAL_GAME';
  b.candidates[0].tip = now - 1;
  assert.equal(plan(b).net, 45);
  b.candidates[0].tip = now + 1;
  b.roster[0].rosterLocked = true;
  assert.equal(plan(b).net, 45);
});

test('long windows include early starts, then hold the final roster and flag future losses', () => {
  const b = board();
  b.dates = Array.from({ length: 30 }, (_, i) =>
    new Date(Date.UTC(2026, 11, 17 + i)).toISOString().slice(0, 10),
  );
  b.through = b.dates[29];
  for (const i of [4, 8, 11, 25]) b.roster[0].days[i] = true;
  b.candidates[1].days[19] = true;
  const p = plan(b);
  assert.deepEqual([p.net, p.fortnight, p.month], [45, -15, -12]);
  b.through = b.dates[15];
  assert.equal(plan(b).month, null);
});
