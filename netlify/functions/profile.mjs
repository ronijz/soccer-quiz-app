// POST /api/profile  { action: "me" | "claim" | "recover", name?, country?, code? }
// No email, no password: a random secret token in the browser + a 6-character recovery code.
import { randomBytes } from "node:crypto";
import { cmd, pipe, toObject } from "../lib/redis.mjs";
import { allow, body, clientIp, handler, json, playerId, safeEqual, sha256, tokenFrom } from "../lib/http.mjs";
import { dayOf, parseProfile, profileFields, runView, statsView, weekOf } from "../lib/game.mjs";
import { checkCountry, checkName, cleanCode, recoveryCode } from "../lib/names.mjs";
import { creditPending } from "../lib/boards.mjs";

async function view(pid, p) {
  const week = weekOf(dayOf());
  const [wr, ws, ar] = p.name && !p.banned
    ? await pipe([["ZREVRANK", `lb:w:${week}`, pid], ["ZSCORE", `lb:w:${week}`, pid], ["ZREVRANK", "lb:all", pid]])
    : [null, null, null];
  return {
    named: !!p.name, name: p.name || null, country: p.country || null,
    weekRank: wr === null ? null : wr + 1, weekPts: ws === null ? 0 : Math.round(+ws),
    allRank: ar === null ? null : ar + 1,
    run: runView(p), stats: statsView(p),
  };
}

export default handler(async (req, context) => {
  if (req.method !== "POST") return json({ error: "method" }, 405);
  const token = tokenFrom(req);
  if (!token) return json({ error: "auth" }, 401);
  const ip = clientIp(req, context);
  const b = await body(req);

  if (b.action === "recover") {
    if (!(await allow("rec-ip:" + ip, 10, 3600))) return json({ error: "rate" }, 429);
    const n = checkName(b.name);
    if (n.error) return json({ error: "wrong" }, 400);
    if (!(await allow("rec-name:" + n.key, 10, 86400))) return json({ error: "rate" }, 429);
    const pid = await cmd("GET", "n:" + n.key);
    const p = pid ? parseProfile(toObject(await cmd("HGETALL", "p:" + pid))) : null;
    if (!p || !p.recHash || !safeEqual(p.recHash, sha256(pid + ":" + cleanCode(b.code)))) return json({ error: "wrong" }, 400);
    // Bring today's game along, so a second device can't replay the Daily with a fresh account
    const oldPid = await playerId(token, false);
    const day = dayOf(), cmds = [["SET", "t:" + sha256(token), pid]];
    if (oldPid && oldPid !== pid) {
      const g = await cmd("GET", `g:${day}:${oldPid}`);
      if (g) cmds.push(["SET", `g:${day}:${pid}`, g, "NX", "EX", 3 * 86400]);
    }
    await pipe(cmds);
    return json(await view(pid, p));
  }

  const pid = await playerId(token, b.action === "claim");
  if (!pid) return json(await view(null, parseProfile({})));
  const p = parseProfile(toObject(await cmd("HGETALL", "p:" + pid)));

  if (b.action === "claim") {
    if (p.name) return json({ error: "has_name" }, 409);
    if (!(await allow("claim-ip:" + ip, 10, 3600))) return json({ error: "rate" }, 429);
    const n = checkName(b.name);
    if (n.error) return json({ error: n.error }, 400);
    const country = checkCountry(b.country);
    if (!country) return json({ error: "country" }, 400);
    const ok = await cmd("SET", "n:" + n.key, pid, "NX");
    if (ok !== "OK") return json({ error: "taken" }, 409);
    const code = recoveryCode(randomBytes(6));
    Object.assign(p, { name: n.name, country, recHash: sha256(pid + ":" + code), created: new Date().toISOString() });
    if (!p.banned) await creditPending(pid, p, dayOf());
    await cmd("HSET", "p:" + pid, ...profileFields(p));
    return json({ ...(await view(pid, p)), code });
  }

  return json(await view(pid, p));
});

export const config = { path: "/api/profile" };
