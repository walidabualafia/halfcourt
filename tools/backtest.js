import { readConfig, fetchGameLogs } from '../espn/sync.js';
import { backtest } from '../espn/backtest.js';

function print(title, result) {
  console.log('\n' + title);
  if (!result) return console.log('  Not enough games yet.');
  console.log(
    `  ${result.games} player-games, ${result.players} players, ${result.typical.toFixed(1)} FP on average\n`,
  );
  const line = (cells) =>
    console.log('  ' + cells[0].padEnd(32) + cells.slice(1).map((c) => c.padStart(12)).join(''));
  line(['Forecast', 'Avg miss', 'Behind best', 'Margin +/-', 'Next day', 'Bias', 'Min. miss']);
  for (const r of result.rows)
    line([
      r.label + (r.hypothetical ? ' (?)' : r.tied ? ' *' : ''),
      ...[r.miss, r.gap, r.margin, r.next, r.bias, r.minutes].map((n) =>
        n === null ? '-' : n.toFixed(2),
      ),
    ]);
}

try {
  const { players, rostered } = await fetchGameLogs(
    await readConfig(process.env.HALFCOURT_ESPN_FILE ?? ''),
  );
  const { top, all, boosted } = backtest(players, rostered);
  print(`Top ${rostered} players by season average on the day of the forecast`, top);
  print('Every player checked', all);
  print('Players that Season + injuries raises by 1 FP or more', boosted);
  console.log(`
  Forecasts are made 1 to 7 days ahead, like the waiver planner. Lower miss is better.
  Bias near zero matters most when the planner adds up several games.
  * No clear difference from the best, given the margin.
  (?) Hypothetical. Uses who actually sat out, which nobody knows in advance.
  Games a player sat out are not scored, so this does not measure injury risk.`);
} catch (e) {
  console.error(e.message);
  process.exitCode = 1;
}
