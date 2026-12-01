-- Lowfloat Labs Paper-Trading Agent — D1 schema. PAPER ONLY — no real money.
CREATE TABLE IF NOT EXISTS decisions (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  t          INTEGER NOT NULL,          -- bar start (unix seconds) the decision was made on
  agent      TEXT    NOT NULL,          -- glide | plumb | dipper
  symbol     TEXT    NOT NULL,
  action     TEXT    NOT NULL,          -- BUY | SELL | HOLD
  qty        REAL,
  price      REAL,
  value      REAL,
  reason     TEXT    NOT NULL,
  pnl        REAL,                      -- realized paper P&L (SELL rows)
  pnl_pct    REAL,
  mode       TEXT    NOT NULL,          -- live | replay
  created_at INTEGER NOT NULL           -- when the worker wrote the row
);
CREATE INDEX IF NOT EXISTS idx_decisions_agent ON decisions(agent, id);
CREATE INDEX IF NOT EXISTS idx_decisions_mode ON decisions(mode, id);
-- Makes overlapping runs (cron + manual) idempotent.
CREATE UNIQUE INDEX IF NOT EXISTS idx_decisions_uniq ON decisions(t, agent, symbol, action);

CREATE TABLE IF NOT EXISTS equity (
  t      INTEGER NOT NULL,
  agent  TEXT    NOT NULL,
  equity REAL    NOT NULL,
  mode   TEXT    NOT NULL,
  PRIMARY KEY (t, agent)
);

CREATE TABLE IF NOT EXISTS runs (
  id        INTEGER PRIMARY KEY AUTOINCREMENT,
  t         INTEGER NOT NULL,
  source    TEXT    NOT NULL,           -- cron | admin
  status    TEXT    NOT NULL,           -- ok | idle | error
  new_bars  INTEGER NOT NULL DEFAULT 0,
  decisions INTEGER NOT NULL DEFAULT 0,
  note      TEXT
);

CREATE TABLE IF NOT EXISTS meta (
  k TEXT PRIMARY KEY,
  v TEXT NOT NULL
);
