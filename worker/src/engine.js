// Lowfloat Labs — Paper-Trading Agent engine.
// Pure, deterministic, no I/O. PAPER ONLY — no real money ever moves.
//
// Input: closed 15-minute bars per symbol ({t: unixSeconds, c: close}).
// State: per-agent paper cash, open positions, per-symbol cooldowns,
//        plus a per-symbol cursor so the same bar is never processed twice.

export const UNIVERSE = ["NVDA", "TSLA", "AAPL", "AMZN", "SPY", "GME"];
export const START_CASH = 10000;
export const POSITION_USD = 2000;
export const MIN_BUY_USD = 250;
export const WARMUP_BARS = 26; // need 26 closes for the 1-day high and 20-bar stats
export const COOLDOWN_BARS = 4; // 1 hour on a symbol after selling it
export const BARS_PER_DAY = 26; // 6.5h regular session / 15m

export const AGENTS = [
  {
    id: "glide",
    name: "Glide",
    style: "Momentum",
    rules: {
      buy: "Price is above its 20-bar average AND up at least 0.6% over the last 4 bars (1 hour).",
      sell: "Price drops below its 20-bar average, OR falls 2% from the highest close since entry (trailing stop).",
    },
  },
  {
    id: "plumb",
    name: "Plumb",
    style: "Mean reversion",
    rules: {
      buy: "Price is 2 or more standard deviations below its 20-bar average (z-score ≤ −2.0).",
      sell: "Price returns to its 20-bar average (z-score ≥ 0), OR falls 3% below entry (stop).",
    },
  },
  {
    id: "dipper",
    name: "Dipper",
    style: "Dip buyer",
    rules: {
      buy: "Price closes 2.5% or more below its highest close of the last 26 bars (about 1 trading day).",
      sell: "+2% take-profit, OR −4% stop, OR 2 trading days (52 bars) have passed.",
    },
  },
];

const GLIDE_MIN_RET4 = 0.006;
const GLIDE_TRAIL = 0.02;
const PLUMB_Z_BUY = -2.0;
const PLUMB_STOP = 0.03;
const DIP_DIP = 0.025;
const DIP_TP = 0.02;
const DIP_STOP = 0.04;
const DIP_MAX_BARS = 2 * BARS_PER_DAY;

// ---------- number helpers ----------
export const r2 = (x) => Math.round(x * 100) / 100;
export const r4 = (x) => Math.round(x * 10000) / 10000;
const usd = (x) => (x < 0 ? "-$" : "$") + Math.abs(x).toFixed(2);
const pct = (x, d = 1) => (x >= 0 ? "+" : "") + (x * 100).toFixed(d) + "%";
const px = (x) => "$" + r2(x).toFixed(2);
// Two prices for a comparison: add decimals when they would print identically.
const pxs = (a, b) => {
  for (const d of [2, 3, 4]) {
    const f = Math.pow(10, d);
    if (Math.round(a * f) !== Math.round(b * f) || d === 4) return ["$" + (Math.round(a * f) / f).toFixed(d), "$" + (Math.round(b * f) / f).toFixed(d)];
  }
};
const apct = (x, d = 1) => (Math.abs(x) * 100).toFixed(d) + "%";
const susd = (x) => (x >= 0 ? "+$" : "-$") + Math.abs(x).toFixed(2);

export function newState() {
  const agents = {};
  for (const a of AGENTS) {
    agents[a.id] = { cash: START_CASH, realized: 0, positions: {}, cooldown: {}, trades: 0, wins: 0 };
  }
  return { version: 1, agents, cursor: {}, last: {} };
}

// Indicators at index i using closes[0..i]. Returns null during warmup.
// ts (bar start times) is optional; when given, ret4 is only computed when the 4 bars are
// back-to-back in the same session (exactly 1 hour), otherwise ret4 = null.
export function indicators(closes, i, ts) {
  if (i < WARMUP_BARS - 1) return null;
  const c = closes[i];
  let sum = 0;
  for (let k = i - 19; k <= i; k++) sum += closes[k];
  const sma20 = sum / 20;
  let v = 0;
  for (let k = i - 19; k <= i; k++) v += (closes[k] - sma20) ** 2;
  const std20 = Math.sqrt(v / 20);
  const z = std20 > 0 ? (c - sma20) / std20 : 0;
  const ret4 = ts && ts[i] - ts[i - 4] !== 3600 ? null : c / closes[i - 4] - 1;
  let high26 = -Infinity;
  for (let k = i - 25; k <= i; k++) high26 = Math.max(high26, closes[k]);
  const offHigh = c / high26 - 1; // ≤ 0
  return { c, sma20, std20, z, ret4, high26, offHigh };
}

// Decide for one agent on one symbol at one bar. Returns {action, reason, kind} or null.
export function decide(agentId, sym, ind, pos) {
  const { c, sma20, z, ret4, high26, offHigh } = ind;
  if (agentId === "glide") {
    // compare at 4 decimals so float noise in the average never triggers a trade
    const below = r4(c) < r4(sma20), above = r4(c) > r4(sma20);
    if (pos) {
      const high = Math.max(pos.high, c);
      if (below) {
        const [a, b] = pxs(c, sma20);
        return { action: "SELL", reason: `${sym} fell below its 20-bar average (${a} < ${b}). Momentum is gone, so Glide exits.` };
      }
      if (c <= high * (1 - GLIDE_TRAIL))
        return { action: "SELL", reason: `${sym} is ${apct(c / high - 1)} below its best close since entry (${px(high)}). Trailing stop hit.` };
      return null;
    }
    if (above && ret4 != null && ret4 >= GLIDE_MIN_RET4) {
      const [a, b] = pxs(c, sma20);
      return { action: "BUY", reason: `${sym} is above its 20-bar average (${a} > ${b}) and moved ${pct(ret4, 2)} in the last hour. Momentum entry.` };
    }
    return null;
  }
  if (agentId === "plumb") {
    if (pos) {
      if (z >= 0)
        return { action: "SELL", reason: `${sym} is back at its 20-bar average (z = ${z.toFixed(2)}). The stretch closed, so Plumb takes it.` };
      if (c <= pos.entry * (1 - PLUMB_STOP))
        return { action: "SELL", reason: `${sym} is ${apct(c / pos.entry - 1)} below entry (${px(pos.entry)}). 3% stop hit.` };
      return null;
    }
    if (z <= PLUMB_Z_BUY)
      return { action: "BUY", reason: `${sym} is stretched ${Math.abs(z).toFixed(2)} standard deviations below its 20-bar average (${px(sma20)}). Betting on a snap back.` };
    return null;
  }
  if (agentId === "dipper") {
    if (pos) {
      const chg = c / pos.entry - 1;
      if (chg >= DIP_TP) return { action: "SELL", reason: `${sym} is ${apct(chg)} above entry (${px(pos.entry)}). Take-profit at +2%.` };
      if (chg <= -DIP_STOP) return { action: "SELL", reason: `${sym} is ${apct(chg)} below entry (${px(pos.entry)}). 4% stop hit.` };
      if (pos.bars >= DIP_MAX_BARS) return { action: "SELL", reason: `Held ${sym} for 2 trading days (${pct(chg)}). Time exit.` };
      return null;
    }
    if (offHigh <= -DIP_DIP)
      return { action: "BUY", reason: `${sym} closed ${apct(offHigh)} below its highest close of the last 26 bars (${px(high26)}). Dipper buys the dip.` };
    return null;
  }
  throw new Error("unknown agent " + agentId);
}

// How close each agent is to a buy signal on a symbol (higher = closer). Used for HOLD notes.
function closeness(agentId, ind) {
  if (agentId === "glide") {
    if (ind.ret4 == null) return -Infinity; // first hour of a session: no same-session 1-hour return yet
    return ind.c > ind.sma20 ? ind.ret4 / GLIDE_MIN_RET4 : ind.ret4 / GLIDE_MIN_RET4 - 1;
  }
  if (agentId === "plumb") return ind.z / PLUMB_Z_BUY;
  return -ind.offHigh / DIP_DIP;
}

function holdNote(agentId, sym, ind) {
  if (agentId === "glide")
    return `${sym}: ${pct(ind.ret4, 2)} over the last hour, ${ind.c > ind.sma20 ? "above" : "below"} its 20-bar average (needs above and +0.60%)`;
  if (agentId === "plumb") return `${sym} at z = ${ind.z.toFixed(2)} (needs −2.00 or lower)`;
  return `${sym} ${apct(ind.offHigh)} below its 26-bar high (needs 2.5%)`;
}

export function equityOf(agentState, last) {
  let eq = agentState.cash;
  for (const [sym, p] of Object.entries(agentState.positions)) eq += p.qty * (last[sym]?.c ?? p.entry);
  return r2(eq);
}

/**
 * Process every new closed bar (t > cursor[sym]) in time order.
 * series: { SYM: [{t, c}, ...] } sorted ascending, closed bars only, full lookback.
 * opts: { mode: 'live'|'replay', emitHold: bool }
 * Mutates state. Returns { decisions, equity, newBars }.
 */
export function runBars(state, series, opts = {}) {
  const mode = opts.mode || "live";
  const decisions = [];
  const equity = [];
  const closes = {};
  const times = {};
  const events = [];
  for (const sym of Object.keys(series)) {
    const bars = series[sym];
    closes[sym] = bars.map((b) => b.c);
    times[sym] = bars.map((b) => b.t);
    const cur = state.cursor[sym] ?? -Infinity;
    bars.forEach((b, i) => {
      if (b.t > cur) events.push({ t: b.t, sym, i });
    });
  }
  events.sort((a, b) => a.t - b.t || a.sym.localeCompare(b.sym));

  const traded = new Set();
  const latestInd = {};
  let k = 0;
  while (k < events.length) {
    const t = events[k].t;
    // all symbols' bars at this timestamp
    const group = [];
    while (k < events.length && events[k].t === t) group.push(events[k++]);

    for (const ev of group) {
      const { sym, i } = ev;
      const c = closes[sym][i];
      state.last[sym] = { c, t };
      state.cursor[sym] = t;
      const ind = indicators(closes[sym], i, times[sym]);
      if (ind) latestInd[sym] = { ind, t };

      for (const a of AGENTS) {
        const ag = state.agents[a.id];
        const pos = ag.positions[sym];
        if (pos) pos.bars += 1;
        if (ag.cooldown[sym] > 0) ag.cooldown[sym] -= 1;
        if (!ind) continue;
        if (!pos && ag.cooldown[sym] > 0) continue;

        const d = decide(a.id, sym, ind, pos);
        if (pos) pos.high = Math.max(pos.high, c);
        if (!d) continue;

        if (d.action === "BUY") {
          const spend = Math.min(POSITION_USD, ag.cash);
          if (spend < MIN_BUY_USD) continue; // no paper cash left; signal skipped
          const qty = Math.floor((spend / c) * 1e4) / 1e4; // round down so cost never exceeds cash
          const cost = r2(qty * c);
          ag.cash = r2(ag.cash - cost);
          ag.positions[sym] = { qty, entry: c, entryT: t, high: c, bars: 0 };
          decisions.push({
            t, agent: a.id, symbol: sym, action: "BUY", qty, price: r2(c), value: cost,
            reason: `${d.reason} Bought ${qty} ${sym} for ${usd(cost)} paper.`,
            pnl: null, pnlPct: null, mode,
          });
        } else {
          const proceeds = r2(pos.qty * c);
          const pnl = r2(proceeds - pos.qty * pos.entry);
          const pnlPct = r4(c / pos.entry - 1);
          ag.cash = r2(ag.cash + proceeds);
          ag.realized = r2(ag.realized + pnl);
          ag.trades += 1;
          if (pnl > 0) ag.wins += 1;
          delete ag.positions[sym];
          ag.cooldown[sym] = COOLDOWN_BARS;
          decisions.push({
            t, agent: a.id, symbol: sym, action: "SELL", qty: pos.qty, price: r2(c), value: proceeds,
            reason: `${d.reason} Sold ${pos.qty} ${sym} for ${usd(proceeds)} paper (P&L ${susd(pnl)}).`,
            pnl, pnlPct, mode,
          });
        }
        traded.add(a.id);
      }
    }
    for (const a of AGENTS) equity.push({ t, agent: a.id, equity: equityOf(state.agents[a.id], state.last) });
  }

  if (opts.emitHold && events.length) {
    const tLast = events[events.length - 1].t;
    for (const a of AGENTS) {
      if (traded.has(a.id)) continue;
      const ag = state.agents[a.id];
      let best = null;
      const cashBlocked = [];
      const cooling = [];
      let waitingHour = false;
      for (const [sym, { ind }] of Object.entries(latestInd)) {
        if (ag.positions[sym]) continue;
        if (ag.cooldown[sym] > 0) { cooling.push(`${sym} (${ag.cooldown[sym]} bar${ag.cooldown[sym] === 1 ? "" : "s"} left)`); continue; }
        const d = decide(a.id, sym, ind, null);
        if (d && d.action === "BUY") { cashBlocked.push(sym); continue; } // signal met but skipped for cash
        const s = closeness(a.id, ind);
        if (s === -Infinity) { waitingHour = true; continue; }
        if (!best || s > best.s) best = { sym, s, ind };
      }
      const holding = Object.keys(ag.positions);
      let reason = holding.length ? `Holding ${holding.join(", ")}; no exit rule triggered. ` : "";
      if (cashBlocked.length)
        reason += `Buy signal on ${cashBlocked.join(", ")}, but only ${usd(ag.cash)} paper cash is left (minimum ${usd(MIN_BUY_USD)}), so it was skipped. `;
      if (cooling.length) reason += `Cooling down after selling ${cooling.join(", ")}. `;
      if (best) reason += `No new entry. Closest: ${holdNote(a.id, best.sym, best.ind)}.`;
      else if (a.id === "glide" && waitingHour) reason += "No new entry. Waiting for a full same-session hour of bars to measure momentum.";
      else reason += "No new entry.";
      decisions.push({ t: tLast, agent: a.id, symbol: holding.length ? holding.join(", ") : "—", action: "HOLD", qty: null, price: null, value: null, reason, pnl: null, pnlPct: null, mode });
    }
  }

  return { decisions, equity, newBars: events.length };
}
