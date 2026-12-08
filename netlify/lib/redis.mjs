// Tiny Upstash Redis client (REST API) – no npm packages needed.
// Secrets come from Netlify environment variables, never from the code.
export class ConfigError extends Error {}

function config() {
  const url = process.env.UPSTASH_REDIS_REST_URL;
  const token = process.env.UPSTASH_REDIS_REST_TOKEN;
  if (!url || !token) throw new ConfigError("UPSTASH_REDIS_REST_URL / UPSTASH_REDIS_REST_TOKEN missing");
  return { url: url.replace(/\/+$/, ""), token };
}

async function post(path, body) {
  const { url, token } = config();
  const res = await fetch(url + path, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({ error: `HTTP ${res.status}` }));
  if (!res.ok && !Array.isArray(data)) throw new Error("Redis: " + (data.error || res.status));
  return data;
}

/** One command: await cmd("SET", "key", "value") */
export async function cmd(...args) {
  const data = await post("", args.map(String));
  if (data.error) throw new Error("Redis: " + data.error);
  return data.result;
}

/** Several commands in one round trip: await pipe([["GET","a"],["INCR","b"]]) */
export async function pipe(cmds) {
  if (!cmds.length) return [];
  const data = await post("/pipeline", cmds.map(c => c.map(String)));
  return data.map(r => {
    if (r.error) throw new Error("Redis: " + r.error);
    return r.result;
  });
}

/** HGETALL returns [k1, v1, k2, v2...] over REST: turn it into an object */
export function toObject(flat) {
  const o = {};
  if (Array.isArray(flat)) for (let i = 0; i < flat.length; i += 2) o[flat[i]] = flat[i + 1];
  else if (flat && typeof flat === "object") Object.assign(o, flat);
  return o;
}
