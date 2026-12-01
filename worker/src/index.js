// Lowfloat Labs — Paper-Trading Agent Worker.
// Cron: every 15 minutes, fetch closed 15m bars, run the three paper agents, store decisions in D1.
// HTTP: read-only public JSON API for the site. PAPER ONLY — no real money, no wallets, no keys.

import { newState, runBars, AGENTS, UNIVERSE, START_CASH, POSITION_USD, equityOf, r2, r4 } from "./engine.js";
import { fetchChart, cleanBars, marketInfo } from "./yahoo.js";

const PRICE_SOURCE = "Yahoo Finance 15-minute bars of the underlying stock. Stock tokens are designed to track it; on-chain token prices are not read yet (planned).";
const CURVE_POINTS = 160;

export default {
  async scheduled(_event, env, ctx) {
    ctx.waitUntil(
      tick(env, "cron").catch(async (e) => {
        console.error("tick failed", e);
        try {
          await env.DB.prepare("INSERT INTO runs (t, source, status, new_bars, decisions, note) VALUES (?,?,?,?,?,?)")
            .bind(nowSec(), "cron", "error", 0, 0, String(e?.message || e).slice(0, 200)).run();
          await writeSnapshot(env, nowSec());
        } catch (_) {}
      })
    );
  },

  async fetch(req, env, ctx) {
    const url = new URL(req.url);
    if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: cors() });

    // Light per-IP rate limit (binding optional so local dev still works).
    if (env.LIMITER) {
      try {
        const ip = req.headers.get("x-client-ip") || req.headers.get("cf-connecting-ip") || "anon";
        const { success } = await env.LIMITER.limit({ key: ip });
        if (!success) return json({ error: "rate_limited", retryAfterSec: 60 }, 429);
      } catch (e) { console.error("rate limiter error", String(e)); }
    }

    try {
      if (url.pathname.startsWith("/api/admin/")) return await admin(req, env, url);
      if (req.method !== "GET" && req.method !== "HEAD") return json({ error: "method_not_allowed" }, 405);
      if (url.pathname === "/api/state") return await cached("state", 15, () => getState(env));
      if (url.pathname === "/api/log") return await getLog(env, url);
      if (url.pathname === "/api/health") return json({ ok: true, now: nowSec(), paperOnly: true });
      if (url.pathname === "/" || url.pathname === "/api")
        return json({
          name: "Lowfloat Labs Paper-Trading Agent API",
          paperOnly: "PAPER ONLY — no real money",
          endpoints: ["/api/state", "/api/log?agent=&mode=&action=&limit=&before=", "/api/health"],
        });
      return json({ error: "not_found" }, 404);
    } catch (e) {
      console.error(e);
      return json({ error: "server_error" }, 500);
    }
  },
};

// ---------------------------------------------------------------- tick
export async function tick(env, source) {
  const now = nowSec();
  const results = await Promise.allSettled(UNIVERSE.map((s) => fetchChart(s)));
  const failed = UNIVERSE.filter((_, i) => results[i].status === "rejected");
  if (failed.length) {
    // Skip the whole run so every symbol stays in strict time order; the next run catches up.
    const note = "price fetch failed: " + failed.map((s) => `${s} (${String(results[UNIVERSE.indexOf(s)].reason?.message || "").slice(0, 60)})`).join(", ");
    await env.DB.prepare("INSERT INTO runs (t, source, status, new_bars, decisions, note) VALUES (?,?,?,?,?,?)")
      .bind(now, source, "error", 0, 0, note).run();
    await writeSnapshot(env, now);
    return { status: "error", note };
  }

  const series = {};
  UNIVERSE.forEach((s, i) => (series[s] = cleanBars(results[i].value, now)));
  const market = marketInfo(results[0].value, now);

  const metaRows = await env.DB.prepare("SELECT k, v FROM meta WHERE k IN ('state')").all();
  const stateRow = metaRows.results.find((r) => r.k === "state");
  const seeding = !stateRow;
  const state = seeding ? newState() : JSON.parse(stateRow.v);
  const mode = seeding ? "replay" : "live";

  const { decisions, equity, newBars } = runBars(state, series, { mode, emitHold: !seeding });

  const stmts = [];
  const created = now;
  // Multi-row inserts, staying under D1's 100 bound-parameter limit.
  for (let i = 0; i < decisions.length; i += 8) {
    const chunk = decisions.slice(i, i + 8);
    const ph = chunk.map(() => "(?,?,?,?,?,?,?,?,?,?,?,?)").join(",");
    const args = chunk.flatMap((d) => [d.t, d.agent, d.symbol, d.action, d.qty, d.price, d.value, d.reason, d.pnl, d.pnlPct, d.mode, created]);
    stmts.push(env.DB.prepare(`INSERT OR IGNORE INTO decisions (t, agent, symbol, action, qty, price, value, reason, pnl, pnl_pct, mode, created_at) VALUES ${ph}`).bind(...args));
  }
  for (let i = 0; i < equity.length; i += 24) {
    const chunk = equity.slice(i, i + 24);
    const ph = chunk.map(() => "(?,?,?,?)").join(",");
    const args = chunk.flatMap((e) => [e.t, e.agent, e.equity, mode]);
    stmts.push(env.DB.prepare(`INSERT OR REPLACE INTO equity (t, agent, equity, mode) VALUES ${ph}`).bind(...args));
  }
  stmts.push(env.DB.prepare("INSERT OR REPLACE INTO meta (k, v) VALUES ('state', ?)").bind(JSON.stringify(state)));
  stmts.push(env.DB.prepare("INSERT OR REPLACE INTO meta (k, v) VALUES ('market', ?)").bind(JSON.stringify({ ...market, checkedAt: now })));
  if (seeding) {
    stmts.push(env.DB.prepare("INSERT OR REPLACE INTO meta (k, v) VALUES ('live_since', ?)").bind(String(now)));
  }
  stmts.push(
    env.DB.prepare("INSERT INTO runs (t, source, status, new_bars, decisions, note) VALUES (?,?,?,?,?,?)")
      .bind(now, source, newBars ? "ok" : "idle", newBars, decisions.length, seeding ? "seeded with 5-day replay" : market.open ? null : "market closed")
  );
  stmts.push(env.DB.prepare("DELETE FROM runs WHERE t < ?").bind(now - 14 * 86400));
  await env.DB.batch(stmts); // one transaction

  await writeSnapshot(env, now);
  return { status: "ok", mode, newBars, decisions: decisions.length };
}

// Precompute the public state once per tick so page views cost one row read.
async function writeSnapshot(env, now) {
  const snap = await buildState(env, now);
  await env.DB.prepare("INSERT OR REPLACE INTO meta (k, v) VALUES ('snapshot', ?)").bind(JSON.stringify(snap)).run();
  memo.delete("state");
  return snap;
}

async function buildState(env, now) {
  const meta = Object.fromEntries((await env.DB.prepare("SELECT k, v FROM meta WHERE k IN ('state','market','live_since')").all()).results.map((r) => [r.k, r.v]));
  const state = meta.state ? JSON.parse(meta.state) : null;
  const market = meta.market ? JSON.parse(meta.market) : null;
  const lastRun = await env.DB.prepare("SELECT t, source, status, new_bars, decisions, note FROM runs ORDER BY id DESC LIMIT 1").first();
  const lastOk = await env.DB.prepare("SELECT t FROM runs WHERE status != 'error' ORDER BY id DESC LIMIT 1").first();
  const counts = (await env.DB.prepare("SELECT mode, action, COUNT(*) AS n FROM decisions GROUP BY mode, action").all()).results;
  const latest = (await env.DB.prepare(
    `SELECT d.* FROM decisions d JOIN (SELECT agent, MAX(id) AS id FROM decisions GROUP BY agent) m ON d.id = m.id`
  ).all()).results;
  const latestTrade = (await env.DB.prepare(
    `SELECT d.* FROM decisions d JOIN (SELECT agent, MAX(id) AS id FROM decisions WHERE action != 'HOLD' GROUP BY agent) m ON d.id = m.id`
  ).all()).results;
  const eqRows = (await env.DB.prepare("SELECT t, agent, equity FROM equity WHERE t > ? ORDER BY t").bind(now - 30 * 86400).all()).results;

  const agents = AGENTS.map((a) => {
    const s = state?.agents?.[a.id];
    const positions = s
      ? Object.entries(s.positions).map(([sym, p]) => {
          const last = state.last[sym]?.c ?? p.entry;
          return { symbol: sym, qty: p.qty, entry: r2(p.entry), last: r2(last), value: r2(p.qty * last), upnl: r2(p.qty * (last - p.entry)), upnlPct: r4(last / p.entry - 1), sinceT: p.entryT };
        })
      : [];
    const eq = s ? equityOf(s, state.last) : START_CASH;
    const curve = downsample(eqRows.filter((r) => r.agent === a.id).map((r) => [r.t, r.equity]), CURVE_POINTS);
    return {
      id: a.id, name: a.name, style: a.style, rules: a.rules,
      startCash: START_CASH, cash: s ? s.cash : START_CASH, equity: eq,
      pnl: r2(eq - START_CASH), pnlPct: r4(eq / START_CASH - 1),
      realized: s ? s.realized : 0, closedTrades: s ? s.trades : 0, wins: s ? s.wins : 0,
      positions,
      latest: shape(latest.find((d) => d.agent === a.id)),
      latestTrade: shape(latestTrade.find((d) => d.agent === a.id)),
      curve,
    };
  });

  const c = (mode, action) => counts.filter((r) => (!mode || r.mode === mode) && (!action || r.action === action)).reduce((x, r) => x + r.n, 0);
  return {
    paperOnly: "PAPER ONLY — no real money",
    generatedAt: now,
    seeded: !!state,
    liveSince: meta.live_since ? Number(meta.live_since) : null,
    lastRun: lastRun || null,
    lastSuccessfulRunT: lastOk?.t ?? null,
    market,
    priceSource: PRICE_SOURCE,
    universe: UNIVERSE,
    lastPrices: state ? state.last : {},
    sizing: { startCash: START_CASH, positionUsd: POSITION_USD, fills: "15-minute bar close", fees: 0 },
    counts: {
      total: c(), trades: c(null, "BUY") + c(null, "SELL"), holds: c(null, "HOLD"),
      live: c("live"), liveTrades: c("live", "BUY") + c("live", "SELL"), replay: c("replay"),
    },
    agents,
  };
}

async function getState(env) {
  const row = await env.DB.prepare("SELECT v FROM meta WHERE k = 'snapshot'").first();
  if (row) return JSON.parse(row.v);
  return buildState(env, nowSec());
}

async function getLog(env, url) {
  const q = url.searchParams;
  const where = [];
  const args = [];
  const agent = q.get("agent");
  if (agent && AGENTS.some((a) => a.id === agent)) { where.push("agent = ?"); args.push(agent); }
  const mode = q.get("mode");
  if (mode === "live" || mode === "replay") { where.push("mode = ?"); args.push(mode); }
  const action = (q.get("action") || "").toUpperCase();
  if (action === "TRADES") where.push("action != 'HOLD'");
  else if (["BUY", "SELL", "HOLD"].includes(action)) { where.push("action = ?"); args.push(action); }
  const before = parseInt(q.get("before") || "", 10);
  if (Number.isFinite(before) && before > 0) { where.push("id < ?"); args.push(before); }
  let limit = parseInt(q.get("limit") || "50", 10);
  if (!Number.isFinite(limit) || limit < 1) limit = 50;
  limit = Math.min(limit, 200);
  const sql = `SELECT * FROM decisions ${where.length ? "WHERE " + where.join(" AND ") : ""} ORDER BY id DESC LIMIT ?`;
  const rows = (await env.DB.prepare(sql).bind(...args, limit).all()).results.map(shape);
  return json({ paperOnly: "PAPER ONLY — no real money", rows, nextBefore: rows.length === limit ? rows[rows.length - 1].id : null }, 200, 15);
}

async function admin(req, env, url) {
  const auth = req.headers.get("authorization") || "";
  if (!env.ADMIN_TOKEN || req.method !== "POST" || !safeEq(auth, "Bearer " + env.ADMIN_TOKEN)) return json({ error: "not_found" }, 404);
  if (url.pathname === "/api/admin/run") return json(await tick(env, "admin"));
  if (url.pathname === "/api/admin/reset") {
    await env.DB.batch(["DELETE FROM decisions", "DELETE FROM equity", "DELETE FROM runs", "DELETE FROM meta"].map((s) => env.DB.prepare(s)));
    return json(await tick(env, "admin"));
  }
  return json({ error: "not_found" }, 404);
}

// ---------------------------------------------------------------- helpers
function shape(d) {
  if (!d) return null;
  return { id: d.id, t: d.t, agent: d.agent, symbol: d.symbol, action: d.action, qty: d.qty, price: d.price, value: d.value, reason: d.reason, pnl: d.pnl, pnlPct: d.pnl_pct, mode: d.mode, createdAt: d.created_at };
}

function downsample(points, max) {
  if (points.length <= max) return points;
  const out = [];
  const step = (points.length - 1) / (max - 1);
  for (let i = 0; i < max; i++) out.push(points[Math.round(i * step)]);
  return out;
}

const memo = new Map();
async function cached(key, ttlSec, fn) {
  const hit = memo.get(key);
  const now = Date.now();
  if (hit && now - hit.at < ttlSec * 1000) return json(hit.body, 200, ttlSec);
  const body = await fn();
  memo.set(key, { at: now, body });
  return json(body, 200, ttlSec);
}

function safeEq(a, b) {
  if (a.length !== b.length) return false;
  let x = 0;
  for (let i = 0; i < a.length; i++) x |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return x === 0;
}

function cors() {
  return {
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Methods": "GET, HEAD, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type",
    "Access-Control-Max-Age": "86400",
  };
}

function json(body, status = 200, maxAge = 0) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": maxAge ? `public, max-age=${maxAge}` : "no-store",
      "X-Content-Type-Options": "nosniff",
      ...cors(),
    },
  });
}

const nowSec = () => Math.floor(Date.now() / 1000);
