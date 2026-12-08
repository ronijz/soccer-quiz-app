// POST /api/daily   { action: "state" | "guess" | "hint" | "giveup", name?, k?, day? }
// The ranked Daily runs on the server: the browser never knows the answer until the game ends,
// every guess is checked here, and points are calculated here (never sent by the browser).
import { cmd, pipe, toObject } from "../lib/redis.mjs";
import { allow, body, clientIp, handler, json, playerId, tokenFrom } from "../lib/http.mjs";
import {
  HINT_AT, MAX_GUESSES, anomaly, compare, dailyTarget, dayOf, finishDay, hintValue, loadData,
  nextDayAt, parseProfile, playerView, profileFields, runView, settleMissedDays, statsView, weekOf,
} from "../lib/game.mjs";
import { recordPoints, removeFromBoards } from "../lib/boards.mjs";

const GAME_TTL = 3 * 86400;
const BAN_AFTER_FLAGS = 5;

export default handler(async (req, context) => {
  if (req.method !== "POST") return json({ error: "method" }, 405);
  const token = tokenFrom(req);
  if (!token) return json({ error: "auth" }, 401);
  if (!(await allow("ip:" + clientIp(req, context), 300, 60))) return json({ error: "rate" }, 429);

  const pid = await playerId(token, true);
  if (!(await allow("d:" + pid, 60, 60))) return json({ error: "rate" }, 429);

  const b = await body(req);
  const data = await loadData(new URL(req.url).origin);
  const { C, byName } = data;
  const day = dayOf();
  const target = await dailyTarget(day, data);
  const gKey = `g:${day}:${pid}`;
  const [gRaw, pRaw] = await pipe([["GET", gKey], ["HGETALL", "p:" + pid]]);
  const p = parseProfile(toObject(pRaw));
  let g = gRaw ? JSON.parse(gRaw) : null;
  let gChanged = false, pChanged = false;
  const events = {};

  // Days skipped since the last game cost lives (only while a run is active)
  const rdBefore = p.rd;
  const s = settleMissedDays(p, day);
  if (p.rd !== rdBefore) pChanged = true;
  if (s.missed) Object.assign(events, s);

  if (!g) { g = { start: Date.now(), guesses: [], ts: [], hints: [], done: false, won: false }; gChanged = true; }
  // Guesses are stored by player name (older games stored list positions, which change
  // whenever players.json is rebuilt: those can't be shown any more, but still count).

  const action = b.action || "state";
  if (b.day && b.day !== day && action !== "state") events.newDay = true; // the day rolled over: just send today's state
  else if (!g.done && action === "guess") {
    const gp = typeof b.name === "string" && byName.get(b.name);
    if (!gp) return json({ error: "bad_guess" }, 400);
    if (!g.guesses.includes(gp.name)) {
      g.guesses.push(gp.name); g.ts.push(Date.now()); gChanged = true;
      if (gp === target) { g.done = true; g.won = true; }
      else if (g.guesses.length >= MAX_GUESSES) g.done = true;
    }
  } else if (!g.done && action === "hint") {
    const k = b.k, misses = g.guesses.length;
    if ([0, 1, 2].includes(k) && misses >= HINT_AT[k] && !g.hints.includes(k)) { g.hints.push(k); gChanged = true; }
  } else if (!g.done && action === "giveup") {
    g.done = true; g.gaveUp = true; gChanged = true;
  }

  // The game just ended: score it once, on the server
  if (g.done && !g.result) {
    const flag = anomaly(g, p);
    const r = finishDay(p, day, g.won, g.guesses.length, g.hints.length > 0);
    if (flag) {
      r.flagged = true;
      p.flags += 1;
      if (p.flags >= BAN_AFTER_FLAGS && !p.banned) { p.banned = 1; await removeFromBoards(pid, weekOf(day)); }
      console.warn(`flagged ${pid} on ${day}: ${flag}`);
    } else {
      await recordPoints(pid, p, day, r.points);
    }
    g.result = r; gChanged = true; pChanged = true;
  }

  const writes = [];
  if (gChanged) writes.push(["SET", gKey, JSON.stringify(g), "EX", GAME_TTL]);
  if (pChanged) writes.push(["HSET", "p:" + pid, ...profileFields(p)]);
  if (writes.length) await pipe(writes);

  const t = target;
  return json({
    day, nextAt: nextDayAt(),
    guesses: g.guesses.map(n => byName.get(n)).filter(Boolean).map(p => ({ p: playerView(p), c: compare(p, t, C) })),
    tries: g.guesses.length,
    hints: HINT_AT.map((at, k) => ({
      at, used: g.hints.includes(k),
      value: g.hints.includes(k) || g.done ? hintValue(k, t, C) : null,
    })),
    done: g.done, won: g.won, gaveUp: !!g.gaveUp,
    target: g.done ? playerView(target) : null,
    result: g.result || null,
    run: runView(p), stats: statsView(p),
    named: !!p.name, events,
  });
});

export const config = { path: "/api/daily" };
