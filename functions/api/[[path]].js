// Same-origin API proxy: /api/* on the Pages site → the paper-agent Worker over a service binding.
// The Worker has no public workers.dev address; this is its only public entrance.
// Read endpoints are cached at the edge for 15 s (bars arrive every 15 min), so bursts of traffic
// are answered from cache instead of reaching the Worker and D1.
const EDGE_TTL = { "/api/state": 15, "/api/log": 15, "/api/health": 5 };

export async function onRequest({ request, env, waitUntil }) {
  const url = new URL(request.url);
  const ttl = request.method === "GET" ? EDGE_TTL[url.pathname] : undefined;
  const cache = ttl ? caches.default : null;
  const key = ttl ? new Request(url.toString(), { method: "GET" }) : null;

  if (cache) {
    const hit = await cache.match(key);
    if (hit) {
      const res = new Response(hit.body, hit);
      res.headers.set("x-edge-cache", "HIT");
      return res;
    }
  }

  const headers = new Headers(request.headers);
  headers.set("x-client-ip", request.headers.get("cf-connecting-ip") || "anon"); // for the Worker's per-IP rate limit
  const target = new URL(url.pathname + url.search, "https://paper-agent.internal");
  const upstream = await env.API.fetch(new Request(target, { method: request.method, headers, body: request.body, redirect: "manual" }));

  if (!cache || upstream.status !== 200) return upstream;
  const res = new Response(upstream.body, upstream);
  res.headers.set("Cache-Control", `public, max-age=${ttl}`);
  waitUntil(cache.put(key, res.clone()));
  res.headers.set("x-edge-cache", "MISS");
  return res;
}
