import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import {
  newState, runBars, indicators, decide, equityOf, UNIVERSE, START_CASH, AGENTS,
} from "../src/engine.js";
import { cleanBars } from "../src/yahoo.js";

const here = dirname(fileURLToPath(import.meta.url));
const T0 = 1795444200; // a real 09:30 ET bar start
const mk = (closes) => closes.map((c, i) => ({ t: T0 + i * 900, c }));
const flat = (n, v = 100) => Array.from({ length: n }, () => v);

function loadFixtures(now = 1796100000) {
  const out = {};
  for (const s of UNIVERSE) {
    const r = JSON.parse(readFileSync(join(here, "fixtures", s + ".json"), "utf8")).chart.result[0];
    out[s] = cleanBars(r, now);
  }
  return out;
}

test("indicators: null during warmup, correct values after", () => {
  const closes = flat(30);
  assert.equal(indicators(closes, 24), null);
  const ind = indicators(closes, 29);
  assert.equal(ind.sma20, 100);
  assert.equal(ind.z, 0);
  assert.equal(ind.ret4, 0);
  assert.equal(ind.high26, 100);
});

test("glide buys on momentum, exits below SMA20", () => {
  const closes = [...flat(26), 100.2, 100.5, 101, 101.5, 101.6, 99];
  const st = newState();
  const { decisions } = runBars(st, { NVDA: mk(closes) }, { mode: "replay" });
  const g = decisions.filter((d) => d.agent === "glide");
  assert.equal(g[0].action, "BUY");
  assert.equal(g.at(-1).action, "SELL");
  assert.match(g.at(-1).reason, /below its 20-bar average/);
  assert.ok(g.at(-1).pnl < 0);
});

test("plumb buys a 2-sigma stretch and sells at the mean", () => {
  const closes = [...flat(25, 100).map((v, i) => v + (i % 2 ? 0.1 : -0.1)), 98, 98.5, 100.2];
  const st = newState();
  const { decisions } = runBars(st, { TSLA: mk(closes) }, { mode: "replay" });
  const p = decisions.filter((d) => d.agent === "plumb");
  assert.equal(p[0].action, "BUY");
  assert.equal(p[0].price, 98);
  assert.equal(p[1].action, "SELL");
  assert.ok(p[1].pnl > 0);
});

test("dipper buys a 2.5% dip and takes profit at +2%", () => {
  const closes = [...flat(26, 100), 97.4, 99.5];
  const st = newState();
  const { decisions } = runBars(st, { GME: mk(closes) }, { mode: "replay" });
  const s = decisions.filter((d) => d.agent === "dipper");
  assert.deepEqual(s.map((d) => d.action), ["BUY", "SELL"]);
  assert.match(s[1].reason, /Take-profit/);
});

test("cash accounting: flat after round trip means cash = start + realized", () => {
  const closes = [...flat(26, 100), 97.4, 99.5];
  const st = newState();
  runBars(st, { GME: mk(closes) }, { mode: "replay" });
  const a = st.agents.dipper;
  assert.equal(Object.keys(a.positions).length, 0);
  assert.ok(Math.abs(a.cash - (START_CASH + a.realized)) < 0.011);
});

test("never processes the same bar twice", () => {
  const fx = loadFixtures();
  const st = newState();
  const first = runBars(st, fx, { mode: "replay" });
  assert.ok(first.newBars > 0);
  const again = runBars(st, fx, { mode: "live", emitHold: true });
  assert.equal(again.newBars, 0);
  assert.equal(again.decisions.length, 0);
});

test("incremental runs give identical decisions to one batch run", () => {
  const fx = loadFixtures();
  const batch = runBars(newState(), fx, { mode: "replay" }).decisions;
  const st = newState();
  const inc = [];
  const ts = [...new Set(Object.values(fx).flat().map((b) => b.t))].sort((a, b) => a - b);
  for (let k = 0; k < ts.length; k += 7) {
    const cut = ts[Math.min(k + 6, ts.length - 1)];
    const partial = Object.fromEntries(Object.entries(fx).map(([s, b]) => [s, b.filter((x) => x.t <= cut)]));
    inc.push(...runBars(st, partial, { mode: "replay" }).decisions);
  }
  assert.deepEqual(inc, batch);
});

test("real 5-day replay: valid decisions, cash never negative, equity consistent", () => {
  const fx = loadFixtures();
  const st = newState();
  const { decisions, equity } = runBars(st, fx, { mode: "replay" });
  for (const d of decisions) {
    assert.ok(["BUY", "SELL"].includes(d.action));
    assert.ok(d.reason.length > 30);
    assert.ok(Number.isFinite(d.price) && d.price > 0);
    if (d.action === "SELL") assert.ok(Number.isFinite(d.pnl));
  }
  for (const a of AGENTS) {
    const ag = st.agents[a.id];
    assert.ok(ag.cash >= 0);
    const last = equity.filter((e) => e.agent === a.id).at(-1);
    assert.equal(last.equity, equityOf(ag, st.last));
  }
  console.log(`replay: ${decisions.length} trades`,
    AGENTS.map((a) => `${a.id}=${equityOf(st.agents[a.id], st.last)}`).join(" "));
});

test("HOLD notes are emitted once per agent when nothing trades", () => {
  const st = newState();
  const series = { SPY: mk(flat(30)) };
  runBars(st, { SPY: series.SPY.slice(0, 29) }, { mode: "replay" });
  const { decisions } = runBars(st, series, { mode: "live", emitHold: true });
  assert.equal(decisions.length, 3);
  assert.ok(decisions.every((d) => d.action === "HOLD" && d.mode === "live" && /Closest: SPY/.test(d.reason)));
});

test("cleanBars drops unclosed bars, the 16:00 print and nulls", () => {
  const r = {
    meta: { gmtoffset: -18000 },
    timestamp: [T0, T0 + 900, T0 + 1800, T0 + 23400, T0 + 2700],
    indicators: { quote: [{ close: [1, null, 3, 4, 5] }] },
  };
  const out = cleanBars(r, T0 + 2700 + 899);
  assert.deepEqual(out.map((b) => b.c), [1, 3]);
});

test("decide never buys while holding and never sells without a position", () => {
  const ind = { c: 90, sma20: 100, std20: 2, z: -5, ret4: 0.05, high26: 100, offHigh: -0.1 };
  for (const a of AGENTS) {
    const d = decide(a.id, "X", ind, null);
    if (d) assert.equal(d.action, "BUY");
    const s = decide(a.id, "X", ind, { qty: 1, entry: 100, high: 100, bars: 0 });
    if (s) assert.equal(s.action, "SELL");
  }
});

test("glide ignores a 4-bar return that spans an overnight gap", () => {
  // 26 flat bars, then the next bar starts a new session (big time gap) with a +2% gap-up
  const bars = mk(flat(26));
  bars.push({ t: bars[25].t + 17.5 * 3600, c: 102 });
  const st = newState();
  const { decisions } = runBars(st, { NVDA: bars }, { mode: "replay" });
  assert.equal(decisions.filter((d) => d.agent === "glide").length, 0);
  const ind = indicators(bars.map((b) => b.c), 26, bars.map((b) => b.t));
  assert.equal(ind.ret4, null);
});

test("HOLD note reports cooldown instead of a met-but-skipped rule", () => {
  // Dipper buys a dip, stops out, then the dip persists during cooldown
  const closes = [...flat(26, 100), 97.4, 93.4];
  const st = newState();
  runBars(st, { GME: mk(closes) }, { mode: "replay" });
  assert.ok(st.agents.dipper.cooldown.GME > 0);
  const more = mk([...closes, 93.3]);
  const { decisions } = runBars(st, { GME: more }, { mode: "live", emitHold: true });
  const d = decisions.find((x) => x.agent === "dipper");
  assert.equal(d.action, "HOLD");
  assert.match(d.reason, /Cooling down after selling GME/);
  assert.doesNotMatch(d.reason, /Closest: GME/);
});

test("HOLD note says when a buy signal was skipped for lack of paper cash", () => {
  const st = newState();
  st.agents.dipper.cash = 100;
  const closes = [...flat(26, 100), 97.0];
  runBars(st, { GME: mk(closes.slice(0, 26)) }, { mode: "replay" });
  const { decisions } = runBars(st, { GME: mk(closes) }, { mode: "live", emitHold: true });
  const d = decisions.find((x) => x.agent === "dipper");
  assert.equal(d.action, "HOLD");
  assert.match(d.reason, /Buy signal on GME, but only \$100\.00 paper cash/);
});

test("cash-capped buys never overspend", () => {
  const st = newState();
  st.agents.plumb.cash = 333.33;
  const closes = [...flat(25, 100).map((v, i) => v + (i % 2 ? 0.1 : -0.1)), 97.77];
  runBars(st, { TSLA: mk(closes) }, { mode: "replay" });
  assert.ok(st.agents.plumb.cash >= 0);
  assert.ok(st.agents.plumb.positions.TSLA);
});

test("cleanBars drops the half-day 13:00 closing print using tradingPeriods", () => {
  const r = JSON.parse(readFileSync(join(here, "fixtures", "GME.json"), "utf8")).chart.result[0];
  const bars = cleanBars(r, 1796100000);
  assert.ok(!bars.some((b) => b.t === 1795802400));
  const perDay = {};
  for (const b of bars) { const d = new Date(b.t * 1000).toISOString().slice(0, 10); perDay[d] = (perDay[d] || 0) + 1; }
  assert.equal(perDay["2026-11-27"], 14);
  assert.equal(perDay["2026-11-30"], 26);
});

test("a flat series never triggers a Glide trade from float noise", () => {
  const st = newState();
  st.agents.glide.positions.NVDA = { qty: 1, entry: 100.13, entryT: T0, high: 100.13, bars: 1 };
  const { decisions } = runBars(st, { NVDA: mk(flat(30, 100.13)) }, { mode: "replay" });
  assert.equal(decisions.filter((d) => d.agent === "glide").length, 0);
});

test("fully invested Glide HOLD note does not claim it is waiting for the first hour", () => {
  const st = newState();
  st.agents.glide.cash = 100;
  const closes = [...flat(26, 100), 100.2, 100.5, 101, 101.5];
  runBars(st, { GME: mk(closes.slice(0, 29)) }, { mode: "replay" });
  const { decisions } = runBars(st, { GME: mk(closes) }, { mode: "live", emitHold: true });
  const d = decisions.find((x) => x.agent === "glide");
  assert.match(d.reason, /Buy signal on GME/);
  assert.doesNotMatch(d.reason, /Waiting for a full same-session hour/);
});
