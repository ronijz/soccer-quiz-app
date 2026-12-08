import { createHmac } from "node:crypto";
import { ConfigError, pipe } from "./redis.mjs";

export const MAX_GUESSES = 8;
export const DAILY_POOL = 300;       // daily players come from the 300 most famous
export const HINT_AT = [2, 4, 6];    // misses needed to unlock hint 0, 1, 2
export const MAX_LIVES = 3;
export const NO_HINT_BONUS = 20;
const DAY = 86400000;

// ------------------------------------------------------------------ time (UTC)
export const dayOf = (ms = Date.now()) => new Date(ms).toISOString().slice(0, 10);
export const nextDayAt = (ms = Date.now()) => {
  const d = new Date(ms);
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + 1);
};
export const addDays = (day, n) => dayOf(Date.parse(day + "T00:00:00Z") + n * DAY);
export const daysBetween = (a, b) => Math.round((Date.parse(b + "T00:00:00Z") - Date.parse(a + "T00:00:00Z")) / DAY);
/** Week id = the Monday (UTC) that starts the week: weekly boards reset Monday 00:00 UTC. */
export const weekOf = day => {
  const d = new Date(day + "T00:00:00Z");
  return addDays(day, -((d.getUTCDay() + 6) % 7));
};

// ------------------------------------------------------------------ data (same files the app uses)
let cache = null;
export async function loadData(origin) {
  if (cache && Date.now() - cache.at < 6 * 3600e3) return cache;
  const get = f => fetch(new URL("/" + f, origin)).then(r => {
    if (!r.ok) throw new Error(`${f}: HTTP ${r.status}`);
    return r.json();
  });
  const [raw, C] = await Promise.all([get("players.json"), get("countries.json")]);
  const P = raw.map(([name, country, pos, born, clubs, cur]) =>
    ({ name, country, pos, born: +born, clubs: clubs ? clubs.split("|") : [], cur: Number.isInteger(cur) ? cur : null }));
  const byName = new Map(P.map(p => [p.name, p]));
  cache = { at: Date.now(), P, C, byName };
  return cache;
}

// ------------------------------------------------------------------ the secret daily player
/** Chosen with a server-only secret, so nobody can work it out from the public files.
 *  Pinned for the day by NAME, so a players.json update (new order, more players) mid-day
 *  can't change the answer. Returns the player object. */
export async function dailyTarget(day, data) {
  const { P, byName } = data;
  const secret = process.env.DAILY_SECRET;
  if (!secret || secret.length < 16) throw new ConfigError("DAILY_SECRET missing or shorter than 16 characters");
  const idx = createHmac("sha256", secret).update("mp-daily:" + day).digest().readUInt32BE(0) % Math.min(DAILY_POOL, P.length);
  const key = "dtn:" + day;
  const [, pinned] = await pipe([["SET", key, P[idx].name, "NX", "EX", 4 * 86400], ["GET", key]]);
  return byName.get(pinned) || P[idx];
}

/** What the browser is told about a guessed player (or the answer, once the game is over). */
export const playerView = p => ({ name: p.name, country: p.country, pos: p.pos, born: p.born, clubs: p.clubs, cur: p.cur });

// ------------------------------------------------------------------ clues (same rules as the browser)
const cont = (C, c) => (C[c] && C[c].cont) || "";
export function compare(g, t, C) {
  const shared = g.clubs.filter(c => t.clubs.includes(c));
  return {
    country: g.country === t.country ? "hit" : cont(C, g.country) && cont(C, g.country) === cont(C, t.country) ? "near" : "",
    pos: g.pos === t.pos ? "hit" : "",
    born: g.born === t.born ? "hit" : Math.abs(g.born - t.born) <= 3 ? "near" : "",
    arrow: t.born > g.born ? "up" : t.born < g.born ? "down" : "",
    clubs: g === t ? "hit" : shared.length ? "near" : "",
    shared,
  };
}
export const hintValue = (k, t, C) => [cont(C, t.country), t.clubs[0] || "", t.name[0]][k];

// ------------------------------------------------------------------ points & the run (lives)
/** Run multiplier: day 1 ×1.0, day 2 ×1.1 ... capped at ×2.0 from day 11. */
export const multFor = runDays => Math.round(Math.min(2, 1 + 0.1 * Math.max(0, runDays - 1)) * 10) / 10;

export function scoreWin(guesses, hintsUsed, mult) {
  const base = 100 - 10 * (guesses - 1);          // 1 guess = 100 ... 8 guesses = 30
  const bonus = hintsUsed ? 0 : NO_HINT_BONUS;
  return { base, bonus, mult, points: Math.round((base + bonus) * mult) };
}

function endRun(p) {
  p.bestRun = Math.max(p.bestRun, p.run);
  p.bestRunPts = Math.max(p.bestRunPts, p.runPts);
  p.run = 0; p.runPts = 0; p.lives = MAX_LIVES;
}

/** Skipped days cost one life each while a run is active. Called before every daily action. */
export function settleMissedDays(p, today) {
  const out = { missed: 0, runEnded: false };
  if (!p.rd || p.rd >= today) return out;
  const gap = daysBetween(p.rd, today) - 1;
  if (gap > 0) {
    if (p.run > 0) {
      p.lives -= gap; out.missed = gap;
      if (p.lives <= 0) { out.runEnded = true; out.lostRun = { days: p.run, pts: p.runPts }; endRun(p); }
    }
    p.rd = addDays(today, -1);
  }
  return out;
}

/** Applies today's finished game to the profile. Returns the result shown to the player. */
export function finishDay(p, today, won, guesses, hintsUsed) {
  let r;
  if (won) {
    p.run += 1;
    r = scoreWin(guesses, hintsUsed, multFor(p.run));
    p.runPts += r.points;
    if (p.run % 7 === 0 && p.lives < MAX_LIVES) { p.lives += 1; r.lifeGained = true; }
    p.wins += 1;
    p["g" + guesses] = (p["g" + guesses] || 0) + 1;
  } else {
    r = { base: 0, bonus: 0, mult: multFor(p.run), points: 0 };
    if (p.run > 0) {
      p.lives -= 1; r.lifeLost = true;
      if (p.lives <= 0) { r.runEnded = true; r.lostRun = { days: p.run, pts: p.runPts }; endRun(p); }
    }
  }
  p.played += 1;
  p.rd = today;
  p.bestRun = Math.max(p.bestRun, p.run);
  p.bestRunPts = Math.max(p.bestRunPts, p.runPts);
  return r;
}

/** Basic anti-cheat: humans need a few seconds to type and pick names. */
export function anomaly(g, p) {
  if (!g.won) return null;
  const total = g.ts[g.ts.length - 1] - g.start;
  if (total < 3000) return "too_fast";
  let quick = 0;
  for (let k = 1; k < g.ts.length; k++) if (g.ts[k] - g.ts[k - 1] < 700) quick++;
  if (quick >= 3) return "machine_speed";
  if (g.guesses.length === 1 && p.played >= 10 && (p.g1 || 0) / p.played > 0.4) return "too_lucky";
  return null;
}

// ------------------------------------------------------------------ profile (Redis hash p:<pid>)
const NUM = ["total", "played", "wins", "run", "runPts", "lives", "bestRun", "bestRunPts", "flags", "banned",
  "pendWkPts", "g1", "g2", "g3", "g4", "g5", "g6", "g7", "g8"];
export function parseProfile(o) {
  const p = { ...o };
  for (const k of NUM) p[k] = +(o[k] || 0);
  if (!o.lives) p.lives = MAX_LIVES;
  return p;
}
export const profileFields = p => Object.entries(p).filter(([, v]) => v !== undefined && v !== null).flat();

export const runView = p => ({ days: p.run, lives: p.lives, maxLives: MAX_LIVES, pts: p.runPts,
  nextMult: multFor(p.run + 1), best: p.bestRun, bestPts: p.bestRunPts });
export const statsView = p => ({ played: p.played, wins: p.wins, total: p.total,
  dist: [1, 2, 3, 4, 5, 6, 7, 8].map(n => p["g" + n] || 0) });
