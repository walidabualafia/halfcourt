import { test } from 'node:test';
import assert from 'node:assert/strict';
import { evaluate } from '../docs/engine.js';
import example from '../docs/example.json' with { type: 'json' };

test('a lower per-game score can win on usable starts', () => {
  const before = structuredClone(example);
  const result = evaluate(example);
  assert.equal(result.recommended, 'Toumani Camara');
  assert.equal(result.gain, 19.2);
  assert.equal(result.projectedMargin, 8);
  assert.equal(result.holdMargin, -11.2);
  assert.deepEqual(example, before);
});

test('every weekly availability pattern, both roles and ties', () => {
  for (let mask = 0; mask < 128; mask++) {
    const open = Array.from({ length: 7 }, (_, i) => Boolean(mask & (1 << i)));
    for (const minutes of [24, 34]) {
      const players = structuredClone(example.players);
      players[0].minutes = minutes;
      const result = evaluate({ ...example, open, players });
      const count = (...days) => days.filter((day) => open[day]).length;
      const totals = [minutes * 11 * count(1, 4, 6), 240 * count(1, 3, 5), 320 * count(0, 2, 4, 6)];
      const max = Math.max(...totals);
      assert.equal(result.recommended, players[totals.indexOf(max)].name);
      assert.equal(result.action, totals[0] === max ? 'Keep' : 'Add');
      assert.equal(result.gain, (max - totals[0]) / 10);
      assert.equal(result.projectedMargin, (max - 640) / 10);
    }
  }
});

test('reject duplicate players, malformed days and invalid projections', () => {
  const [a, b] = example.players;
  for (const patch of [
    { name: a.name },
    { games: [0, 0] },
    { games: [7] },
    { rate: -1 },
    { minutes: Infinity },
  ])
    assert.throws(() => evaluate({ ...example, players: [a, { ...b, ...patch }] }), TypeError);
  assert.throws(() => evaluate({ ...example, open: [true] }), TypeError);
});
