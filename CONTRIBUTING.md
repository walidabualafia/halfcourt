# Contributing

Thanks for helping. Bug reports, forecasting ideas and pull requests are all welcome.

## Set up

You need Node.js 26 and Make. There is nothing to install.

| Command | What it does |
| --- | --- |
| `make dev` | Run the demo and restart when server files change |
| `make test` | Run every test |
| `make espn` | Run with your own ESPN league |
| `make backtest` | Compare forecast methods on your league's season |

You don't need an ESPN account for most changes. Tests use made-up leagues.

## Make a change

1. Create a branch from `main`.
2. Add a test next to the behavior you change, and run `make test`.
3. If you add a file the server imports, list it in `.dockerignore`. Everything else is left out of the image.
4. Open a pull request with one topic. Pull requests are squashed, so the title becomes the commit message. Use a prefix such as `feat:`, `fix:` or `docs:`.

## Ground rules

- **Keep private data out.** Never commit or paste ESPN cookies, league exports or real team names. `docs/` is public.
- **No new npm packages** without discussing it in an issue first.
- **Only read from ESPN.** Halfcourt never submits transactions.
- **Bring evidence for forecasts.** Include `make backtest` output, and use only information available before each game. A clear negative result is useful too.
