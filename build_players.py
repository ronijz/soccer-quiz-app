#!/usr/bin/env python3
"""
build_players.py - builds the player data for the Mystery Player app.

Data source: Wikidata (free, no API key) through its SPARQL endpoint.
Re-run it any time to pick up transfers:

    python3 build_players.py                                  # 5,000 players, 66% current
    python3 build_players.py --total 6000 --current-share 0.7 # bigger roster, more current
    python3 build_players.py --cache                          # keep raw answers in .wikidata_cache/
                                                              # so re-runs that only change rules are instant

Output
  players.json    [["Player Name", "Country", "POS", 1987, "Club 1|Club 2", 1], ...]
                  sorted from most to least famous (by number of Wikipedia language
                  editions), so the app picks daily players from the best-known ones.
                  The optional 6th value is the position (0-based) of the player's
                  CURRENT club in the club list; it is only there for current players.
  countries.json  {"Argentina": {"flag": "🇦🇷", "cont": "SA", "en": "Argentina", "zh": "阿根廷", ...}}
  kits.json       {"clubs": {"Barcelona": ["#A50044", "#004D98"]}, "nations": {"Argentina": [...]}}
                  kit colours found on Wikidata. Hand-made fixes go in kit_overrides.json,
                  which the app applies on top (no need to re-run this script for those).

How players are chosen
  1. Candidates: male association football players with at least --min-sitelinks
     Wikipedia language pages (a solid, free measure of fame).
  2. "Current" = alive, born 1982 or later, and has an open-ended club spell
     that started in 2005 or later.  Everyone else counts as a past player.
  3. Past players: the most famous (total x (1 - current-share)).
  4. Current players: first a minimum quota from each league in LEAGUE_QUOTAS
     (so MLS, Saudi, Brazil, Argentina... are represented), then the rest by fame.
  5. Checks at the end: count, no duplicate names, every field present.

Requires: Python 3.8+ and `requests` (pip install requests).
"""
import json
import re
import sys
import time
import unicodedata
from collections import Counter, defaultdict

import requests

ENDPOINT = "https://query.wikidata.org/sparql"
HEADERS = {
    "User-Agent": "soccer-quiz-app-builder/1.0 (open-source educational script)",
    "Accept": "application/sparql-results+json",
}
LANGS = ["en", "zh", "hi", "es", "fr"]

def arg(name, default, cast):
    if name in sys.argv:
        return cast(sys.argv[sys.argv.index(name) + 1])
    return default


TOTAL = arg("--total", 5000, int)                  # players in the final file
CURRENT_SHARE = arg("--current-share", 0.66, float)  # 0.66 = 66% current, 34% past
MIN_SITELINKS = arg("--min-sitelinks", 20, int)    # lower it if there aren't enough candidates
TARGET_ACTIVE = round(TOTAL * CURRENT_SHARE)
TARGET_LEGENDS = TOTAL - TARGET_ACTIVE
MAX_CLUBS = 12            # keep the file small
INCLUDE_WOMEN = False     # set True to include women players
BATCH = 250

# League label regex -> minimum number of current players from that league, for a
# roster of 750 current players. Scaled up or down with TARGET_ACTIVE.
LEAGUE_QUOTAS = {
    r"^Premier League$": 60,
    r"^La Liga$|^LaLiga$": 60,
    r"^Serie A$": 60,
    r"^Bundesliga$": 50,
    r"^Ligue 1$": 45,
    r"Major League Soccer": 30,
    r"Saudi Pro(fessional)? League": 30,
    r"Campeonato Brasileiro Série A|Brasileir": 30,
    r"Argentine Primera División|Liga Profesional de Fútbol": 25,
    r"Liga MX": 15,
    r"Eredivisie": 15,
    r"Primeira Liga": 15,
    r"Süper Lig": 15,
}

QUOTA_SCALE = TARGET_ACTIVE / 750

MUST_HAVE = ["Pelé", "Diego Maradona", "Zinedine Zidane", "Ronaldinho", "Ronaldo",
             "Johan Cruyff", "Paolo Maldini", "Thierry Henry", "David Beckham",
             "Gianluigi Buffon", "Andrés Iniesta", "Xavi Hernández", "Lionel Messi", "Cristiano Ronaldo"]

# Teams whose label matches this are not senior clubs
NOT_SENIOR = re.compile(
    r"national|under-?\s?\d\d|\bU-?\d\d\b|olympic|youth|juvenil|primavera|academy|reserves?\b|"
    r"\b[BC]\b$| II$| III$| 2$|Castilla|Fútbol Base|Under|Atlètic|Atlético Madrid B|Jong |Sub-?\d\d|amateur",
    re.I)
NATIONAL_TEAM_TYPES = {"Q6979593", "Q1194951", "Q23759293", "Q23905105", "Q23901123", "Q23904673"}

# Shorter, friendlier club names: "Manchester United F.C." -> "Manchester United"
CLUB_STRIP = re.compile(
    r"(,? (F\.?C\.?|A\.?F\.?C\.?|C\.?F\.?|S\.?C\.?|S\.?p\.?A\.?|S\.?S\.?D\.?|A\.?C\.?|SAD|S\.?A\.?D\.?|e\.\s?V\.|"
    r"Football Club|Fútbol Club|Club de Fútbol|Futebol Clube|FK|SK|JK|CF|FC|AFC|SC)$)|"
    r"(,? ([A-Z]\.){2,4}$)|(^([A-Z]\.){2,4} )|"
    r"(^(Club Atlético|Club Deportivo|Clube de Regatas do|Clube Atlético|Sport Club|Esporte Clube|Club|US|AC|ACF) )|"
    r"(^(F\.?C\.?|A\.?C\.?|A\.?S\.?|S\.?S\.?|R\.?C\.?|CF|FC|AFC|SC|SV|VfB|VfL|TSG|AS|SS|SSC|RC|RCD|CA|CR|SE|SL|FK) )")

COUNTRY_NAME_FIX = {"People's Republic of China": "China", "Kingdom of the Netherlands": "Netherlands",
                    "United States of America": "United States", "Republic of Ireland": "Ireland",
                    "Kingdom of Denmark": "Denmark"}
# Merge old or duplicate country items into today's country (West Germany -> Germany ...)
COUNTRY_MERGE = {"Q713750": "Q183", "Q756617": "Q35", "Q29999": "Q55", "Q174193": "Q145"}
# Regions sometimes stored as "country for sport": fall back to citizenship instead
NOT_A_TEAM_COUNTRY = {"Q12257449", "Q47588", "Q3995", "Q5705", "Q1187811", "Q191", "Q12634"}
CONTINENTS = {"Q46": "EU", "Q48": "AS", "Q15": "AF", "Q49": "NA", "Q18": "SA",
              "Q538": "OC", "Q55643": "OC", "Q3960": "OC"}
CONT_PRIORITY = ["AF", "EU", "SA", "NA", "OC", "AS"]
ISO_FIX = {"Q55": "NL"}  # Netherlands (the country item) has its ISO code on the kingdom item
SUBDIVISION_FLAGS = {  # home nations have no ISO country code
    "Q21": "\U0001F3F4\U000E0067\U000E0062\U000E0065\U000E006E\U000E0067\U000E007F",
    "Q22": "\U0001F3F4\U000E0067\U000E0062\U000E0073\U000E0063\U000E0074\U000E007F",
    "Q25": "\U0001F3F4\U000E0067\U000E0062\U000E0077\U000E006C\U000E0073\U000E007F",
    "Q26": "\U0001F1EC\U0001F1E7",
}


def log(*a):
    print(*a, file=sys.stderr, flush=True)


CACHE = "--cache" in sys.argv   # keep raw answers in .wikidata_cache/ to re-run cleaning instantly


def sparql(query, tries=6):
    if CACHE:
        import hashlib, os
        os.makedirs(".wikidata_cache", exist_ok=True)
        path = os.path.join(".wikidata_cache", hashlib.sha1(query.encode()).hexdigest() + ".json")
        if os.path.exists(path):
            with open(path, encoding="utf-8") as f:
                return json.load(f)
        rows = _sparql(query, tries)
        with open(path, "w", encoding="utf-8") as f:
            json.dump(rows, f)
        return rows
    return _sparql(query, tries)


def _sparql(query, tries):
    for n in range(tries):
        try:
            r = requests.post(ENDPOINT, data={"query": query}, headers=HEADERS, timeout=180)
            if r.status_code == 200:
                return r.json()["results"]["bindings"]
            log(f"  HTTP {r.status_code}, retrying...")
            wait = int(r.headers.get("Retry-After", 0) or 0)
        except requests.RequestException as e:
            log(f"  {type(e).__name__}, retrying...")
            wait = 0
        time.sleep(max(wait, 3 * 2 ** n))
    raise SystemExit("Wikidata query kept failing; try again later.")


def qid(b, k):
    return b[k]["value"].rsplit("/", 1)[-1] if k in b else None


def val(b, k):
    return b[k]["value"] if k in b else None


def year(b, k):
    v = val(b, k)
    m = re.match(r"^-?(\d{4})", v or "")
    return int(m.group(1)) if m else None


def chunks(xs, n):
    for i in range(0, len(xs), n):
        yield xs[i:i + n]


def values(ids):
    return " ".join("wd:" + i for i in ids)


def label_clause(var, out):
    # English label, falling back to the language-neutral "mul" label
    return (f'OPTIONAL {{ {var} rdfs:label {out}_en FILTER(LANG({out}_en)="en") }} '
            f'OPTIONAL {{ {var} rdfs:label {out}_mul FILTER(LANG({out}_mul)="mul") }} '
            f'BIND(COALESCE({out}_en, {out}_mul) AS {out})')


# Clubs named after a city: "FC Tokyo", "Paris FC", "Los Angeles FC" keep their FC, otherwise they
# would read as the city itself. And "D.C. United" mustn't become just "United".
CITY_CLUBS = {"Los Angeles", "Tokyo", "Paris", "Yokohama", "Gifu", "Toronto", "Charlotte", "San Diego",
              "New York City", "Austin", "Nashville", "Montréal", "Seoul", "Cincinnati", "Dallas", "Imabari", "Ryukyu"}


def short_club(name):
    full, prev = name, None
    while prev != name:
        prev = name
        name = CLUB_STRIP.sub("", name).strip(" ,")
    name = name or prev
    if name in CITY_CLUBS or name in ("United", "City", "Club", "Athletic"):
        return re.sub(r"Football Club|Fútbol Club", "FC", full)
    return name


# Greek/Cyrillic look-alike letters sometimes slip into Latin names on Wikidata ("Αrda Güler"
# with a Greek Alpha), which would make the player impossible to find by typing.
HOMOGLYPHS = str.maketrans("ΑΒΕΖΗΙΚΜΝΟΡΤΥΧаеорсухіјАВЕКМНОРСТХ", "ABEZHIKMNOPTYXaeopcyxijABEKMHOPCTX")


def latin(name):
    has_latin = any("LATIN" in unicodedata.name(c, "") for c in name if c.isalpha())
    return name.translate(HOMOGLYPHS) if has_latin else name


def ascii_key(s):
    return unicodedata.normalize("NFD", s).encode("ascii", "ignore").decode().lower()


# ---------------------------------------------------------------- 1. candidates
def get_candidates():
    log(f"1/6 Finding footballers with >= {MIN_SITELINKS} Wikipedia editions...")
    sex = "" if INCLUDE_WOMEN else "?p wdt:P21 wd:Q6581097 ."
    rows = sparql(f"""SELECT ?p ?sl WHERE {{
        ?p wdt:P106 wd:Q937857 ; wikibase:sitelinks ?sl . {sex}
        FILTER(?sl >= {MIN_SITELINKS}) }}""")
    c = {qid(r, "p"): int(val(r, "sl")) for r in rows}
    log(f"    {len(c)} candidates")
    return c


# ---------------------------------------------------------------- 2. details
def get_details(ids):
    log("2/6 Downloading names, birth dates, positions and countries...")
    P = {i: {"pos": [], "ctry_sport": [], "ctry_cit": [], "clubs": []} for i in ids}
    for k, part in enumerate(chunks(ids, BATCH), 1):
        log(f"    batch {k}/{-(-len(ids) // BATCH)}")
        for r in sparql(f"""SELECT ?p ?name ?born ?died WHERE {{ VALUES ?p {{ {values(part)} }}
              {label_clause('?p', '?name')}
              OPTIONAL {{ ?p wdt:P569 ?born }} OPTIONAL {{ ?p wdt:P570 ?died }} }}"""):
            d = P[qid(r, "p")]
            d["name"] = d.get("name") or val(r, "name")
            d["born"] = d.get("born") or year(r, "born")
            d["died"] = d.get("died") or year(r, "died")
        for r in sparql(f"""SELECT ?p ?posLabel WHERE {{ VALUES ?p {{ {values(part)} }}
              ?p wdt:P413 ?pos . ?pos rdfs:label ?posLabel FILTER(LANG(?posLabel)="en") }}"""):
            P[qid(r, "p")]["pos"].append(val(r, "posLabel"))
        for r in sparql(f"""SELECT ?p ?s ?c WHERE {{ VALUES ?p {{ {values(part)} }}
              {{ ?p wdt:P1532 ?s }} UNION {{ ?p wdt:P27 ?c }} }}"""):
            d = P[qid(r, "p")]
            if "s" in r: d["ctry_sport"].append(qid(r, "s"))
            if "c" in r: d["ctry_cit"].append(qid(r, "c"))
    return P


# ---------------------------------------------------------------- 3. club careers
def get_clubs(P, ids):
    log("3/6 Downloading club careers...")
    teams = set()
    for k, part in enumerate(chunks(ids, BATCH), 1):
        log(f"    batch {k}/{-(-len(ids) // BATCH)}")
        for r in sparql(f"""SELECT ?p ?t ?s ?e WHERE {{ VALUES ?p {{ {values(part)} }}
              ?p p:P54 ?st . ?st ps:P54 ?t . FILTER NOT EXISTS {{ ?st wikibase:rank wikibase:DeprecatedRank }}
              OPTIONAL {{ ?st pq:P580 ?s }} OPTIONAL {{ ?st pq:P582 ?e }} }}"""):
            t = qid(r, "t")
            teams.add(t)
            P[qid(r, "p")]["clubs"].append((t, year(r, "s"), year(r, "e")))
    log(f"    {len(teams)} teams; reading team names, types and leagues...")
    T = {t: {"label": None, "types": set(), "leagues": set(), "sports": set()} for t in teams}
    for part in chunks(sorted(teams), 300):
        for r in sparql(f"""SELECT ?t ?lab ?type WHERE {{ VALUES ?t {{ {values(part)} }}
              {label_clause('?t', '?lab')} OPTIONAL {{ ?t wdt:P31 ?type }} }}"""):
            d = T[qid(r, "t")]
            d["label"] = d["label"] or val(r, "lab")
            if "type" in r: d["types"].add(qid(r, "type"))
        for r in sparql(f"""SELECT ?t ?lgLabel WHERE {{ VALUES ?t {{ {values(part)} }}
              ?t wdt:P118 ?lg . {label_clause('?lg', '?lgLabel')} FILTER(BOUND(?lgLabel)) }}"""):
            T[qid(r, "t")]["leagues"].add(val(r, "lgLabel"))
        for r in sparql(f"""SELECT ?t ?s WHERE {{ VALUES ?t {{ {values(part)} }} ?t wdt:P641 ?s }}"""):
            T[qid(r, "t")]["sports"].add(qid(r, "s"))
    return T


# ---------------------------------------------------------------- 3b. fame
# Raw sitelinks over-rate players with bot-made stubs in dozens of small Wikipedias
# (e.g. many J-League players). Fame = pages in these major Wikipedias, then raw sitelinks.
CORE_WIKIS = "en de fr es it pt nl pl ru ja zh ar tr ko sv uk cs hu ro el he fa id da no fi sr hr ca bg".split()


def get_fame(ids, cand):
    log(f"3b/6 Measuring fame in {len(CORE_WIKIS)} major Wikipedias...")
    core = Counter()
    wikis = " ".join(f"<https://{w}.wikipedia.org/>" for w in CORE_WIKIS)
    for k, part in enumerate(chunks(ids, BATCH), 1):
        if k % 10 == 1: log(f"    batch {k}/{-(-len(ids) // BATCH)}")
        for r in sparql(f"""SELECT ?p (COUNT(?a) AS ?n) WHERE {{ VALUES ?p {{ {values(part)} }} VALUES ?w {{ {wikis} }}
              ?a schema:about ?p ; schema:isPartOf ?w }} GROUP BY ?p"""):
            core[qid(r, "p")] = int(val(r, "n"))
    return {i: (core[i], cand[i]) for i in ids}


# ---------------------------------------------------------------- 4. countries
def get_countries(cids):
    log("4/6 Translating country names into 5 languages...")
    C = {c: {} for c in cids}
    langs = ",".join(f'"{l}"' for l in LANGS + ["zh-hans", "zh-cn", "mul"])
    for part in chunks(sorted(cids), 200):
        for r in sparql(f"""SELECT ?c ?lab ?iso WHERE {{ VALUES ?c {{ {values(part)} }}
              OPTIONAL {{ ?c rdfs:label ?lab FILTER(LANG(?lab) IN ({langs})) }}
              OPTIONAL {{ ?c wdt:P297 ?iso }} }}"""):
            d = C[qid(r, "c")]
            if "lab" in r: d[r["lab"]["xml:lang"]] = r["lab"]["value"]
            if "iso" in r: d["iso"] = val(r, "iso")
        for r in sparql(f"""SELECT ?c ?k WHERE {{ VALUES ?c {{ {values(part)} }}
              {{ ?c wdt:P30 ?k }} UNION {{ ?c wdt:P17/wdt:P30 ?k }} }}"""):
            code = CONTINENTS.get(qid(r, "k"))
            if code: C[qid(r, "c")].setdefault("conts", set()).add(code)
    for d in C.values():  # countries on two continents: Egypt -> Africa, Turkey/Russia -> Europe
        d["cont"] = next((k for k in CONT_PRIORITY if k in d.get("conts", ())), "")
    return C


# ---------------------------------------------------------------- helpers
def position(labels):
    cats = Counter()
    for l in labels:
        l = l.lower()
        if "goalkeeper" in l: cats["GK"] += 1
        elif any(w in l for w in ("back", "defender", "sweeper", "libero", "stopper")): cats["DF"] += 1
        elif "midfield" in l or "playmaker" in l: cats["MF"] += 1
        elif any(w in l for w in ("forward", "striker", "winger", "attacker", "inside", "centre-forward")): cats["FW"] += 1
    if not cats:
        return None
    order = {"GK": 0, "FW": 1, "MF": 2, "DF": 3}  # tie-break
    return sorted(cats.items(), key=lambda kv: (-kv[1], order[kv[0]]))[0][0]


def is_senior_club(t, T):
    d = T.get(t)
    if not d or not d["label"] or re.fullmatch(r"Q\d+", d["label"]):
        return False
    if d["types"] & NATIONAL_TEAM_TYPES:
        return False
    if d["sports"] and "Q2736" not in d["sports"]:
        return False  # American football, basketball... (e.g. O. J. Simpson's teams)
    if re.search(r"\b(national|regional|representative|selection)\b.*\bteam\b|football team$", d["label"], re.I):
        return False  # Basque Country / Catalonia / Galicia selections are not clubs
    return not NOT_SENIOR.search(d["label"])


def career(d, T):
    spells = [(s, e, t) for t, s, e in d["clubs"] if is_senior_club(t, T)]
    spells.sort(key=lambda x: (x[0] or x[1] or 9999, x[1] or 9999))
    out, seen = [], set()
    for s, e, t in spells:
        name = short_club(T[t]["label"])
        if name not in seen:
            seen.add(name)
            out.append(name)
    return out, spells


def flag(c):
    if c["qid"] in SUBDIVISION_FLAGS:
        return SUBDIVISION_FLAGS[c["qid"]]
    iso = c.get("iso") or ISO_FIX.get(c["qid"])
    if iso and len(iso) == 2:
        return "".join(chr(0x1F1E6 + ord(ch) - 65) for ch in iso.upper())
    return "\U0001F3F3"


# ---------------------------------------------------------------- 5. select & save
def main():
    cand = get_candidates()
    ids = sorted(cand, key=lambda i: -cand[i])
    P = get_details(ids)
    T = get_clubs(P, ids)
    fame = get_fame(ids, cand)
    ids.sort(key=lambda i: (-fame[i][0], -fame[i][1]))

    cids = set()
    for d in P.values():
        options = [COUNTRY_MERGE.get(c, c) for c in d["ctry_sport"] + d["ctry_cit"] if c not in NOT_A_TEAM_COUNTRY]
        d["country"] = options[0] if options else None
        if d["country"]: cids.add(d["country"])
    C = get_countries(cids)

    log(f"5/6 Cleaning and choosing {TOTAL:,} players ({TARGET_ACTIVE:,} current, {TARGET_LEGENDS:,} past)...")
    rows = []
    for i in ids:
        d = P[i]
        pos = position(d["pos"])
        if not (d.get("name") and d.get("born") and d["country"] and pos) or re.fullmatch(r"Q\d+", d["name"]):
            continue
        clubs, spells = career(d, T)
        if not clubs:
            continue
        national = any(T.get(t) and (T[t]["types"] & NATIONAL_TEAM_TYPES or "national" in (T[t]["label"] or "").lower())
                       for t, _, _ in d["clubs"])
        open_spells = [(s, t) for s, e, t in spells if e is None and (s or 0) >= 2005]
        active = not d["died"] and d["born"] >= 1982 and bool(open_spells)
        # Skip people famous for something else who once played as amateurs
        # (scientists, politicians...): a real footballer here is active,
        # played for a national team, or had at least two senior clubs.
        if not (active or national or len(clubs) >= 2):
            continue
        current = max(open_spells, key=lambda x: x[0] or 0)[1] if open_spells else None
        cur_name = short_club(T[current]["label"]) if active and current else None
        if len(clubs) > MAX_CLUBS:  # keep the file small, but never drop the current club
            clubs = clubs[:MAX_CLUBS] if not cur_name or cur_name in clubs[:MAX_CLUBS] else clubs[:MAX_CLUBS - 1] + [cur_name]
        rows.append({"qid": i, "sl": fame[i], "name": latin(d["name"].strip()), "country": d["country"],
                     "pos": pos, "born": d["born"], "clubs": clubs, "active": active,
                     "current": current, "cur_name": cur_name,
                     "leagues": T[current]["leagues"] if current else set()})

    # Deduplicate by name (keep the more famous one): the name is the player's id in the game
    seen, uniq = set(), []
    for r in rows:
        k = ascii_key(r["name"])
        if k not in seen:
            seen.add(k)
            uniq.append(r)

    legends = [r for r in uniq if not r["active"]][:TARGET_LEGENDS]
    active_all = [r for r in uniq if r["active"]]
    picked, chosen = [], set()
    for pat, n in LEAGUE_QUOTAS.items():
        n = round(n * QUOTA_SCALE)
        rx = re.compile(pat, re.I)
        got = [r for r in active_all if r["qid"] not in chosen and any(rx.search(l) for l in r["leagues"])][:n]
        for r in got:
            chosen.add(r["qid"]); picked.append(r)
        log(f"    {pat[:40]:<40} {len(got)}/{n}")
    for r in active_all:
        if len(picked) >= TARGET_ACTIVE: break
        if r["qid"] not in chosen:
            chosen.add(r["qid"]); picked.append(r)
    picked = picked[:TARGET_ACTIVE]
    if len(picked) < TARGET_ACTIVE or len(legends) < TARGET_LEGENDS:
        log(f"    Only {len(picked)} current / {len(legends)} past players found: "
            f"lower --min-sitelinks (now {MIN_SITELINKS}) to get more candidates.")

    final = sorted(legends + picked, key=lambda r: (-r["sl"][0], -r["sl"][1]))

    countries, nation_qid = {}, {}
    out = []
    for r in final:
        c = C.get(r["country"], {})
        c["qid"] = r["country"]
        en = COUNTRY_NAME_FIX.get(c.get("en") or c.get("mul"), c.get("en") or c.get("mul"))
        if not en:
            continue
        if en not in countries:
            entry = {"flag": flag(c), "cont": c.get("cont", ""), "en": en}
            for l in LANGS[1:]:
                # Chinese: prefer Simplified (zh-hans / zh-cn) over the generic "zh" label
                entry[l] = (c.get("zh-hans") or c.get("zh-cn") or c.get("zh") if l == "zh" else c.get(l)) or en
            countries[en] = entry
            nation_qid[en] = r["country"]
        row = [r["name"], en, r["pos"], r["born"], "|".join(r["clubs"])]
        if r["cur_name"] and r["cur_name"] in r["clubs"]:
            row.append(r["clubs"].index(r["cur_name"]))
        out.append(row)

    # ---- kit colours for current clubs and national teams
    club_qid = {}
    for r in final:
        if r["cur_name"] and r["current"]:
            club_qid.setdefault(r["cur_name"], r["current"])
    kits = get_kits(club_qid, nation_qid)

    with open("players.json", "w", encoding="utf-8") as f:
        f.write("[\n" + ",\n".join(json.dumps(p, ensure_ascii=False, separators=(",", ":")) for p in out) + "\n]\n")
    with open("countries.json", "w", encoding="utf-8") as f:
        json.dump(dict(sorted(countries.items())), f, ensure_ascii=False, indent=0)
    with open("kits.json", "w", encoding="utf-8") as f:
        json.dump(kits, f, ensure_ascii=False, separators=(",", ":"), sort_keys=True)

    n_cur = sum(1 for p in out if len(p) > 5)
    log(f"\nSaved {len(out):,} players ({n_cur:,} current = {n_cur / max(1, len(out)):.0%}, "
        f"{len(out) - n_cur:,} past) from {len(countries)} countries.")
    log("Positions:", dict(Counter(p[2] for p in out)))
    log(f"Kit colours: {len(kits['clubs'])} clubs, {len(kits['nations'])} nations from Wikidata.")
    names = {p[0] for p in out}
    missing = [m for m in MUST_HAVE if m not in names]
    if missing:
        log("Note - not found under these exact names:", ", ".join(missing))
    problems = validate(out, countries)
    log("Checks: " + ("all passed" if not problems else "PROBLEMS:\n  " + "\n  ".join(problems[:20])))
    if problems:
        sys.exit(1)


# ---------------------------------------------------------------- 6. kit colours
HEX = re.compile(r"^[0-9A-Fa-f]{6}$")
NOT_SENIOR_NATIONAL = re.compile(r"women|under|\bU-?\d|olympic|amateur|futsal|beach|\bB\b|youth|reserve", re.I)


# Wikidata often stores plain web colours ("FF0000"): use real kit tones instead
KIT_TONES = {"FF0000": "D7182A", "FFFF00": "FFD400", "00FF00": "1E9E4A", "0000FF": "1D3FA6", "000080": "14215E",
             "00008B": "14215E", "800000": "7A1E2C", "008000": "0E7C3A", "006400": "0E5C32", "FFA500": "F28C28",
             "800080": "5B2A86", "00FFFF": "3CB8E0", "87CEEB": "7CC4EA", "ADD8E6": "8CC8EC", "808080": "8A949E",
             "C0C0C0": "B8C0C8", "FF00FF": "D6338C", "FFC0CB": "F4A6C0", "000000": "151515", "A52A2A": "8C2A2A",
             "FFD700": "F2C230", "4169E1": "2F5FC4", "DC143C": "C8102E", "8B0000": "7A1420"}


def pick_colors(hexes):
    """Two kit colours from Wikidata's list: a strong main colour first, then a contrasting one."""
    seen = []
    for h in hexes:
        h = "#" + KIT_TONES.get(h.upper(), h.upper())
        if h not in seen:
            seen.append(h)
    if not seen:
        return None
    light = lambda h: sum(int(h[i:i + 2], 16) for i in (1, 3, 5)) / 3 > 200
    strong = [h for h in seen if not light(h) and h != "#151515"] or seen
    main = strong[0]
    rest = [h for h in seen if h != main]
    return [main, rest[0] if rest else ("#FFFFFF" if not light(main) else "#151515")]


def get_kits(club_qid, nation_qid):
    log(f"6/6 Kit colours for {len(club_qid)} current clubs and {len(nation_qid)} national teams...")
    hexes = defaultdict(list)
    team_ids = sorted(set(club_qid.values()))
    # national team items: "<Country> national football team" with the country as P17
    nt_of = {}
    for part in chunks(sorted(set(nation_qid.values())), 200):
        for r in sparql(f"""SELECT ?c ?nt ?lab WHERE {{ VALUES ?c {{ {values(part)} }}
              VALUES ?type {{ wd:Q6979593 wd:Q135408445 }} ?nt wdt:P31 ?type .
              {{ ?nt wdt:P17 ?c }} UNION {{ ?nt wdt:P1532 ?c }}
              ?nt rdfs:label ?lab FILTER(LANG(?lab)="en") }}"""):
            lab = val(r, "lab")
            if "national" in lab.lower() and not NOT_SENIOR_NATIONAL.search(lab):
                nt_of.setdefault(qid(r, "c"), qid(r, "nt"))
    for part in chunks(team_ids + sorted(set(nt_of.values())), 300):
        for r in sparql(f"""SELECT ?t ?hex WHERE {{ VALUES ?t {{ {values(part)} }}
              ?t wdt:P6364 ?col . ?col wdt:P465 ?hex }}"""):
            h = val(r, "hex") or ""
            if HEX.match(h):
                hexes[qid(r, "t")].append(h)
    clubs = {name: pick_colors(hexes[q]) for name, q in club_qid.items()}
    nations = {en: pick_colors(hexes[nt_of[q]]) for en, q in nation_qid.items() if q in nt_of}
    return {"clubs": {k: v for k, v in clubs.items() if v}, "nations": {k: v for k, v in nations.items() if v}}


def validate(out, countries):
    problems, seen = [], set()
    for k, p in enumerate(out):
        name, country, pos, born, clubs = p[:5]
        key = ascii_key(name)
        if key in seen: problems.append(f"duplicate name: {name}")
        seen.add(key)
        if not name or country not in countries or pos not in ("GK", "DF", "MF", "FW"):
            problems.append(f"bad fields: {p}")
        if not isinstance(born, int) or not 1850 < born < 2015: problems.append(f"bad birth year: {p}")
        if not clubs: problems.append(f"no clubs: {name}")
        if len(p) > 5 and not (isinstance(p[5], int) and 0 <= p[5] < len(clubs.split("|"))):
            problems.append(f"bad current-club index: {p}")
    if abs(len(out) - TOTAL) > TOTAL * 0.05:
        problems.append(f"{len(out)} players instead of about {TOTAL}")
    return problems


if __name__ == "__main__":
    main()
