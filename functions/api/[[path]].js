// Same-origin API proxy: /api/* on the Pages site → the paper-agent Worker over a service binding.
// The Worker has no public workers.dev address; this is its only public entrance.
export async function onRequest({ request, env }) {
  const url = new URL(request.url);
  const headers = new Headers(request.headers);
  headers.set("x-client-ip", request.headers.get("cf-connecting-ip") || "anon"); // for the Worker's per-IP rate limit
  const target = new URL(url.pathname + url.search, "https://paper-agent.internal");
  return env.API.fetch(new Request(target, { method: request.method, headers, body: request.body, redirect: "manual" }));
}
