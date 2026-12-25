# ESPN Fantasy Basketball

Halfcourt uses the unofficial ESPN fantasy interface. It can change or stop working. Use only your own authorized account and follow ESPN's terms. The connector makes GET requests to a fixed ESPN host and cannot submit transactions. The underlying session cookies can grant broader account access. Treat them like a password.

## Try the league view locally

1. Review the code on a trusted Mac or Linux machine with Node.js 26, Python 3 and Make. Sign into ESPN in your browser and open **Fantasy Basketball → My Team**.
2. Run `make espn` in the checkout. Paste the My Team page URL at the first prompt. Alternatively enter your numeric league ID followed by your own team ID, the value of `teamId` in that URL. Check the season end year. For 2026–27, use `2027`.
3. For a private league, accept the default **Yes**. Enter each cookie value from your own ESPN session at the matching hidden prompt. Keep the braces on `SWID` if present and preserve the encoding of `espn_s2`. Supply only the individual values. Never paste a complete cookie header. Public leagues can choose **No**.
4. Open [the league dashboard](http://127.0.0.1:8080/league). Check the league name, the team marked **You** and the sync time. Choose a team from the menu or standings to inspect its roster and current matchup.

In Safari, enable **Safari → Settings → Advanced → Show features for web developers** if needed. On your signed-in ESPN page, press **Option + Command + I** and inspect **Storage → Cookies** for ESPN. Avoid clipboard history, synced clipboards, screenshots and terminal recordings when handling these values. Never send them to chat, GitHub, CI or an issue tracker.

The setup script saves plaintext JSON under `~/.config/halfcourt/espn.json` with mode 0600 in a dedicated 0700 directory. Keep the directory private and outside synced folders. Anyone with access to your user account or root can read the file. Review code and release images before granting them access.

## Plan the current matchup

At `/league`, the first panel compares your roster with the current opponent. Both sides use the planner's selected average and assume optimal daily lineups and no further transactions. In points leagues, the projected margin adds only unstarted games to the ESPN score. During a started, unconfirmed game for an active starter, or when an average is missing, final totals pause. Category leagues show categories won and remaining production for one selected stat. A bye or unavailable opponent leaves a single-team view.

- **Through · ET** sets the end of the dashboard and resets the waiver dates. Halfcourt maps ESPN's daily scoring IDs to Eastern dates using the NBA schedule. If the feed lacks future scoring IDs it estimates a Sunday finish, extending for known multiweek matchups when possible. Verify the date for unusual weeks and change it if needed.
- **Games** counts scheduled, unstarted games outside IR. **Starts** counts those used by the optimizer. **Left** is their estimated production. **Adds** shows remaining matchup adds when ESPN reports usage, a daily cap where applicable, or a dash for unknown usage. **Out** counts unavailable players outside IR.
- Select a day to see your eligible slots and bench. Today shows Eastern tip times, locked players, potential IR moves and the gain over your current starting lineup. The optimizer prefers to keep flexible spots available for later tips. Future dates assume current availability and eligibility.
- Game times are rechecked against the browser clock as the page polls. ESPN statuses and scores refresh on the server's 30-minute cycle. Verify late scratches, lineup changes, roster limits and lock times on ESPN before acting.

## Win probability

The **Experimental** panel on `/league` estimates your chances of winning outright if both teams hold their rosters. It starts with ESPN's current scores, optimizes remaining starts at season averages through the detected matchup end and simulates 10,000 finishes. Each team gets a mean final score and a range covering the middle 80% of simulated scores. Equal scores count as ties. The final-day target is the median number of remaining points needed to draw level on that day. Beating it still leaves uncertainty.

- Halfcourt reuses the game logs fetched for the injury model. For each planned start, it adds a random deviation from the player's own average over up to 30 appearances before the current daily scoring period. Players with fewer than five appearances use pooled deviations. The panel counts those starts. The same player on the same date gets the same draws across alternatives.
- Starts are independent. For the next scheduled game only, **Questionable** and **Day-to-day** mean a 50% chance of playing, **Doubtful** 25% and **Probable** 75%. These are assumptions. The existing exclusions for unavailable players still apply. A missed start contributes zero with no automatic substitution. The panel shows up to three starters on either side whose playing or sitting changes your win chance most.
- Odds pause during a live starter's game, after a stale sync or when a score, opponent, usable average, schedule or sufficient logs are missing. Check estimated end dates and player locks in ESPN. The manual planner's dates do not change the panel.
- **Forecast accuracy** saves the first eligible hold forecast per team, opponent and matchup in local SQLite. Later syncs score prior periods when ESPN reports a winner or explicit tie. Missing results stay pending. The Brier score averages the squared difference between forecast probability and actual wins (1 for an outright win, 0 otherwise). Lower is better. The chart compares mean forecasts with observed win rates in 20-percentage-point bands for this team and season.

Real managers can change lineups and make trades after the first forecast. Small samples and small differences in odds deserve caution. These estimates have yet to be validated against your league. The player backtest measures a different question.

## Today's moves

In a daily H2H points league, **Today’s moves** compares holding your roster with each eligible free-agent move. It uses ESPN season averages and the detected matchup end, independent of the manual planner controls. Select a pickup name to load its comparison in the planner. You can change the dates or the average there.

- Choose **Blacklist** under a pickup in **Today’s moves** or **Waiver planner** to hide it from both rankings immediately. Open **Pickup blacklist** to search the current pool or select **Restore**. A player stays hidden by ESPN ID for this team, league and season, even if they leave the pool and return. Your lineup, protected players and previous decision history stay unchanged.
- **Protect players** removes checked players from the automatic and manual drop lists. Protections follow player IDs within this league, season and team. They stay on the server you use.
- The board uses an empty spot when available. Otherwise it skips protected, undroppable and unavailable players. It checks known locks, reported position caps and matchup add limits. A first-game lock moves the comparison to tomorrow if the matchup continues. Verify daily limits, late injuries and eligibility in ESPN.
- **Matchup** shows the net change across all optimized starting slots. The board lists up to three distinct positive pickups. Each assumes one independent move. Waiver claims are available in the manual planner.
- When odds are available, Halfcourt simulates up to 12 distinct pickups from the positive-point shortlist and ranks by win chance within each longer-term risk group. The change from holding is in percentage points (pp). A steady scorer may protect a lead while a volatile scorer may help close a deficit. The board suggests holding when no lower-risk shortlisted pickup improves your odds.
- **14 days** and **30 days** show cumulative gains or losses against holding, starting today. They assume the same availability, rates and roster for the whole window. A dash means the schedule ends too early. Moves with a projected loss in either window rank last. If every gain comes with a longer-term loss, the board suggests holding.
- Rankings pause on a failed sync, at the next relevant tip, at the Eastern date change or after 35 minutes without a new snapshot. A successful sync updates them.

**Decision history** shows the latest 30 scenarios. The first forecast for each add/drop pair per Eastern day is saved with the starting lineups that differ. After the games become official, Halfcourt subtracts the points those starters would have scored by holding from the points they would have scored after the swap. For example, if a pickup displaces a starter who scored 24 and scores 30, the gain is 6 even if you dropped a bench player. Confirmed zero-minute appearances count as zero. Missing box scores keep the result pending and missing game IDs prevent grading. These scores evaluate hypothetical choices. Halfcourt never submits transactions or assumes you made a move.

## Plan multiple pickups

In **Streaming plan** on `/league`, choose your **Add budget**, optionally select **Season + injuries** and click **Build plan**. This panel uses the detected matchup end in Eastern time. Protect anyone you need to keep before building. Verify the date, remaining adds and eligibility in ESPN.

- **Optimize for** defaults to points. Choose **Win chance** to compare the surviving plans with holding using the selected averages and the same 10,000 simulated outcomes. A plan can win more often despite projecting for fewer points. Equal chances favor fewer moves. The initial search still uses points, so it can miss high-upside plans. Points remain available when odds are paused.
- The budget defaults to reported matchup adds left, up to 12. Lower it to save moves. If ESPN omits usage, enter a budget within the reported cap. For daily limits, enter both a total budget and the number left today. Zero today still allows future moves.
- Each step shows the pickup date, outgoing player or open spot and usable starts. The search can wait, make several moves on the same date and replace an earlier pickup. It skips protected drops, blacklisted and unavailable pickups, known locks and waiver claims. A dropped player never returns in the plan. Later moves assume today's free agents stay available.
- **Daily points vs. holding** compares optimized starting lineups. The headline gain is for the remaining matchup, with a projected margin when both sides have complete data. The 14- and 30-day totals count from today and hold the final roster after the last move. A dash indicates incomplete data. Longer-term losses are warnings and do not change the matchup objective.
- This is a bounded search. Each day it considers up to 16 top rates, the best available rate per starting position and up to eight leaders by rate times games remaining. It retains six distinct plans per add count, ranking by projected points if no further moves are made. Only same-day starters are added. A better sequence can be missed. Ties favor fewer moves.
- The browser runs the search on demand. Cancel anytime. A new snapshot, preference change or expired ranking clears the result. These scenarios stay separate from single-move decision history. No ESPN changes are submitted.

## Trade analyzer

On `/league`, open **Trade analyzer** below **Streaming plan** in a daily H2H points league. Choose **Find trades** to scan the other teams or **Build a trade** to try a specific offer. Pick a partner, check the players and select **Compare lineups**. Try 1-for-1, 2-for-1, 2-for-2 and 3-for-2 in either direction. Selecting a search result loads that offer in the builder.

- Projections start tomorrow ET and use the next 30 full days when the schedule covers them. Otherwise the panel uses seven full days or pauses if those dates are missing. The seven-day change uses the same trade and required drop as the longer comparison.
- The optimizer assigns the best legal starters each day before and after the trade. The two columns show changes against each team's own roster. A player moving from zero starts to six can be worth more than a higher-scoring player stuck on the bench. Position summaries group available players by primary position. Flexible players qualify for multiple standard positions. Flags include uncertain or unknown statuses.
- Season rates, current availability and eligible positions stay fixed. Players marked unavailable contribute zero. Manual analysis can include unavailable players. Discovery skips them. IR players stay off both active rosters. Protected players, blacklisted IDs and players with a reported roster lock are excluded from deals and drops.
- When an incoming package needs an extra spot, Halfcourt checks eligible drops from the remaining roster and counts the one that leaves the highest projected total within capacity and known position limits. A newly opened spot gets a separate optional pickup estimate when a legal free agent improves the lineup. Discoveries must benefit both teams before that optional move.
- The scan tries every eligible one-for-one exchange. It combines the 12 highest-ranked singles into pairs, then tries adding either of two low-contribution players to the four leading singles and four leading pairs on each side. It shows up to one offer per partner, ranked by your projected gain plus the smaller of the two gains. Larger packages can be missed. A positive result measures lineup fit. The manager may still decline.
- The browser performs the search locally. A new sync, expired data or changes to preferences clear results. Incomplete or locked teams are skipped. Check review periods, deadlines, player status and transaction limits in ESPN. No offers are sent and no trade selections are saved.

## Compare a potential pickup

If you already have a working sync, stop the previous server, switch to this checkout, run `make espn` and reload the league page. It reuses the existing local configuration.

1. Under **Waiver planner**, select a player you would consider dropping or an empty spot if shown. Changing the team in the standings only changes the roster viewer. The planner always uses your team.
2. Choose **Free agents** or **Waiver claims**. The default window runs through the current matchup, including unlocked games today. Claims start no earlier than tomorrow. Adjust the start date for actual clearance. Choose **Next 7 full days** for the old rolling window, or **Use matchup dates** to reset. Known transaction locks and exhausted matchup caps block comparisons for the current window. Daily limits still require a manual check. A positive pickup ending on the matchup cutoff also shows its effect on the projected margin when available.
3. Choose the season or a trailing 7, 15 or 30 days. H2H points uses ESPN's applied fantasy averages. In categories, select one supported positive counting stat such as rebounds. This is a single-category scenario. Percentage categories, turnovers and overall category win probabilities are outside this model.
4. Check **Net**, **Starts** and the sample size (GP). Net is the difference in total estimated production across all starters versus keeping the roster. A new player with three games may get only one start on a crowded schedule. The minutes column shows average minutes and, for a recent split, the difference from the season.

The server requests up to 500 pool entries by ownership and a separate public NBA schedule on each refresh. Only league requests use session cookies. The board excludes rostered players, known unavailable players, candidates without games or a usable average and players who cannot fit a starting slot. A failed pool request leaves the matchup and lineup available. A failed schedule request leaves the roster viewer available.

The optimizer assigns players to eligible starting slots for each day. It can move a flexible player between positions and substitute a bench player when a starter is dropped. It uses historical rates and assumes daily lineup changes. Missing recent averages fall back to the season when available. The board identifies omitted roster players. It treats day-to-day players as available and assumes out players stay out for the window. An injury flag is not a return-date forecast.

Confirm acquisition limits, roster caps, game limits, lineup locks, claim timing and drop eligibility in ESPN. Comparisons assume one successful swap before the window starts. Manual comparisons cover the selected dates only. No comparison can change your team.

## Season + injuries

Choose **Season + injuries** under **Average** to account for absent teammates. It starts from the season average and changes the expected minutes, then scales fantasy points to match. The Minutes column shows the change and which regulars are out. Points leagues only.

The model looks at who missed each NBA game this season and how their teammates' minutes changed over the following week. It treats absences in the same position group separately from the rest, compares them with the absences already reflected in a player's average, and gives no boost to players near a full workload. It refits from game logs every six hours.

In the 2026-27 backtest it corrected most of the season average's shortfall for role players whose teammates were out, mainly over the next three days. It did not improve forecasts for top players, and the typical miss for a single game stayed about the same. Use it to find short-term pickups, and check recent minutes too, because it cannot see a player who has fallen out of the rotation. It assumes players listed as out stay out for the whole window and day-to-day players are available.

## Forecast history

By default, `make espn` saves forecasts, protections, the pickup blacklist and decision history to `~/.local/share/halfcourt/history.sqlite`. The Jetson uses its existing `/data/history.sqlite` volume. The two stores are independent. To use a different path, set `HALFCOURT_HISTORY_FILE` to a file inside a private directory. Run `HALFCOURT_HISTORY_FILE=:memory: make espn` for a temporary session that discards these settings and records on exit.

Every sync saves the schedule and any change in roster, injury or NBA team. It also saves a forecast for each rostered or pooled player whose team plays in the next 36 hours, using the season, 7, 15 and 30-day averages, ESPN's season projection and Season + injuries. Only player-games with all six forecasts are compared. Forecasts are replaced on each sync and lock before tipoff.

About six hours after tipoff, once ESPN marks a game official, the next sync fetches box scores. **Forecast accuracy** on `/league` then compares the methods on the same player-games. Players who did not play are excluded and counted separately. Only H2H points leagues are supported.

Results missed during an outage are fetched later, for up to 21 days. Forecasts missed during an outage cannot be recreated.

## Backtest the averages

Run `make backtest` on the Mac to replay the season so far. It reads your league with the same local configuration, prints a report and saves nothing. H2H points leagues only.

For each day of the season it rebuilds the season, 7, 15 and 30-day averages from games played by then, forecasts every game in the following seven days and compares each forecast with the box score. Players need five earlier games. A player without recent games falls back to the season average, as in the planner. Two extra rows test simple combinations the planner does not offer. **Season + injuries** is refitted for each day from earlier games. Past injury reports are unavailable, so it counts regulars who missed their team's latest game as out. The row marked (?) uses who actually sat out, as an upper bound.

Read the first table for waiver decisions. It covers as many players as your league rosters, ranked by season average on the day of each forecast. **Avg miss** is the typical error in fantasy points for one game. An asterisk marks methods with no clear difference from the best. The margin groups games by player, but it cannot account for having compared several methods.

The player list comes from current rosters and the 500 most-owned free agents, so players who have since dropped out of both are missing. Games a player sat out are not scored. The backtest says nothing about injuries, past ESPN projections or whether a particular pickup would have paid off.

## Refresh and troubleshooting

- The server reads the file on startup and every 30 minutes while running. Browser reloads use the in-memory snapshot. The page checks the server every minute. A failed refresh keeps the last successful result and displays a warning. Restarting clears it.
- If ESPN denies access, check your membership and season. Sign in again and run `make espn-config` to replace expired values. Stop and restart `make espn` for an immediate retry. There is no automatic login or renewal.
- The league view uses head-to-head points or categories won where available. Other formats can show rosters without matchup scores. Averages are ESPN season results when available. The planner at `/` still uses its own inputs. The sample planner remains independent of the private league board.
- `make dev` runs without ESPN by default. GitHub Pages serves only the static demo. The local API has no user authentication. Keep it on a trusted host with loopback-only publishing. Local processes and users may access league data.

## Run continuously on Jetson

Use the [deployment guide](OPERATIONS.md) for the SSH alias and prerequisites. After reviewing the release, use the same non-root SSH account as Ansible. Run the wizard on the Jetson so the credentials stay on the target. From the checkout on the Mac, transfer just the wizard.

```bash
scp tools/setup_espn.py jetson:~/halfcourt-setup-espn.py
ssh -t jetson 'python3 ~/halfcourt-setup-espn.py'
```

Pin a released image containing this feature with `make pin` as described in the deployment guide. Then run the following from the Mac.

```bash
make plan
make deploy
make tunnel
```

With the tunnel open, visit [the Jetson league view](http://127.0.0.1:18080/league). Closing the tunnel leaves polling active. Ansible checks the owner and mode and mounts the dedicated configuration directory read-only and a separate private directory for history. Keep unrelated files out of that directory. To renew the session, rerun the remote wizard and wait for the next refresh. To disable sync, remove the dedicated ESPN file on the target and redeploy. End the session with ESPN if credentials were exposed.

## References

[Community ESPN API notes](https://github.com/cwendt94/espn-api/wiki) · [Enable Safari Web Inspector](https://webkit.org/web-inspector/enabling-web-inspector/)
