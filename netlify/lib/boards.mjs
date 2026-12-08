// Leaderboards are Redis sorted sets (score = points):
//   lb:w:<monday>   weekly players        lb:all      all-time players
//   lb:n:<monday>   weekly nations        lb:n:all    all-time nations
import { pipe } from "./redis.mjs";
import { weekOf } from "./game.mjs";

const WEEK_TTL = 70 * 86400; // keep old weekly boards ~10 weeks

export const boardKey = (board, week) =>
  board === "all" ? "lb:all" : board === "nations" ? `lb:n:${week}` : board === "nations-all" ? "lb:n:all" : `lb:w:${week}`;

/** Adds points to every board. weekPts can differ from allPts when pending points are credited later. */
export function addPointsCmds(pid, country, week, weekPts, allPts) {
  const c = [];
  if (weekPts > 0) c.push(
    ["ZINCRBY", `lb:w:${week}`, weekPts, pid], ["EXPIRE", `lb:w:${week}`, WEEK_TTL],
    ["ZINCRBY", `lb:n:${week}`, weekPts, country], ["EXPIRE", `lb:n:${week}`, WEEK_TTL]);
  if (allPts > 0) c.push(["ZINCRBY", "lb:all", allPts, pid], ["ZINCRBY", "lb:n:all", allPts, country]);
  return c;
}

/** Records today's points: straight onto the boards when the player has a name, else kept pending. */
export async function recordPoints(pid, p, day, pts) {
  if (pts <= 0 || p.banned) return;
  p.total += pts;
  const week = weekOf(day);
  if (p.name) return pipe(addPointsCmds(pid, p.country, week, pts, pts));
  if (p.pendWk !== week) { p.pendWk = week; p.pendWkPts = 0; }
  p.pendWkPts += pts;
}

/** When a name is claimed: put this week's and all-time points on the boards. */
export async function creditPending(pid, p, today) {
  const week = weekOf(today);
  const weekPts = p.pendWk === week ? p.pendWkPts : 0;
  p.pendWkPts = 0;
  return pipe(addPointsCmds(pid, p.country, week, weekPts, p.total));
}

export async function removeFromBoards(pid, week) {
  return pipe([["ZREM", "lb:all", pid], ["ZREM", `lb:w:${week}`, pid]]);
}
