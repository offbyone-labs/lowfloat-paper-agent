// Price source: Yahoo Finance chart API (free, no key), called server-side only.
// Stock tokens on Robinhood Chain are designed to track their underlying share, so the agents
// use the underlying stock's 15-minute bars as the reference price (on-chain token price: planned).

const HOSTS = ["https://query1.finance.yahoo.com", "https://query2.finance.yahoo.com"];
const BAR = 900; // 15 minutes

export async function fetchChart(sym, range = "5d") {
  let lastErr;
  for (const host of HOSTS) {
    try {
      const url = `${host}/v8/finance/chart/${encodeURIComponent(sym)}?interval=15m&range=${range}&includePrePost=false`;
      const res = await fetch(url, {
        headers: { "User-Agent": "Mozilla/5.0 (compatible; LowfloatPaperAgent/1.0)", Accept: "application/json" },
      });
      if (!res.ok) throw new Error(`${sym} HTTP ${res.status}`);
      const json = await res.json();
      const r = json?.chart?.result?.[0];
      if (!r) throw new Error(`${sym} empty result`);
      return r;
    } catch (e) {
      lastErr = e;
    }
  }
  throw lastErr;
}

// Regular sessions as [{start, end}] from Yahoo's per-day tradingPeriods (handles half-days and DST).
export function sessionsOf(result) {
  const tp = result?.meta?.tradingPeriods;
  if (!tp) return null;
  const flat = (Array.isArray(tp) ? tp.flat(2) : Array.isArray(tp.regular) ? tp.regular.flat(2) : [])
    .filter((p) => p && Number.isFinite(p.start) && Number.isFinite(p.end));
  return flat.length ? flat : null;
}

// Fallback: minute of the New York day, DST-aware.
const nyFmt = new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
function nyMinute(t) {
  const parts = nyFmt.formatToParts(new Date(t * 1000));
  const h = Number(parts.find((p) => p.type === "hour").value);
  const m = Number(parts.find((p) => p.type === "minute").value);
  return h * 60 + m;
}

// Keep only closed regular-session 15-minute bars with a real close.
// A bar is kept when it starts at/after the session open and ends at/before the session close,
// which drops Yahoo's closing print (16:00 on normal days, 13:00 on half-days).
export function cleanBars(result, nowSec) {
  const ts = result.timestamp || [];
  const closes = result.indicators?.quote?.[0]?.close || [];
  const sessions = sessionsOf(result);
  const out = [];
  for (let i = 0; i < ts.length; i++) {
    const t = ts[i];
    const c = closes[i];
    if (c == null || !Number.isFinite(c)) continue;
    if (t % BAR !== 0) continue; // off-grid prints
    if (sessions) {
      if (!sessions.some((s) => t >= s.start && t + BAR <= s.end)) continue;
    } else {
      const mod = nyMinute(t);
      if (mod < 570 || mod >= 960) continue; // 09:30–15:45 bar starts
    }
    if (t + BAR > nowSec) continue; // bar not closed yet
    if (out.length && out[out.length - 1].t === t) continue;
    out.push({ t, c: Math.round(c * 10000) / 10000 });
  }
  return out;
}

export function marketInfo(result, nowSec) {
  const reg = result?.meta?.currentTradingPeriod?.regular;
  if (!reg) return { open: false };
  return { open: nowSec >= reg.start && nowSec < reg.end, start: reg.start, end: reg.end, tz: result.meta.exchangeTimezoneName };
}
