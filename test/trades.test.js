import test from 'node:test';
import assert from 'node:assert/strict';
import { analyzeTrade, discoverTrades, tradeState } from '../ui/trades.js';

const now = Date.parse('2026-12-17T16:00:00Z');
const dates = Array.from({ length: 31 }, (_, i) =>
  new Date(now + i * 86400000).toISOString().slice(0, 10),
);
function player(id, rate, slot = 0) {
  return {
    id,
    name: 'Player ' + id,
    slots: [slot],
    position: slot + 1,
    positions: [slot === 0 ? 'PG' : 'C'],
    injury: 'ACTIVE',
    droppable: true,
    days: dates.map(() => true),
    lines: { season: { fp: rate } },
  };
}
function fixture() {
  const roster = [player(1, 30), player(2, 25), player(3, 10, 4)];
  const partner = { id: 2, roster: [player(4, 35, 4), player(5, 23, 4), player(6, 12)] };
  return {
    teamId: 1,
    teams: [
      { id: 1, name: 'Mine' },
      { id: 2, name: 'Other' },
    ],
    scoring: 'H2H_POINTS',
    advice: { revision: 'r', expires: now + 20000, protected: [], blacklist: [] },
    board: {
      dates,
      today: dates[0],
      through: dates[30],
      end: { date: dates[4] },
      capacity: 3,
      slots: [0, 4],
      limit: 3,
      used: 1,
      roster,
      tradePartners: [partner],
      candidates: [{ ...player(7, 32), status: 'FREEAGENT' }],
    },
  };
}
const trade = (l, send = [2], receive = [5]) =>
  analyzeTrade(l, { partnerId: 2, send, receive }, now);

test('trade value comes from usable starts on both sides, beginning tomorrow ET', () => {
  const l = fixture();
  const copy = structuredClone(l);
  const { mine, theirs } = trade(l);
  assert.deepEqual(mine.points, [1200, 1590]);
  assert.deepEqual(theirs.points, [1410, 1800]);
  assert.equal(mine.week, 91);
  assert.deepEqual(mine.fit.crowded, { role: 'PG', bench: 30 });
  assert.deepEqual(mine.fit.lowest, { role: 'C', rate: 10 });
  assert.deepEqual(theirs.fit.crowded, { role: 'C', bench: 30 });
  assert.equal(theirs.net, 390);
  assert.equal(mine.incoming[0].previous, 0);
  assert.equal(mine.incoming[0].starts, 30);
  assert.equal(theirs.incoming[0].previous, 0);
  assert.equal(theirs.incoming[0].games, 30);
  assert.deepEqual(l, copy);
  l.board.tradePartners[0].roster[1].days[30] = false;
  assert.equal(trade(l).mine.net, 377);
  l.board.through = dates[20];
  assert.equal(tradeState(l, now).days, 7);
  assert.equal(trade(l).mine.net, 91);
});

test('unequal offers include the best legal drop and isolate any optional pickup', () => {
  const l = fixture();
  const { mine, theirs } = trade(l, [2, 3], [5]);
  assert.equal(mine.open, 1);
  assert.equal(mine.fill.name, 'Player 7');
  assert.equal(mine.fill.net, 60);
  assert.equal(mine.net, 390);
  assert.equal(theirs.drop, 'Player 6');
  assert.equal(theirs.open, 0);
  assert.equal(theirs.net, 390);
  const partner = l.board.tradePartners[0];
  partner.roster[2].droppable = false;
  assert.equal(trade(l, [2, 3], [5]).theirs.drop, 'Player 4');
  partner.roster[0].rosterLocked = true;
  assert.match(trade(l, [2, 3], [5]).reason, /eligible drops/);
  partner.roster.pop();
  assert.equal(trade(l, [2, 3], [5]).theirs.drop, undefined);
  l.board.used = 3;
  assert.equal(trade(l, [2, 3], [5]).mine.fill, null);
  l.board.used = 1;
  l.board.candidates[0].status = 'WAIVERS';
  assert.equal(trade(l, [2, 3], [5]).mine.fill, null);
  l.board.candidates[0].status = 'FREEAGENT';
  l.advice.blacklist.push({ id: 7 });
  assert.equal(trade(l, [2, 3], [5]).mine.fill, null);
});

test('supports both directions, even packages, protected drops and position limits', () => {
  const l = fixture();
  for (const [give, get] of [
    [[2], [5, 6]],
    [
      [2, 3],
      [5, 6],
    ],
    [
      [1, 2, 3],
      [4, 5],
    ],
    [
      [1, 2],
      [4, 5, 6],
    ],
  ]) {
    assert.ok(trade(l, give, get).mine);
  }
  l.advice.protected = [1, 3];
  assert.match(trade(l, [2], [5, 6]).reason, /eligible drops/);
  l.advice.protected = [];
  l.board.positionLimits = { 5: 1 };
  assert.match(trade(l).reason, /caps/);
  l.board.positionLimits = { 1: 1 };
  assert.equal(trade(l, [2, 3], [5]).theirs.drop, 'Player 6');
  assert.equal(trade(l, [2, 3], [5]).mine.fill, null);
});

test('invalid offers, stale snapshots, unavailable teams and missing rates fail closed', () => {
  const l = fixture();
  for (const [s, r] of [
    [[1, 1], [5]],
    [[4], [5]],
    [[2], [2]],
    [[1, 2, 3], [6]],
    [[], [5]],
    [[1], [99]],
  ])
    assert.ok(trade(l, s, r).reason);
  for (const change of [
    (x) => (x.board.weeklyLock = true),
    (x) => (x.scoring = 'H2H_CATEGORY'),
    (x) => (x.advice.expires = now),
    (x) => (x.advice.protected = [2]),
    (x) => (x.advice.blacklist = [{ id: 5 }]),
    (x) => (x.board.transactionsLocked = true),
    (x) => (x.board.tradePartners[0].roster[0].id = 1),
    (x) => (x.board.tradePartners[0].locked = true),
    (x) => (x.board.tradePartners[0].roster = null),
    (x) => (x.board.through = dates[6]),
    (x) => (x.board.roster[1].lines = {}),
    (x) => (x.board.today = dates[1]),
    (x) => (x.board.roster[1].rosterLocked = true),
  ]) {
    const copy = fixture();
    change(copy);
    assert.ok(trade(copy).reason, String(change));
  }
});

test('discovery checks all nine opponents, ranks mutual gains and replays the same offer', () => {
  const l = fixture();
  for (let i = 3; i <= 10; i++) {
    l.teams.push({ id: i, name: 'Team ' + i });
    l.board.tradePartners.push({
      id: i,
      roster: [player(10 * i, 35, 4), player(10 * i + 1, 20 + i, 4), player(10 * i + 2, 12)],
    });
  }
  const result = discoverTrades(l, now);
  assert.equal(result.teams, 9);
  assert.equal(result.offers.length, 9);
  assert.ok(result.count >= 81);
  assert.equal(result.offers[0].partnerId, 10);
  assert.deepEqual(result, discoverTrades(l, now));
  for (const offer of result.offers) {
    const manual = analyzeTrade(l, offer, now);
    assert.ok(offer.mine.net > 0 && offer.theirs.net > 0);
    assert.equal(offer.mine.net, manual.mine.net);
    assert.equal(offer.theirs.net, manual.theirs.net);
  }
  l.board.tradePartners[0].locked = true;
  assert.deepEqual(discoverTrades(l, now).skipped, ['Other']);
});

test('discovery skips protected, blacklisted and unavailable players and never invents a win', () => {
  const l = fixture();
  l.advice.protected = [1];
  l.advice.blacklist = [{ id: 4 }];
  for (const offer of discoverTrades(l, now).offers) {
    assert.ok(!offer.send.includes(1) && !offer.receive.includes(4));
  }
  l.board.tradePartners[0].roster[1].injury = 'OUT';
  assert.equal(trade(l).mine.incoming[0].starts, 0);
  assert.deepEqual(trade(l).mine.flags, [0, 1]);
  assert.deepEqual(discoverTrades(l, now).offers, []);
  l.board.tradePartners[0].roster[1].injury = 'ACTIVE';
  l.advice.protected.push(2, 3);
  assert.deepEqual(discoverTrades(l, now).offers, []);
});

test('multi-player discovery can combine two trades to unlock complementary slots', () => {
  const l = fixture();
  const b = l.board;
  b.slots = [0, 1, 2, 4];
  b.capacity = 4;
  b.roster = [player(1, 30), player(2, 25), player(3, 28, 1), player(4, 24, 1)];
  b.tradePartners[0].roster = [
    player(5, 30, 4),
    player(6, 23, 4),
    player(7, 28, 2),
    player(8, 24, 2),
  ];
  const {
    offers: [best],
  } = discoverTrades(l, now);
  assert.equal(best.send.length, 2);
  assert.equal(best.receive.length, 2);
  const { mine, theirs } = analyzeTrade(l, best, now);
  assert.deepEqual(mine.starts, [60, 120]);
  assert.deepEqual(theirs.starts, [60, 120]);
  // With all four roles filled, the two lineups recover every bench game.
  assert.equal(mine.net + theirs.net, (25 + 24 + 23 + 24) * 30);
  assert.equal(mine.net, best.mine.net);
  assert.equal(theirs.net, best.theirs.net);
});
