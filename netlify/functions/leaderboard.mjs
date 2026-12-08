// GET /api/leaderboard?board=week|all|nations|nations-all
// Top 50 + the caller's exact rank, even when outside the Top 50.
import { cmd, pipe, toObject } from "../lib/redis.mjs";
import { allow, clientIp, handler, json, playerId, tokenFrom } from "../lib/http.mjs";
import { dayOf, nextDayAt, weekOf } from "../lib/game.mjs";
import { boardKey } from "../lib/boards.mjs";

const TOP = 50;
const pairs = flat => { const out = []; for (let i = 0; i < flat.length; i += 2) out.push([flat[i], Math.round(+flat[i + 1])]); return out; };

export default handler(async (req, context) => {
  if (!(await allow("lb-ip:" + clientIp(req, context), 120, 60))) return json({ error: "rate" }, 429);
  const board = new URL(req.url).searchParams.get("board") || "week";
  if (!["week", "all", "nations", "nations-all"].includes(board)) return json({ error: "board" }, 400);
  const week = weekOf(dayOf());
  const key = boardKey(board, week);
  const token = tokenFrom(req);
  const pid = token ? await playerId(token, false) : null;
  const me = pid ? toObject(await cmd("HGETALL", "p:" + pid)) : {};

  const nations = board.startsWith("nations");
  const myId = nations ? me.country : (me.name && !+me.banned ? pid : null);
  const [top, count, myRank, myScore] = await pipe([
    ["ZREVRANGE", key, 0, TOP - 1, "WITHSCORES"], ["ZCARD", key],
    ["ZREVRANK", key, myId || "-"], ["ZSCORE", key, myId || "-"],
  ]);
  const rows = pairs(top);

  let list;
  if (nations) list = rows.map(([cc, pts], k) => ({ rank: k + 1, country: cc, pts, you: cc === myId }));
  else {
    const info = rows.length ? await pipe(rows.map(([id]) => ["HMGET", "p:" + id, "name", "country"])) : [];
    list = rows.map(([id, pts], k) => ({ rank: k + 1, name: info[k][0], country: info[k][1], pts, you: id === myId }));
  }
  return json({
    board, week, count, list,
    me: myId && myRank !== null ? { rank: myRank + 1, pts: Math.round(+myScore), country: me.country, name: nations ? null : me.name } : null,
    resetsAt: board === "week" || board === "nations" ? Date.parse(week + "T00:00:00Z") + 7 * 86400000 : null,
    nextDayAt: nextDayAt(),
  });
});

export const config = { path: "/api/leaderboard" };
