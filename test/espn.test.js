import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { mkdtemp, chmod, rm, writeFile } from 'node:fs/promises';
import { makeServer } from '../server.js';
import { normalizeLeague, SyncError } from '../espn/league.js';
import { createSync, fetchLeague, readConfig } from '../espn/sync.js';

const config = { leagueId: 42, season: 2027, teamId: 8 };
const fakeSession = { ...config, swid: '{fake-id}', espn_s2: 'test%2Bvalue==' };
function fixture() {
  const entry = {
    lineupSlotId: 13,
    injuryStatus: 'NORMAL',
    playerPoolEntry: {
      player: {
        id: 5,
        fullName: 'Example Guard',
        proTeamId: 29,
        eligibleSlots: [0, 1, 11, 12],
        injuryStatus: 'OUT',
        stats: [{ seasonId: 2027, statSplitTypeId: 0, statSourceId: 0, appliedAverage: 32.5 }],
      },
    },
  };
  return {
    gameId: 3,
    id: 42,
    seasonId: 2027,
    scoringPeriodId: 14,
    status: { currentMatchupPeriod: 2 },
    members: [{ email: 'private-member' }],
    settings: {
      name: 'Basketball league',
      scoringSettings: { scoringType: 'H2H_POINTS', scoringItems: [{ statId: 3, points: 2 }] },
      acquisitionSettings: { matchupAcquisitionLimit: 4 },
      rosterSettings: { lineupSlotCounts: { 0: 1, 11: 2, 12: 0 } },
    },
    teams: [
      {
        id: 8,
        name: 'My team',
        owners: ['private-owner'],
        record: { overall: { wins: 1, losses: 0 } },
        playoffSeed: 2,
        roster: { entries: [entry] },
      },
      { id: 3, name: 'Other team', playoffSeed: 1, roster: { entries: [] } },
    ],
    schedule: [
      { matchupPeriodId: 1 },
      {
        matchupPeriodId: 2,
        away: { teamId: 8, totalPoints: 86.5 },
        home: { teamId: 3, totalPoints: 0 },
      },
    ],
  };
}

test('points league selects the right matchup, slots and player details, omitting owners', () => {
  const result = normalizeLeague(fixture(), config);
  assert.equal(result.teamId, 8);
  assert.equal(result.teams[0].id, 3);
  assert.deepEqual(result.teams[1].roster[0], {
    id: 5,
    name: 'Example Guard',
    nba: 'MEM',
    slot: 'IR',
    injury: 'OUT',
    eligible: ['PG', 'SG'],
    average: 32.5,
  });
  assert.equal(result.matchups.length, 1);
  assert.equal(result.matchups[0].away.score, 86.5);
  assert.equal(result.matchups[0].home.score, 0);
  assert.deepEqual(result.weights, [{ label: 'AST', points: 2 }]);
  assert.equal(result.acquisitionLimit, 4);
  assert.equal(result.slots.length, 2);
  assert.doesNotMatch(JSON.stringify(result), /private-member|private-owner/);
});

test('category matchups use categories won, tolerate byes and missing players', () => {
  const f = fixture();
  f.settings.scoringSettings.scoringType = 'H2H_CATEGORY';
  f.schedule[1].away.cumulativeScore = { wins: 5 };
  delete f.schedule[1].home;
  delete f.teams[1].roster;
  const out = normalizeLeague(f, config);
  assert.equal(out.matchups[0].away.score, 5);
  assert.equal(out.matchups[0].home, null);
  assert.equal(out.teams[0].roster, null);
  assert.equal(out.teams[1].roster[0].average, null);
  assert.equal(out.weights[0].points, null);
});

test('wrong team, league, year, sport or missing roster is not silently accepted', () => {
  for (const partial of [{ teamId: 2 }, { leagueId: 8 }, { season: 2026 }])
    assert.throws(() => normalizeLeague(fixture(), { ...config, ...partial }), SyncError);
  const f = fixture();
  delete f.teams[0].roster;
  assert.throws(() => normalizeLeague(f, config), SyncError);
  assert.throws(() => normalizeLeague({ ...fixture(), gameId: 1 }, config), SyncError);
});

test('only GET to a fixed ESPN host, no redirects and no session in the URL', async () => {
  for (const settings of [config, fakeSession]) {
    let captured;
    const output = await fetchLeague(settings, async (url, options) => {
      captured = { url, options };
      return Response.json(fixture());
    });
    const { url, options } = captured;
    assert.equal(url.origin, 'https://lm-api-reads.fantasy.espn.com');
    assert.equal(url.pathname, '/apis/v3/games/fba/seasons/2027/segments/0/leagues/42');
    assert.deepEqual(url.searchParams.getAll('view'), [
      'mTeam',
      'mRoster',
      'mSettings',
      'mMatchupScore',
      'mStandings',
    ]);
    assert.equal(options.method, 'GET');
    assert.equal(options.redirect, 'manual');
    assert.equal(
      options.headers.Cookie,
      settings === config ? undefined : 'SWID={fake-id}; espn_s2=test%2Bvalue==',
    );
    assert.doesNotMatch(String(url) + JSON.stringify(output), /fake-id|test%2B/);
  }
});

test('invalid cookies, auth errors, redirects, HTML and raw network errors fail safely', async () => {
  let count = 0;
  for (const bad of [{ swid: 'x' }, { leagueId: '../' }, { ...fakeSession, swid: 'x; Other=y' }])
    await assert.rejects(
      fetchLeague({ ...config, ...bad }, async () => {
        count++;
      }),
      SyncError,
    );
  assert.equal(count, 0);
  for (const status of [302, 401, 403, 404, 429, 503, 200])
    await assert.rejects(
      fetchLeague(fakeSession, async () => new Response('fake-id', { status })),
      (e) => e instanceof SyncError && !e.message.includes('fake-id'),
    );
  await assert.rejects(
    fetchLeague(config, async () => {
      throw Error('fake-id');
    }),
    /could not be reached/,
  );
});

test('host file with broad permissions is refused', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'hc-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const file = join(dir, 'cfg');
  await writeFile(file, JSON.stringify(fakeSession), { mode: 0o600 });
  assert.deepEqual(await readConfig(file), fakeSession);
  await chmod(file, 0o644);
  await assert.rejects(readConfig(file), /600/);
});

test('sync coalesces reads, marks stale results and recovers without leaking errors', async () => {
  let calls = 0;
  const sync = createSync(
    async () => {
      if (++calls === 2) throw Error('secret');
      return normalizeLeague(fixture(), config);
    },
    () => String(calls),
  );
  await Promise.all([sync.refresh(), sync.refresh()]);
  assert.equal(calls, 1);
  await sync.refresh();
  assert.equal(sync.snapshot().updatedAt, '1');
  assert.equal(sync.snapshot().league.teamId, 8);
  assert.doesNotMatch(JSON.stringify(sync.snapshot()), /secret/);
  assert.ok(sync.snapshot().error);
  await sync.refresh();
  assert.equal(sync.snapshot().updatedAt, '3');
  assert.equal(sync.snapshot().error, null);
});

test('league API is opt-in, read-only and only serves same-origin localhost clients', async (t) => {
  for (const enabled of [false, true]) {
    const sync = createSync(async () => normalizeLeague(fixture(), config));
    await sync.refresh();
    const server = makeServer(enabled ? sync : null).listen(0, '127.0.0.1');
    await once(server, 'listening');
    t.after(() => server.close());
    const base = 'http://127.0.0.1:' + server.address().port;
    const url = base + '/api/league';
    const headers = { 'X-Halfcourt': 'league' };
    const res = await fetch(url, { headers });
    assert.equal(res.status, enabled ? 200 : 404);
    if (enabled) {
      assert.equal(res.headers.get('cache-control'), 'no-store');
      assert.equal((await res.json()).league.teamId, 8);
      assert.equal(
        (await fetch(url, { headers: { ...headers, Origin: 'https://elsewhere.example' } })).status,
        403,
      );
      assert.equal((await fetch(url)).status, 403);
    }
    for (const path of [
      '/league',
      '/league.js',
      '/league.css',
      '/waivers.js',
      '/matchup.js',
      '/advice.js',
      '/simulation.js',
      '/probability.js',
      '/trades.js',
      '/trade-panel.js',
      '/trade-worker.js',
      '/stream.js',
      '/stream-worker.js',
      '/stream-panel.js',
    ])
      assert.equal((await fetch(base + path)).status, enabled ? 200 : 404);
    assert.equal((await fetch(url, { method: 'POST', headers })).status, 404);
    for (const path of [
      '/espn.json',
      '/espn/sync.js',
      '/tools/setup_espn.py',
      '/.config/halfcourt/espn.json',
    ])
      assert.equal((await fetch(base + path)).status, 404);
  }
});
