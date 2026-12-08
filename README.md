# Mystery Player – soccer quiz app

A free, installable web game (PWA): guess the mystery footballer in 8 tries.
1,000 players from Wikidata, 6 languages (English, 中文, हिन्दी, Español, العربية, Français),
a **ranked Daily** checked by the server, **runs with lives**, and **weekly / all-time / nations leaderboards**.

Live: https://soccerquiz-ron.netlify.app

## Files

| Path | What it is |
|---|---|
| `index.html` | Page layout and styles |
| `app.js` | Game logic in the browser (practice mode, search, screens, PWA) |
| `i18n.js` | All interface text in 6 languages |
| `players.json` | 1,000 players: `["Name", "Country", "POS", 1987, "Club 1\|Club 2"]`, most famous first |
| `countries.json` | Flag, continent and country name in 6 languages (for player nationalities) |
| `manifest.json`, `sw.js` | Installable app + offline play |
| `netlify/functions/` | Server: `daily.mjs`, `profile.mjs`, `leaderboard.mjs` (Netlify Functions) |
| `netlify/lib/` | Shared server code: Redis client, game rules, name checks, boards |
| `netlify.toml` | Netlify settings |
| `tests/` | Server tests with a fake database: `npm test` |
| `build_players.py` | Rebuilds `players.json` / `countries.json` from Wikidata |

## One-time setup: database + secrets

The ranked Daily, profiles and leaderboards need a small free database (Upstash Redis)
and three secret settings in Netlify. **Secrets never go in GitHub**: they live only in Netlify.
Until they are set, the app still works and shows "The ranked Daily isn't switched on yet. Practice works."

### 1. Create the free Upstash Redis database

1. Go to https://upstash.com and sign up (GitHub or Google login is fine).
2. In the console open **Redis** → **Create database**.
3. Name: `soccerquiz`. Region: pick one in the **US East** (Netlify Functions run in the US East by default).
4. Choose the **Free** plan → **Create**.
5. Open the database and find the **REST API** section. Copy two values:
   - `UPSTASH_REDIS_REST_URL` (looks like `https://xxxx.upstash.io`)
   - `UPSTASH_REDIS_REST_TOKEN` (the long one, **not** the read-only token)

### 2. Make a daily secret

`DAILY_SECRET` decides which player is the daily answer, so nobody can predict it from the
public files. Make a long random value, for example:

- In a terminal: `openssl rand -hex 32`
- or in any browser console (F12): `crypto.randomUUID() + crypto.randomUUID()`

Don't share it, and don't change it after launch (changing it changes today's answer).

### 3. Add the 3 variables in Netlify

1. Netlify → your site → **Site configuration** → **Environment variables** → **Add a variable** → **Add a single variable**.
2. Add each one:

   | Key | Value |
   |---|---|
   | `UPSTASH_REDIS_REST_URL` | from step 1 |
   | `UPSTASH_REDIS_REST_TOKEN` | from step 1 |
   | `DAILY_SECRET` | from step 2 |

   For each: tick **Contains secret values**, scope **Functions** (or All), same value for all deploy contexts → **Create variable**.
3. Go to **Deploys** → **Trigger deploy** → **Deploy site** (new variables apply on the next deploy).
4. Open the site: the Daily tab should show hearts, the run line and the countdown.

### Check it is working

- `https://YOUR-SITE/api/leaderboard?board=week` should show JSON like `{"board":"week",...}`.
  `{"error":"not_configured"}` means a variable is missing or misspelled.
- Netlify → **Logs** → **Functions** shows server errors and anti-cheat flags (`flagged … too_fast`).

## How the game rules work

**Ranked Daily** (same player for everyone, new one at 00:00 UTC)
- The server picks the player with `DAILY_SECRET`. The browser only learns the answer when the game ends.
- Every guess is sent to the server, which returns the clues. Points are calculated on the server.
- One ranked result per player per day; replaying after the end changes nothing.

**Points** (only the Daily is ranked; Practice is unranked and works offline)
- Win in 1 guess = 100, each extra guess −10 (8 guesses = 30).
- No hints used: +20. Hints unlock after 2 / 4 / 6 misses and are opt-in ("Show").
- × run multiplier: run day 1 ×1.0, day 2 ×1.1 … up to ×2.0 from day 11.

**Run & lives**
- A run starts with your first Daily win. Every win adds a day and raises the multiplier.
- You have 3 lives. Losing or giving up costs 1 life; each skipped day costs 1 life.
- 0 lives: the run ends (best run is saved), lives refill to 3, multiplier back to ×1.0.
- Every 7 run days you win back a life (max 3).
- Running out of lives never blocks you: the Daily and Practice are always playable.

**Profiles** (no email, no password)
- The browser makes a random secret token; the server stores only its hash.
- After any game you can claim a username (3–16 letters/numbers, any alphabet) + flag.
  Bad words and duplicates are refused ("Messi_10" and "messi.1o" count as the same name).
- You get a 6-character recovery code: name + code restores the profile on another device.
- Points earned before claiming a name are added when you claim it.

**Leaderboards**: This week (resets Monday 00:00 UTC), All time, Nations (points of all players from a country this week).
You always see your exact rank, even outside the Top 50.

**Anti-cheat**
- Answer hidden on the server, server-side scoring, one result per day.
- Speed checks: a win less than 3 seconds after opening the Daily, 3+ guesses under 0.7 s apart,
  or too many 1-guess wins are flagged: the result shows but doesn't count. 5 flags = removed from the boards.
- Rate limits per device and per IP; recovery attempts limited (10 per hour per IP, 10 per day per name).
- Restoring a profile on a second device carries today's game over, so it can't be replayed.
- No browser game is 100% cheat-proof (someone could play on a second account first to see the
  answer). The flags above catch the obvious cases; stronger checks can be added later.

## Test

```bash
npm test        # Node 18+, nothing to install: runs the server against a fake database
```

To try everything locally with the real database: install the Netlify CLI
(`npm install -g netlify-cli`), copy `.env.example` to `.env`, fill it in, then run `netlify dev`.
`.env` is in `.gitignore`, so it is never committed.

## Refresh the players (transfers, new stars)

```bash
pip install requests
python3 build_players.py
```

Takes 20–40 minutes (Wikidata is free but busy). Then change `VERSION` in `sw.js`
(e.g. `"mp-v2"` → `"mp-v3"`) so installed phones download the new data, and push.

## Install on a phone

- **Android (Chrome):** open the link → tap **Install app** in the header.
- **iPhone / iPad (Safari):** Share → **Add to Home Screen**.
