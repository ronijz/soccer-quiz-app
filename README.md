# Mystery Player – soccer quiz app

A free, installable web game (PWA): guess the mystery footballer in 8 tries.
1,000 players from Wikidata, a daily puzzle, free play, and 6 languages
(English, 中文, हिन्दी, Español, العربية, Français).

## Files

| File | What it is |
|---|---|
| `index.html` | The whole app: layout, game logic, translations |
| `players.json` | 1,000 players: `["Name", "Country", "POS", 1987, "Club 1\|Club 2"]`, most famous first |
| `countries.json` | Flag, continent and country name in 6 languages |
| `manifest.json` | Makes the app installable (name, colours, icons) |
| `sw.js` | Service worker: offline play |
| `build_players.py` | Rebuilds `players.json` and `countries.json` from Wikidata |

## Try it on your computer

The app loads JSON files, so open it through a small local server (double-clicking
`index.html` will not load the players):

```bash
cd soccer-quiz-app
python3 -m http.server 8000
```

Then open http://localhost:8000

## Refresh the players (transfers, new stars)

```bash
pip install requests
python3 build_players.py
```

It takes about 15–25 minutes (Wikidata is free but rate-limited). Settings are at
the top of the script: `TARGET_ACTIVE`, `TARGET_LEGENDS`, `LEAGUE_QUOTAS`,
`MIN_SITELINKS`, `INCLUDE_WOMEN`.

After refreshing, open `sw.js` and change `VERSION = "mp-v1"` to `"mp-v2"` (and so on)
so installed phones download the new data.

## Deploy for free

### Option A: Netlify (easiest, about 5 minutes)

1. Go to https://app.netlify.com/drop and create a free account.
2. Drag the whole `soccer-quiz-app` folder onto the page.
3. Wait a few seconds; you get a link such as `https://random-name.netlify.app`.
4. Optional: *Site configuration → Change site name* to get `https://mystery-player.netlify.app`.
5. To update later: open your site in Netlify → *Deploys* → drag the folder again.

### Option B: GitHub Pages

1. Create a free account at https://github.com and click **New repository**
   (name it `soccer-quiz-app`, Public).
2. Click **uploading an existing file**, drag in all the files from the folder,
   then **Commit changes**.
3. Go to **Settings → Pages**. Under *Build and deployment*, choose
   *Deploy from a branch*, branch **main**, folder **/ (root)**, then **Save**.
4. After 1–2 minutes your app is at `https://YOUR-USERNAME.github.io/soccer-quiz-app/`.
5. To update: upload the changed files again in the repository.

Both give you HTTPS, which the install button and offline mode need.

## Install it on a phone

- **Android (Chrome):** open the link → tap **Install app** in the header
  (or menu ⋮ → *Install app*).
- **iPhone / iPad (Safari):** open the link → tap **Share** → **Add to Home Screen**.
  The app's *Install app* button shows these steps.

## Data notes

- Player data comes from Wikidata (CC0 licence), so you can use it freely.
  Wikidata is edited by volunteers, so a few club histories may be incomplete.
- "Famous" means the player has pages in many Wikipedia languages.
  The daily puzzle uses the 300 most famous players; free play can use all 1,000.
