// The ONE place for launch-day values. Launch morning: set `ca` and `ponsUrl`, redeploy (~1 min).
// Any link left as null is hidden on the page (never shown as a dead link).
window.COIN = {
  ticker: "PAPR",   // coin ticker (no $). Placeholder — change if you pick a different one.
  ca: null,         // contract address on Robinhood Chain; null = "launching today on Pons"
  ponsUrl: null,    // the coin's Pons page, e.g. "https://ponsfamily.com/launchpad/<ca>"; null = Buy disabled
};

window.SITE = {
  labsName: "Lowfloat Labs",
  // Read-only public API. "" = this site's own /api/* (proxied to the Worker). No secrets live in the front end.
  apiBase: "",
  explorerBase: "https://robinhoodchain.blockscout.com/address/", // CA is appended
  ponsHome: "https://ponsfamily.com",
  githubUrl: "https://github.com/offbyone-labs/lowfloat-paper-agent", // public source (anonymous Lowfloat account); null = link hidden
  xUrl: null,       // e.g. "https://x.com/<handle>"; null = link hidden
};
