import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { ConfigError, cmd, pipe } from "./redis.mjs";

export const json = (data, status = 200) =>
  new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" },
  });

/** Wraps a handler: turns missing setup into 503 and crashes into 500 (never leaks details). */
export function handler(fn) {
  return async (req, context) => {
    try {
      return await fn(req, context);
    } catch (e) {
      if (e instanceof ConfigError) return json({ error: "not_configured" }, 503);
      console.error(e);
      return json({ error: "server" }, 500);
    }
  };
}

export const sha256 = s => createHash("sha256").update(s).digest("hex");

export function safeEqual(a, b) {
  const x = Buffer.from(String(a)), y = Buffer.from(String(b));
  return x.length === y.length && timingSafeEqual(x, y);
}

/** The browser keeps a random 64-hex secret token; the server only stores its hash. */
export function tokenFrom(req) {
  const m = (req.headers.get("authorization") || "").match(/^Bearer ([a-f0-9]{64})$/);
  return m ? m[1] : null;
}

export async function playerId(token, create) {
  const key = "t:" + sha256(token);
  let pid = await cmd("GET", key);
  if (!pid && create) {
    const fresh = randomBytes(8).toString("hex");
    const [ok, cur] = await pipe([["SET", key, fresh, "NX"], ["GET", key]]);
    pid = ok === "OK" ? fresh : cur;
  }
  return pid || null;
}

export function clientIp(req, context) {
  return context?.ip || req.headers.get("x-nf-client-connection-ip") ||
    (req.headers.get("x-forwarded-for") || "").split(",")[0].trim() || "unknown";
}

/** Fixed-window rate limit. Returns true when the call is allowed. */
export async function allow(bucket, max, windowSec) {
  const w = Math.floor(Date.now() / 1000 / windowSec);
  const key = `rl:${bucket}:${w}`;
  const [n] = await pipe([["INCR", key], ["EXPIRE", key, windowSec + 5]]);
  return n <= max;
}

export async function body(req) {
  try { return await req.json(); } catch { return {}; }
}
