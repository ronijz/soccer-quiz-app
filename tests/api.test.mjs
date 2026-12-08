// Run with:  npm test      (Node 18+; no packages to install)
// Uses a fake Upstash server and a fake clock, so it never touches your real database.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { readFileSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { startMockUpstash } from "./mock-upstash.mjs";

const ROOT = new URL("../", import.meta.url);
let redis, site, origin, daily, profile, leaderboard;

// ---- fake clock: every test controls "now"
const realNow = Date.now;
let now = Date.parse("2026-12-07T10:00:00Z");   // a Monday
Date.now = () => now;
const wait = ms => (now += ms);
const setDay = (day, hour = 10) => (now = Date.parse(`${day}T${String(hour).padStart(2, "0")}:00:00Z`));

before(async () => {
  redis = await startMockUpstash();
  site = createServer((req, res) => {
    try { res.end(readFileSync(new URL("." + req.url, ROOT))); } catch { res.statusCode = 404; res.end(); }
  });
  await new Promise(ok => site.listen(0, "127.0.0.1", ok));
  origin = `http://127.0.0.1:${site.address().port}`;
  Object.assign(process.env, { UPSTASH_REDIS_REST_URL: redis.url, UPSTASH_REDIS_REST_TOKEN: "test-token", DAILY_SECRET: "test-secret-0123456789abcdef" });
  daily = (await import("../netlify/functions/daily.mjs")).default;
  profile = (await import("../netlify/functions/profile.mjs")).default;
  leaderboard = (await import("../netlify/functions/leaderboard.mjs")).default;
});
after(() => { redis.close(); site.close(); Date.now = realNow; });

// ---- helpers
let ipN = 0;
const newToken = () => randomBytes(32).toString("hex");
async function call(fn, path, token, body, method = "POST") {
  const req = new Request(origin + path, {
    method, body: method === "POST" ? JSON.stringify(body || {}) : undefined,
    headers: token ? { authorization: "Bearer " + token, "content-type": "application/json" } : {},
  });
  const res = await fn(req, { ip: "10.0." + (ipN++ % 250) + ".1" });
  return { status: res.status, data: await res.json() };
}
const D = (token, body) => call(daily, "/api/daily", token, body);
const PR = (token, body) => call(profile, "/api/profile", token, body);
const LB = (token, board) => call(leaderboard, "/api/leaderboard?board=" + board, token, null, "GET");
const today = () => new Date(now).toISOString().slice(0, 10);
const NAMES = JSON.parse(readFileSync(new URL("players.json", ROOT), "utf8")).map(p => p[0]);
const answer = () => redis.kv.get("dtn:" + today());
const wrongs = n => NAMES.slice(50, 950).filter(x => x !== answer()).slice(0, n);

/** Plays today's Daily like a human: `misses` wrong guesses, then the answer (or a loss). */
async function play(token, { misses = 0, win = true, hints = [] } = {}) {
  let r = await D(token, { action: "state" });
  for (const name of wrongs(misses)) { wait(6000); r = await D(token, { action: "guess", name }); }
  for (const k of hints) r = await D(token, { action: "hint", k });
  wait(6000);
  if (win) r = await D(token, { action: "guess", name: answer() });
  else r = await D(token, { action: "giveup" });
  return r.data;
}

// ---- tests
test("needs setup: missing secrets give a clear 503, not a crash", async () => {
  const keep = process.env.DAILY_SECRET; delete process.env.DAILY_SECRET;
  const r = await D(newToken(), { action: "state" });
  process.env.DAILY_SECRET = keep;
  assert.equal(r.status, 503); assert.equal(r.data.error, "not_configured");
});

test("requests without a valid token are refused", async () => {
  assert.equal((await D(null, {})).status, 401);
  assert.equal((await call(daily, "/api/daily", "abc", {})).status, 401);
});

test("the answer stays secret until the game ends", async () => {
  setDay("2026-12-07");
  const t = newToken();
  const s = await D(t, { action: "state" });
  assert.equal(s.status, 200);
  assert.equal(s.data.target, null);
  assert.equal(s.data.hints.every(h => h.value === null), true);
  wait(5000);
  const g = await D(t, { action: "guess", name: wrongs(1)[0] });
  assert.equal(g.data.guesses.length, 1);
  assert.ok("country" in g.data.guesses[0].c);
  assert.equal(g.data.target, null);
  assert.equal((await D(t, { action: "guess", name: "Nobody Atall" })).status, 400);
});

test("scoring: 3 guesses, no hints, first run day = (80 + 20) x 1.0 = 100", async () => {
  setDay("2026-12-07");
  const r = await play(newToken(), { misses: 2 });
  assert.equal(r.won, true);
  assert.deepEqual([r.result.base, r.result.bonus, r.result.mult, r.result.points], [80, 20, 1, 100]);
  assert.equal(r.target.name, answer());
  assert.equal(r.run.days, 1);
});

test("one ranked result per day: replaying after the end changes nothing", async () => {
  setDay("2026-12-07");
  const t = newToken();
  const first = await play(t, { misses: 1 });
  wait(5000);
  const again = await D(t, { action: "guess", name: wrongs(5)[4] });
  assert.equal(again.data.guesses.length, first.guesses.length);
  assert.deepEqual(again.data.result, first.result);
  assert.equal(again.data.stats.played, 1);
});

test("hints unlock only after 2 / 4 / 6 misses and cost the no-hint bonus", async () => {
  setDay("2026-12-07");
  const t = newToken();
  await D(t, { action: "state" });
  let r = await D(t, { action: "hint", k: 0 });
  assert.equal(r.data.hints[0].value, null, "locked before 2 misses");
  const r2 = await play(t, { misses: 2, hints: [0, 1] });
  assert.equal(r2.hints[0].used, true);
  assert.equal(r2.hints[1].used, false, "hint 2 needs 4 misses");
  assert.equal(r2.result.bonus, 0);
});

test("anti-cheat: an instant win is flagged and gets no leaderboard points", async () => {
  setDay("2026-12-07");
  const t = newToken();
  await D(t, { action: "state" });
  wait(800);
  const r = await D(t, { action: "guess", name: answer() });
  assert.equal(r.data.result.flagged, true);
  const c = await PR(t, { action: "claim", name: "SpeedyBot", country: "AR" });
  assert.equal(c.status, 200);
  assert.equal((await LB(t, "week")).data.me, null);
});

test("profile: claim name + flag, pending points reach the boards, duplicates and bad words refused", async () => {
  setDay("2026-12-07");
  const t = newToken();
  const r = await play(t, { misses: 0 });           // 1 guess = 100 + 20 = 120
  assert.equal(r.named, false);
  assert.equal((await PR(t, { action: "claim", name: "a", country: "AR" })).data.error, "short");
  assert.equal((await PR(t, { action: "claim", name: "Pu7a_10", country: "AR" })).data.error, "bad");
  assert.equal((await PR(t, { action: "claim", name: "Ronaldinho", country: "XX" })).data.error, "country");
  const c = await PR(t, { action: "claim", name: "Ronaldinho", country: "BR" });
  assert.equal(c.status, 200);
  assert.match(c.data.code, /^[A-HJ-NP-Z2-9]{6}$/);
  assert.equal(c.data.weekPts, 120);
  const dup = await PR(newToken(), { action: "claim", name: "rONALDINH0", country: "AR" });
  assert.equal(dup.data.error, "taken");
  const lb = await LB(t, "nations");
  assert.ok(lb.data.list.some(x => x.country === "BR" && x.pts >= 120));
});

test("recovery code restores the profile on a new device (and brings today's game along)", async () => {
  setDay("2026-12-07");
  const t1 = newToken();
  await play(t1, { misses: 3 });
  const { data } = await PR(t1, { action: "claim", name: "Kaka_22", country: "BR" });
  const t2 = newToken();
  await D(t2, { action: "state" }); wait(5000);
  await D(t2, { action: "guess", name: wrongs(1)[0] });
  assert.equal((await PR(t2, { action: "recover", name: "Kaka_22", code: "AAAAAA" })).data.error, "wrong");
  const ok = await PR(t2, { action: "recover", name: "kaka_22", code: data.code.toLowerCase() });
  assert.equal(ok.status, 200);
  assert.equal(ok.data.name, "Kaka_22");
  const s = await D(t2, { action: "state" });
  assert.equal(s.data.done, true, "the restored profile already played today");
});

test("run & lives: multiplier grows, losses and skipped days cost lives, 0 lives ends the run", async () => {
  const t = newToken();
  setDay("2026-12-08"); let r = await play(t, { misses: 1 });
  assert.equal(r.result.mult, 1);
  setDay("2026-12-09"); r = await play(t, { misses: 1 });
  assert.equal(r.result.mult, 1.1); assert.equal(r.result.points, Math.round(110 * 1.1));
  assert.equal(r.run.days, 2); assert.equal(r.run.nextMult, 1.2);
  setDay("2026-12-10"); r = await play(t, { win: false });
  assert.equal(r.result.lifeLost, true); assert.equal(r.run.lives, 2); assert.equal(r.run.days, 2);
  setDay("2026-12-12");                                         // skipped the 11th
  r = (await D(t, { action: "state" })).data;
  assert.equal(r.events.missed, 1); assert.equal(r.run.lives, 1);
  r = await play(t, { win: false });
  assert.equal(r.result.runEnded, true);
  assert.deepEqual(r.result.lostRun, { days: 2, pts: 110 + 121 });
  assert.equal(r.run.days, 0); assert.equal(r.run.lives, 3); assert.equal(r.run.best, 2);
});

test("leaderboard: top 50 plus your exact rank outside it; weekly board resets on Monday", async () => {
  setDay("2026-12-09");
  const week = "lb:w:2026-12-07";
  for (let k = 0; k < 70; k++) {
    redis.hashes.set("p:bot" + k, new Map([["name", "Bot" + k], ["country", "ES"]]));
    redis.zsets.get(week)?.set("bot" + k, 1000 + k) ?? redis.zsets.set(week, new Map([["bot" + k, 1000 + k]]));
  }
  const t = newToken();
  await play(t, { misses: 7 });                            // 30 + 20 = 50 pts
  await PR(t, { action: "claim", name: "LastPlace", country: "IN" });
  const lb = await LB(t, "week");
  assert.equal(lb.data.list.length, 50);
  assert.equal(lb.data.list[0].name, "Bot69");
  assert.ok(lb.data.me.rank > 50, "exact rank even outside the top 50");
  assert.equal(lb.data.me.pts, 50);
  assert.equal(lb.data.resetsAt, Date.parse("2026-12-14T00:00:00Z"));
  setDay("2026-12-14");
  assert.equal((await LB(t, "week")).data.me, null, "new week, fresh board");
  assert.ok((await LB(t, "all")).data.me.pts >= 50, "all-time keeps the points");
});

test("a guess shows the guessed player's details, never the answer's", async () => {
  setDay("2026-12-20");
  const t = newToken();
  await D(t, { action: "state" });
  wait(5000);
  const g = (await D(t, { action: "guess", name: wrongs(1)[0] })).data;
  assert.equal(g.guesses[0].p.name, wrongs(1)[0]);
  assert.ok(Array.isArray(g.guesses[0].p.clubs));
  assert.equal(JSON.stringify(g).includes(answer()), false);
});

test("an older game saved with list positions still loads and keeps its result", async () => {
  setDay("2026-12-21");
  const t = newToken();
  await D(t, { action: "state" });                       // creates the player
  const key = [...redis.kv.keys()].find(k => k.startsWith("g:2026-12-21:"));
  redis.kv.set(key, JSON.stringify({ start: now - 60000, guesses: [3, 7], ts: [now - 50000, now - 40000], hints: [], done: false, won: false }));
  const s = await D(t, { action: "state" });
  assert.equal(s.status, 200);
  assert.equal(s.data.guesses.length, 0);                // old positions can't be shown...
  assert.equal(s.data.tries, 2);                         // ...but still count as tries
  wait(6000);
  const r = (await D(t, { action: "guess", name: answer() })).data;
  assert.equal(r.won, true);
  assert.equal(r.result.base, 80);                       // 3rd try: 100 - 2x10
});
