import test from 'node:test';
import assert from 'node:assert/strict';
import { absenceModel, adjust, injuryLines } from '../espn/absences.js';
import { createInjuryModel } from '../espn/sync.js';
import { compare } from '../ui/waivers.js';

// Many teams of one star guard and two bench guards plus a center. The star
// sits out long stretches, and the bench guards play 8 more minutes when he does.
function season(days = 40) {
  const players = [];
  for (let team = 1; team <= 12; team++) {
    const games = { star: [], a: [], b: [], center: [], ace: [] };
    for (let period = 1; period <= days; period++) {
      const out = period > 8 && Math.floor((period + 2 * team) / 20) % 2 === 1;
      const add = (who, minutes) => games[who].push({ period, team, fp: minutes, minutes });
      if (!out) add('star', 32);
      add('a', out ? 28 : 20);
      add('b', out ? 28 : 20);
      add('center', 20);
      add('ace', 36);
    }
    Object.entries(games).forEach(([who, list], i) =>
      players.push({ id: team * 10 + i, group: who === 'center' ? 2 : 0, games: list }),
    );
  }
  return players;
}
const [star, bench, center, ace] = [10, 11, 13, 14];

test('minutes go to teammates in the same role, and not to players already at full load', () => {
  const model = absenceModel(season());
  const gain = (id, out) => model.gain(model.find(id), 1, 40, (q) => out.includes(q.id));
  assert.ok(gain(bench, [star]) > 2);
  assert.ok(gain(bench, [star]) > gain(center, [star]) + 2);
  assert.ok(gain(bench, []) < 0, 'a full roster takes back minutes earned during absences');
  assert.equal(Math.abs(gain(ace, [star])), 0);
  const other = model.gain(model.find(bench + 10), 2, 40, (q) => q.id === star);
  assert.ok(other < 0, "another team's absence adds nothing");
});

test('a forecast never depends on games after the day it was made', () => {
  const full = season();
  const cut = full.map((p) => ({ ...p, games: p.games.filter((g) => g.period <= 30) }));
  const a = absenceModel(full),
    b = absenceModel(cut);
  let moved = 0;
  for (const { id, games } of cut) {
    const team = games.at(-1).team;
    const later = a.gainThen(a.find(id), team, 30);
    assert.equal(later, b.gainThen(b.find(id), team, 30));
    if (later) moved++;
  }
  assert.ok(moved > 10);
});

test('early in the season there is no adjustment', () => {
  const model = absenceModel(season(7));
  assert.equal(model.gain(model.find(bench), 1, 7, (q) => q.id === star), 0);
  assert.deepEqual(adjust({ fp: 10, minutes: 20 }, 10), { fp: 15, minutes: 30 });
  assert.equal(adjust({ fp: 10 }, 5).fp, 10);
});

test('current lines name absent regulars, and the planner can rank by them', () => {
  const line = { gp: 40, fp: 20, minutes: 20 };
  const people = new Map([
    [star, { name: 'Star', team: 1, out: true, season: { gp: 30, fp: 32, minutes: 32 } }],
    [bench, { name: 'Bench', team: 1, out: false, season: line }],
    [999, { name: 'Unknown', team: 1, out: true, season: line }],
    [998, { name: 'No average', team: 1, out: false, season: undefined }],
  ]);
  const lines = injuryLines(absenceModel(season()), people);
  const boosted = lines.get(bench);
  assert.deepEqual(boosted.out, ['Star'], 'players without a regular role are not named');
  assert.ok(boosted.gain > 2);
  assert.equal(boosted.fp, boosted.minutes, 'points scale with minutes');
  assert.deepEqual(lines.get(star).out, []);
  assert.equal(lines.get(999).fp, 20);
  assert.equal(lines.has(998), false);

  const player = (id, lines) => ({
    id, name: 'P' + id, slots: [0], days: [true], injury: 'ACTIVE', status: 'FREEAGENT',
    droppable: true, lines,
  });
  const board = {
    measures: [{ key: 'fp' }],
    dates: ['2027-01-01'],
    slots: [0],
    roster: [player(1, { season: { fp: 21 } })],
    candidates: [player(2, { season: line, injuries: boosted })],
  };
  const net = (span) =>
    compare(board, { drop: 1, key: 'fp', span, first: 0, last: 0, status: 'FREEAGENT' }).rows[0].net;
  assert.equal(net('season'), -1);
  assert.ok(net('injuries') > 0);
});

test('game logs are reused for six hours, then kept for a day if ESPN fails', async (t) => {
  t.mock.method(console, 'error', () => {});
  let calls = 0,
    ok = true;
  const request = async () => {
    calls++;
    return ok ? Response.json({ players: [] }) : new Response('', { status: 503 });
  };
  const get = createInjuryModel();
  const at = (hours) => get({ leagueId: 1, season: 2027 }, request, [1], new Date(hours * 3600000));
  const first = await at(1000);
  assert.ok(first);
  assert.equal(await at(1005), first);
  assert.equal(calls, 1);
  assert.notEqual(await at(1007), first);
  ok = false;
  assert.ok(await at(1020));
  assert.equal(await at(1040), null);
  ok = true;
  assert.ok(await at(1041));
});
