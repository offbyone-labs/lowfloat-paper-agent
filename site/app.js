// Lowfloat Labs — Paper Agent front end. Reads the public Worker API; no keys, no wallets.
(function () {
  "use strict";
  const COIN = window.COIN || {};
  const SITE = window.SITE || {};
  const API = (SITE.apiBase || "").replace(/\/$/, "");
  const STAMP = "PAPER ONLY — no real money";
  const BAR = 900;
  const REFRESH_MS = 60000;
  const PAGE = 40;

  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

  // ---------------------------------------------------------------- formatting
  const money = (x) => (x < 0 ? "-$" : "$") + Math.abs(x).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const smoney = (x) => (x > 0 ? "+" : x < 0 ? "-" : "") + "$" + Math.abs(x).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const spct = (x, d = 2) => (x > 0 ? "+" : "") + (x * 100).toFixed(d) + "%";
  const cls = (x) => (x > 0 ? "up" : x < 0 ? "down" : "");
  const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  const pad = (n) => String(n).padStart(2, "0");
  const hm = (sec) => { const d = new Date(sec * 1000); return `${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`; };
  const dayhm = (sec) => { const d = new Date(sec * 1000); return `${MON[d.getUTCMonth()]} ${pad(d.getUTCDate())} ${hm(sec)}`; };
  function ago(sec) {
    const s = Math.max(0, Math.floor(Date.now() / 1000 - sec));
    if (s < 60) return "just now";
    if (s < 3600) return Math.floor(s / 60) + " min ago";
    if (s < 86400) return Math.floor(s / 3600) + " h ago";
    return Math.floor(s / 86400) + " d ago";
  }

  // ---------------------------------------------------------------- config, links, CA strip
  function applyConfig() {
    const ticker = "$" + String(COIN.ticker || "TICKER").replace(/^\$/, "");
    $$("[data-ticker]").forEach((e) => (e.textContent = ticker));
    if (SITE.labsName) $$("[data-labs]").forEach((e) => (e.textContent = SITE.labsName));

    const links = { github: SITE.githubUrl, x: SITE.xUrl };
    $$("[data-link]").forEach((a) => {
      const href = links[a.dataset.link];
      if (href) { a.href = href; a.hidden = false; a.target = "_blank"; a.rel = "noopener"; }
      else a.remove();
    });

    // Test hook: on localhost only, ?ca=0x… previews the launched state. Production always reads config.js.
    let ca = COIN.ca;
    let ponsUrl = COIN.ponsUrl;
    const local = /^(localhost|127\.0\.0\.1|\[::1\])$/.test(location.hostname);
    const qp = new URLSearchParams(location.search);
    if (local && qp.get("ca")) { ca = qp.get("ca"); ponsUrl = ponsUrl || `${SITE.ponsHome || "https://ponsfamily.com"}/launchpad/${ca}`; }

    const caEl = $("[data-ca]");
    const copy = $("[data-copy]");
    const buy = $("[data-buy]");
    const exp = $("[data-explorer]");
    const pons = $("[data-ponslink]");
    if (ca) {
      caEl.textContent = ca;
      caEl.title = ca;
      copy.disabled = false;
      copy.addEventListener("click", async () => {
        const label = copy.querySelector("span");
        try {
          await navigator.clipboard.writeText(ca);
          label.textContent = "Copied";
        } catch (_) {
          const r = document.createRange(); r.selectNodeContents(caEl);
          const s = getSelection(); s.removeAllRanges(); s.addRange(r);
          let ok = false;
          try { ok = document.execCommand("copy"); } catch (_) {}
          label.textContent = ok ? "Copied" : "Selected — press Ctrl/Cmd+C";
        }
        setTimeout(() => (label.textContent = "Copy CA"), 1800);
      });
      if (SITE.explorerBase) enable(exp, SITE.explorerBase + ca);
    } else {
      caEl.textContent = "launching today on Pons";
    }
    if (ponsUrl) { enable(buy, ponsUrl); pons.href = ponsUrl; }
    else if (SITE.ponsHome) pons.href = SITE.ponsHome;
  }
  function enable(a, href) {
    a.href = href;
    a.classList.remove("is-disabled");
    a.removeAttribute("aria-disabled");
    a.removeAttribute("tabindex");
  }

  // ---------------------------------------------------------------- live clock
  function clock() {
    const d = new Date();
    $("[data-clock]").textContent = `${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())} UTC`;
  }

  // ---------------------------------------------------------------- data
  async function api(path) {
    const ctrl = new AbortController();
    const to = setTimeout(() => ctrl.abort(), 12000);
    try {
      const res = await fetch(API + path, { signal: ctrl.signal, headers: { Accept: "application/json" } });
      if (!res.ok) throw new Error("HTTP " + res.status);
      return await res.json();
    } finally {
      clearTimeout(to);
    }
  }

  let state = null;
  let apiDown = false;

  async function loadState() {
    try {
      state = await api("/api/state");
      apiDown = false;
      $("[data-error]").hidden = true;
      renderLive();
      renderAgents();
      renderStats();
    } catch (e) {
      apiDown = true;
      const box = $("[data-error]");
      box.hidden = false;
      box.textContent = state
        ? `Can't reach the agent API right now. Showing the last data received at ${hm(state.generatedAt)} UTC; retrying every 60 seconds.`
        : "Can't reach the agent API right now. Retrying every 60 seconds.";
      $("[data-lastrun]").textContent = "unavailable";
      $("[data-dot]").classList.add("is-warn");
      if (!state) $("[data-agents]").innerHTML = "";
    }
  }

  function renderLive() {
    const lr = state.lastRun;
    const dot = $("[data-dot]");
    const el = $("[data-lastrun]");
    if (apiDown) { el.textContent = "unavailable"; dot.classList.add("is-warn"); return; }
    if (!lr) { el.textContent = "not run yet"; return; }
    const stale = Date.now() / 1000 - lr.t > 40 * 60;
    let txt = `${hm(lr.t)} UTC (${ago(lr.t)})`;
    if (lr.status === "error") txt += " · price fetch failed, retrying";
    else if (lr.status === "idle") txt += lr.note === "market closed" ? " · market closed, no new bars" : " · no new bars";
    else {
      const n = Math.round(lr.new_bars / (state.universe.length || 1));
      txt += lr.note ? ` · ${lr.note}` : ` · ${n} new 15-min bar${n === 1 ? "" : "s"}`;
    }
    if (stale) txt += " · cron overdue";
    el.textContent = txt;
    dot.classList.toggle("is-warn", lr.status === "error" || stale);

    const m = state.market;
    const mel = $("[data-market]");
    if (m && m.start && m.end) {
      const now = Date.now() / 1000;
      const open = now >= m.start && now < m.end;
      mel.textContent = open
        ? `open · agents act on each closed 15-min bar until ${hm(m.end)} UTC`
        : `closed · agents act on US market days, ${hm(m.start)}–${hm(m.end)} UTC`;
    } else mel.textContent = "unknown";
  }

  function mood(d) {
    if (!d) return "idle";
    if (d.action === "BUY") return "up";
    if (d.action === "SELL") return d.pnl > 0 ? "up" : "down";
    return "idle";
  }

  function spark(curve, start) {
    if (!curve || curve.length < 2) return `<p class="muted small">The equity curve starts after the first bars are processed.</p>`;
    const W = 240, H = 56, P = 4;
    const ys = curve.map((p) => p[1]).concat([start]);
    let lo = Math.min(...ys), hi = Math.max(...ys);
    if (hi - lo < 1) { hi += 1; lo -= 1; }
    const t0 = curve[0][0], t1 = curve[curve.length - 1][0];
    // x by index keeps nights and weekends from flattening the line
    const x = (i) => P + (i / (curve.length - 1)) * (W - 2 * P);
    const y = (v) => H - P - ((v - lo) / (hi - lo)) * (H - 2 * P);
    const d = curve.map((p, i) => `${i ? "L" : "M"}${x(i).toFixed(1)} ${y(p[1]).toFixed(1)}`).join(" ");
    const last = curve[curve.length - 1][1];
    const col = last >= start ? "#1F4FD8" : "#B3261E";
    return `<div class="spark-wrap">
      <svg class="spark" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" role="img" aria-label="Paper equity curve from ${money(curve[0][1])} to ${money(last)}">
        <line x1="${P}" x2="${W - P}" y1="${y(start).toFixed(1)}" y2="${y(start).toFixed(1)}" stroke="#8A9099" stroke-width="1" stroke-dasharray="3 3" vector-effect="non-scaling-stroke"/>
        <path d="${d}" fill="none" stroke="${col}" stroke-width="2" stroke-linejoin="round" vector-effect="non-scaling-stroke"/>
      </svg>
      <div class="spark-cap"><span>${dayhm(t0 + BAR)}</span><span>dashed = $10k start</span><span>${dayhm(t1 + BAR)}</span></div>
    </div>`;
  }

  function bubble(a) {
    const d = a.latest;
    if (!d) return `<div class="bubble"><p>No decisions yet. I start as soon as the first closed bars arrive.</p><span class="stamp">${STAMP}</span></div>`;
    const sym = d.action === "HOLD" ? "" : `<strong>${esc(d.symbol)}</strong>`;
    return `<div class="bubble" aria-label="${esc(a.name)}'s latest decision">
      <div class="bubble-head"><span class="act act-${esc(d.action)}">${esc(d.action)}</span>${sym}
        <span class="tag tag-${esc(d.mode)}">${esc(d.mode).toUpperCase()}</span>
        <span class="bubble-time">${dayhm(d.t + BAR)} UTC · ${ago(d.t + BAR)}</span></div>
      <p>${esc(d.reason)}</p>
      <span class="stamp">${STAMP}</span>
    </div>`;
  }

  function renderAgents() {
    const host = $("[data-agents]");
    host.innerHTML = state.agents.map((a) => {
      const pos = a.positions.length
        ? `<ul>${a.positions.map((p) => `<li><span><b>${esc(p.symbol)}</b> ${Number(p.qty).toFixed(2)} @ ${money(p.entry)}</span><span class="${cls(p.upnl)}">${smoney(p.upnl)} (${spct(p.upnlPct, 1)})</span></li>`).join("")}</ul>`
        : `<p class="none">No open positions. All paper cash.</p>`;
      const winTxt = a.closedTrades ? `${a.wins}/${a.closedTrades} wins` : "none yet";
      const replayNote = state.counts && state.counts.replay
        ? `<p class="replay-note"><span class="tag tag-replay">REPLAY</span> Figures include the 5-day replay before launch${state.liveSince ? ` (live since ${dayhm(state.liveSince)} UTC)` : ""}.</p>`
        : "";
      return `<article class="agent-card" aria-labelledby="ag-${esc(a.id)}">
        <div class="agent-top">
          ${window.Characters.svg(a.id, mood(a.latest), esc(a.name + ", " + a.style + " agent"))}
          <div class="agent-id">
            <div class="agent-name" id="ag-${esc(a.id)}">${esc(a.name)}</div>
            <div class="agent-style">${esc(a.style)}</div>
            <div class="agent-eq">${money(a.equity)}<small>paper equity</small></div>
          </div>
        </div>
        ${bubble(a)}
        ${replayNote}
        <dl class="facts">
          <div><dt>Paper P&amp;L</dt><dd class="${cls(a.pnl)}">${smoney(a.pnl)} (${spct(a.pnlPct)})</dd></div>
          <div><dt>Paper cash</dt><dd>${money(a.cash)}</dd></div>
          <div><dt>Realized</dt><dd class="${cls(a.realized)}">${smoney(a.realized)}</dd></div>
          <div><dt>Closed trades</dt><dd>${winTxt}</dd></div>
        </dl>
        ${spark(a.curve, a.startCash)}
        <div class="positions"><h4>Open paper positions (marked at last closed bar)</h4>${pos}</div>
        <details class="rules"><summary>${esc(a.name)}'s rules</summary>
          <p><b>Buy:</b> ${esc(a.rules.buy)}</p><p><b>Sell:</b> ${esc(a.rules.sell)}</p></details>
      </article>`;
    }).join("");
  }

  function renderStats() {
    const c = state.counts;
    if (!c || !c.total) { $("[data-statsec]").hidden = true; return; }
    const since = state.liveSince ? `${dayhm(state.liveSince)} UTC` : "—";
    $("[data-stats]").innerHTML = [
      [c.total.toLocaleString("en-US"), `decisions logged (incl. ${c.replay.toLocaleString("en-US")} replay)`],
      [c.trades.toLocaleString("en-US"), "paper trades incl. replay (buys + sells)"],
      [c.live.toLocaleString("en-US"), `live decisions since ${since}`],
      [String(state.universe.length), "stocks tracked (token reference prices)"],
    ].map(([v, l]) => `<div class="stat"><div class="stat-v">${esc(v)}</div><div class="stat-l">${esc(l)}</div></div>`).join("");
    $("[data-statsec]").hidden = false;
  }

  // ---------------------------------------------------------------- log
  const filters = { agent: "", mode: "", action: "" };
  let logRows = [];
  let nextBefore = null;
  let maxSeen = 0;
  let logGen = 0;
  const NAMES = { glide: "Glide", plumb: "Plumb", dipper: "Dipper" };

  function logQuery(before) {
    const q = new URLSearchParams({ limit: String(PAGE) });
    for (const [k, v] of Object.entries(filters)) if (v) q.set(k, v);
    if (before) q.set("before", String(before));
    return "/api/log?" + q.toString();
  }

  function pnlCell(r) {
    if (r.action === "SELL" && r.pnl != null) return `<span class="${cls(r.pnl)}">${smoney(r.pnl)} (${spct(r.pnlPct, 1)})</span>`;
    if (r.action === "BUY" && state) {
      const ag = state.agents.find((a) => a.id === r.agent);
      const p = ag && ag.positions.find((x) => x.symbol === r.symbol && x.sinceT === r.t);
      if (p) return `<span class="${cls(p.upnl)}">open ${smoney(p.upnl)}</span>`;
      return `<span class="muted">closed</span>`;
    }
    return "";
  }

  function rowHTML(r, isNew) {
    const price = r.price != null ? money(r.price) : "";
    const pnl = pnlCell(r);
    return `<tr class="${r.action === "HOLD" ? "is-hold" : ""} ${isNew ? "row-new" : ""}">
      <td class="t">${dayhm(r.t + BAR)}</td>
      <td class="who">${esc(NAMES[r.agent] || r.agent)}</td>
      <td>${esc(r.symbol)}</td>
      <td><span class="act act-${esc(r.action)}">${esc(r.action)}</span></td>
      <td class="reason">${esc(r.reason)} <span class="tag tag-${esc(r.mode)}">${esc(r.mode).toUpperCase()}</span></td>
      <td class="num ${price ? "" : "is-empty"}" data-label="Price">${price}</td>
      <td class="num ${pnl ? "" : "is-empty"}" data-label="Paper P&amp;L">${pnl}</td>
      <td class="stampcell"><span class="stamp">${STAMP}</span></td>
    </tr>`;
  }

  function renderLog(newIds = new Set()) {
    $("[data-log]").innerHTML = logRows.map((r) => rowHTML(r, newIds.has(r.id))).join("");
    const empty = $("[data-logempty]");
    empty.hidden = logRows.length > 0;
    empty.textContent = filters.mode === "live" || filters.action === "hold"
      ? "No live decisions yet. The cron writes LIVE rows (including HOLD notes) as each 15-minute bar closes during US market hours."
      : "No decisions match this filter yet.";
    $("[data-more]").hidden = !nextBefore;
  }

  async function loadLog() {
    const g = ++logGen;
    const more = $("[data-more]");
    more.disabled = false;
    more.textContent = "Load older decisions";
    try {
      const res = await api(logQuery());
      if (g !== logGen) return;
      logRows = res.rows;
      nextBefore = res.nextBefore;
      maxSeen = Math.max(maxSeen, ...logRows.map((r) => r.id), 0);
      renderLog();
    } catch (_) {
      if (g !== logGen) return;
      logRows = [];
      nextBefore = null;
      renderLog();
      $("[data-logempty]").hidden = false;
      $("[data-logempty]").textContent = "Can't reach the agent API right now. Retrying every 60 seconds.";
    }
  }

  async function refreshLog() {
    const g = logGen;
    try {
      const res = await api(logQuery());
      if (g !== logGen) return;
      const known = new Set(logRows.map((r) => r.id));
      const fresh = res.rows.filter((r) => !known.has(r.id) && r.id > maxSeen);
      // Empty list, or a full page of new rows (we may have missed some): start over from page 1.
      if (!logRows.length || (fresh.length === res.rows.length && res.nextBefore)) { logGen++; logRows = res.rows; nextBefore = res.nextBefore; }
      else if (fresh.length) logRows = fresh.concat(logRows);
      maxSeen = Math.max(maxSeen, ...logRows.map((r) => r.id), 0);
      renderLog(new Set(fresh.map((r) => r.id)));
    } catch (_) { /* keep what is shown; the banner covers API errors */ }
  }

  async function loadMore() {
    const btn = $("[data-more]");
    btn.disabled = true;
    btn.textContent = "Loading…";
    const g = logGen;
    try {
      const res = await api(logQuery(nextBefore));
      if (g !== logGen) return;
      logRows = logRows.concat(res.rows);
      nextBefore = res.nextBefore;
      renderLog();
    } catch (_) {
      if (g !== logGen) return;
      btn.textContent = "Couldn't load. Try again";
      btn.disabled = false;
      return;
    }
    btn.disabled = false;
    btn.textContent = "Load older decisions";
  }

  function wireFilters() {
    $$("[data-filter]").forEach((g) => {
      g.addEventListener("click", (e) => {
        const b = e.target.closest(".fbtn");
        if (!b) return;
        $$(".fbtn", g).forEach((x) => { x.classList.toggle("is-on", x === b); x.setAttribute("aria-pressed", String(x === b)); });
        filters[g.dataset.filter] = b.dataset.v;
        loadLog();
      });
      $$(".fbtn", g).forEach((x) => x.setAttribute("aria-pressed", String(x.classList.contains("is-on"))));
    });
    $("[data-more]").addEventListener("click", loadMore);
  }

  // ---------------------------------------------------------------- boot
  applyConfig();
  clock();
  setInterval(clock, 1000);
  wireFilters();
  loadState().then(loadLog);
  setInterval(() => { loadState().then(refreshLog); }, REFRESH_MS);
  setInterval(() => { if (state) renderLive(); }, 15000);
})();
