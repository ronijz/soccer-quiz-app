// A tiny in-memory stand-in for Upstash's REST API, used only by the tests.
import { createServer } from "node:http";

export function startMockUpstash(port = 0) {
  const kv = new Map(), hashes = new Map(), zsets = new Map();
  const z = k => zsets.get(k) || (zsets.set(k, new Map()), zsets.get(k));
  const h = k => hashes.get(k) || (hashes.set(k, new Map()), hashes.get(k));
  const sorted = k => [...z(k).entries()].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? 1 : -1));

  function run([c, ...a]) {
    switch (c.toUpperCase()) {
      case "GET": return kv.has(a[0]) ? kv.get(a[0]) : null;
      case "SET": {
        const nx = a.slice(2).map(x => x.toUpperCase()).includes("NX");
        if (nx && kv.has(a[0])) return null;
        kv.set(a[0], a[1]); return "OK";
      }
      case "INCR": { const n = +(kv.get(a[0]) || 0) + 1; kv.set(a[0], String(n)); return n; }
      case "EXPIRE": return 1;
      case "DEL": return a.filter(k => kv.delete(k) | hashes.delete(k) | zsets.delete(k)).length;
      case "HGETALL": return [...h(a[0]).entries()].flat();
      case "HSET": { for (let i = 1; i < a.length; i += 2) h(a[0]).set(a[i], String(a[i + 1])); return (a.length - 1) / 2; }
      case "HMGET": return a.slice(1).map(f => h(a[0]).get(f) ?? null);
      case "ZINCRBY": { const s = (z(a[0]).get(a[2]) || 0) + +a[1]; z(a[0]).set(a[2], s); return String(s); }
      case "ZSCORE": return z(a[0]).has(a[1]) ? String(z(a[0]).get(a[1])) : null;
      case "ZCARD": return z(a[0]).size;
      case "ZREM": return a.slice(1).filter(m => z(a[0]).delete(m)).length;
      case "ZREVRANK": { const i = sorted(a[0]).findIndex(([m]) => m === a[1]); return i < 0 ? null : i; }
      case "ZREVRANGE": return sorted(a[0]).slice(+a[1], +a[2] + 1).flatMap(([m, s]) => a[3] ? [m, String(s)] : [m]);
      default: throw new Error("mock: unsupported " + c);
    }
  }

  const server = createServer((req, res) => {
    let data = "";
    req.on("data", d => (data += d));
    req.on("end", () => {
      res.setHeader("content-type", "application/json");
      if (req.headers.authorization !== "Bearer test-token") { res.statusCode = 401; return res.end('{"error":"Unauthorized"}'); }
      try {
        const body = JSON.parse(data);
        const out = req.url === "/pipeline" ? body.map(c => ({ result: run(c) })) : { result: run(body) };
        res.end(JSON.stringify(out));
      } catch (e) { res.statusCode = 400; res.end(JSON.stringify({ error: e.message })); }
    });
  });
  return new Promise(ok => server.listen(port, "127.0.0.1", () =>
    ok({ url: `http://127.0.0.1:${server.address().port}`, close: () => server.close(), kv, zsets, hashes })));
}
