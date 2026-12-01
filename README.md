# Paper Agent — Lowfloat Labs

**PAPER ONLY — no real money.**

Three rules-based agents paper-trade six stocks behind Robinhood Chain stock tokens (NVDA, TSLA, AAPL, AMZN, SPY, GME) every 15 minutes. Every decision is logged in public with a plain-English reason.

- Site: https://paper-agent.quintelagent.com (docs at `/docs/`)
- API: https://paper-agent.quintelagent.com/api/state (read-only JSON, see `/docs/#api`)

| Agent | Style | Buy | Sell |
|---|---|---|---|
| Glide | Momentum | price > SMA20 and 4-bar return ≥ +0.6% | price < SMA20, or a −2% trailing stop |
| Plumb | Mean reversion | z-score vs SMA20 ≤ −2.0 | z ≥ 0, or a −3% stop |
| Dipper | Dip buyer | ≥ 2.5% below the 26-bar high | +2% take-profit, −4% stop, or a 52-bar time exit |

Each agent gets $10,000 paper, up to $2,000 per position. Fills are at the 15-minute bar close, with no fees. After a sale, each agent waits 4 bars before buying that asset again.

## Layout

```
site/        static front end (Cloudflare Pages)
  config.js        ← the ONE place for ticker / CA / Pons URL / links
  index.html app.js characters.js styles.css docs/index.html _headers
functions/   Pages Function: /api/* → the Worker over a service binding (same-origin API)
worker/      Cloudflare Worker (cron */15 + D1 + read API); no public address of its own
  src/engine.js    pure strategy engine (no I/O)
  src/yahoo.js     price source (Yahoo Finance 15m chart API, server-side)
  src/index.js     cron tick, D1 writes, /api/state, /api/log, admin
  schema.sql  wrangler.example.toml  test/engine.test.js
wrangler.example.toml   Pages project config (output dir + service binding)
```

## Price source

The Worker calls Yahoo Finance's free chart API (`/v8/finance/chart/<SYM>?interval=15m&range=5d`), which needs no key, so no secrets are involved. It keeps only closed, regular-session bars. Stock tokens on Robinhood Chain are designed to track their underlying share, so the agents use the stock price as the token's reference price. The on-chain token price can trade at a premium or discount, and reading it is planned.

## Run it yourself

```bash
cd worker && node --test test/                     # engine tests (no account needed)
```

To deploy your own copy on Cloudflare:

1. Copy `worker/wrangler.example.toml` to `worker/wrangler.toml` and `wrangler.example.toml` to `wrangler.toml`.
2. `cd worker && npx wrangler@4 d1 create <name>`, then put the returned ID in `worker/wrangler.toml`.
3. `npx wrangler@4 d1 execute <name> --remote --file=schema.sql`
4. `npx wrangler@4 secret put ADMIN_TOKEN` (any long random string), then `npx wrangler@4 deploy`.
5. From the repo root: `npx wrangler@4 pages deploy --branch main`.
6. Seed the 5-day replay: `curl -X POST -H "Authorization: Bearer <ADMIN_TOKEN>" https://<your-site>/api/admin/run`

Admin endpoints (`/api/admin/run`, `/api/admin/reset`) return 404 without the token.

## Launch day

1. Edit `site/config.js` and set `ca` and `ponsUrl` (`https://ponsfamily.com/launchpad/<ca>`).
2. From the repo root, run `npx wrangler@4 pages deploy --branch main`.
3. Open the site and check that Copy CA, Buy on Pons and Explorer are enabled.

Not financial advice. Experimental software.
