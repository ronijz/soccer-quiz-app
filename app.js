// Mystery Player: app logic. Text lives in i18n.js, server code in netlify/.
{
const T = window.MP_T, LANGS = Object.keys(T);
const MAX = 8, POOL = 300, HINT_AT = [2, 4, 6];

// ===================================================================== helpers
const $ = id => document.getElementById(id);
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const FOLD = { "ø": "o", "ł": "l", "đ": "d", "ð": "d", "ß": "ss", "æ": "ae", "œ": "oe", "ı": "i", "þ": "th", "ħ": "h" };
const fold = s => s.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[øłđðßæœıþħ]/g, c => FOLD[c]);
const compact = s => s.replace(/[^a-z0-9]/g, "");
const load = (k, d) => { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : d; } catch (e) { return d; } };
const save = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} };
const t = () => T[L];
const num = n => Number(n || 0).toLocaleString(L);

// ===================================================================== countries for profiles (ISO codes + UK nations)
const REGIONS = ("AD AE AF AG AI AL AM AO AR AS AT AU AW AX AZ BA BB BD BE BF BG BH BI BJ BL BM BN BO BQ BR BS BT BW BY BZ " +
  "CA CC CD CF CG CH CI CK CL CM CN CO CR CU CV CW CX CY CZ DE DJ DK DM DO DZ EC EE EG EH ER ES ET FI FJ FK FM " +
  "FO FR GA GB GD GE GF GG GH GI GL GM GN GP GQ GR GT GU GW GY HK HN HR HT HU ID IE IL IM IN IQ IR IS IT JE JM " +
  "JO JP KE KG KH KI KM KN KP KR KW KY KZ LA LB LC LI LK LR LS LT LU LV LY MA MC MD ME MF MG MH MK ML MM MN MO " +
  "MP MQ MR MS MT MU MV MW MX MY MZ NA NC NE NF NG NI NL NO NP NR NU NZ OM PA PE PF PG PH PK PL PM PN PR PS PT " +
  "PW PY QA RE RO RS RU RW SA SB SC SD SE SG SH SI SJ SK SL SM SN SO SR SS ST SV SX SY SZ TC TD TG TH TJ TK TL " +
  "TM TN TO TR TT TV TW TZ UA UG US UY UZ VA VC VE VG VI VN VU WF WS XK YE YT ZA ZM ZW GB-ENG GB-SCT GB-WLS GB-NIR").split(" ");
const UKN = {
  "GB-ENG": { en: "England", zh: "英格兰", hi: "इंग्लैंड", es: "Inglaterra", fr: "Angleterre", tag: "eng" },
  "GB-SCT": { en: "Scotland", zh: "苏格兰", hi: "स्कॉटलैंड", es: "Escocia", fr: "Écosse", tag: "sct" },
  "GB-WLS": { en: "Wales", zh: "威尔士", hi: "वेल्स", es: "Gales", fr: "pays de Galles", tag: "wls" },
  "GB-NIR": { en: "Northern Ireland", zh: "北爱尔兰", hi: "उत्तरी आयरलैंड", es: "Irlanda del Norte", fr: "Irlande du Nord" },
};
function regionFlag(cc) {
  if (!cc) return "🏳";
  if (UKN[cc]?.tag) return "🏴" + [..."gb" + UKN[cc].tag].map(c => String.fromCodePoint(0xE0000 + c.charCodeAt(0))).join("") + "\u{E007F}";
  if (cc === "GB-NIR") cc = "GB";
  return [...cc].map(c => String.fromCodePoint(0x1F1E6 + c.charCodeAt(0) - 65)).join("");
}
let dn = null;
function regionName(cc) {
  if (!cc) return "";
  if (UKN[cc]) return UKN[cc][L];
  try { dn = dn && dn.lang === L ? dn : Object.assign(new Intl.DisplayNames([L], { type: "region" }), { lang: L }); return dn.of(cc) || cc; }
  catch (e) { return cc; }
}
const guessRegion = () => { const m = (navigator.language || "").match(/-([A-Z]{2})$/i); return m && REGIONS.includes(m[1].toUpperCase()) ? m[1].toUpperCase() : ""; };

// ===================================================================== state
let P = [], C = {}, L = "en";
let view = "play", mode = "daily", game = "mystery";        // game: mystery | career | hol
let D = null, Derr = null, busy = false, flash = "";       // ranked Daily (from the server)
let S = null;                                             // practice game (on the device)
let ME = null, LB = null, LBerr = null, board = "week";   // profile & leaderboard
let pick = 0, deferred = null, formMsg = { claim: "", restore: "" }, showCode = false;

const ctry = c => (C[c] && C[c][L]) || c;
const flag = c => (C[c] && C[c].flag) || "🏳";
const cont = c => (C[c] && C[c].cont) || "";

// ===================================================================== server API
function token() {
  let tk = load("mp-token", null);
  if (!/^[a-f0-9]{64}$/.test(tk || "")) {
    const a = new Uint8Array(32); crypto.getRandomValues(a);
    tk = [...a].map(b => b.toString(16).padStart(2, "0")).join("");
    save("mp-token", tk);
  }
  return tk;
}
async function api(path, payload) {
  const ctl = new AbortController(), timer = setTimeout(() => ctl.abort(), 12000);
  try {
    const r = await fetch(path, {
      method: payload ? "POST" : "GET", cache: "no-store", signal: ctl.signal,
      headers: { authorization: "Bearer " + token(), "content-type": "application/json" },
      body: payload ? JSON.stringify(payload) : undefined,
    });
    const j = await r.json().catch(() => ({ error: r.status === 404 ? "not_configured" : "server" }));
    if (!r.ok) throw Object.assign(new Error(j.error), { code: j.error || "server" });
    return j;
  } catch (e) {
    if (!e.code) e.code = navigator.onLine === false ? "offline" : "network";
    throw e;
  } finally { clearTimeout(timer); }
}

// ===================================================================== practice (offline, on the device)
function compare(g, x) {
  const shared = g.clubs.filter(c => x.clubs.includes(c));
  return {
    country: g.country === x.country ? "hit" : cont(g.country) && cont(g.country) === cont(x.country) ? "near" : "",
    pos: g.pos === x.pos ? "hit" : "",
    born: g.born === x.born ? "hit" : Math.abs(g.born - x.born) <= 3 ? "near" : "",
    arrow: x.born > g.born ? "up" : x.born < g.born ? "down" : "",
    clubs: g.i === x.i ? "hit" : shared.length ? "near" : "", shared,
  };
}
const hintRaw = (k, x) => [cont(x.country), x.clubs[0] || "", x.name[0]][k];
function newPractice() {
  const n = $("pool").value === "all" ? P.length : Math.min(+$("pool").value || POOL, P.length);
  return { target: Math.floor(Math.random() * n), guesses: [], hints: [], done: false, won: false };
}
function practiceVM() {
  const x = P[S.target];
  return {
    guesses: S.guesses.map(i => ({ p: P[i], c: compare(P[i], x) })), tries: S.guesses.length, done: S.done, won: S.won,
    target: S.done ? x : null, result: null,
    hints: HINT_AT.map((at, k) => ({ at, used: S.hints.includes(k), value: S.hints.includes(k) || S.done ? hintRaw(k, x) : null })),
  };
}
function practiceFinish(won) {
  S.done = true; S.won = won;
  const st = load("mp-stats-free", { played: 0, wins: 0, streak: 0, best: 0 });
  st.played++; if (won) { st.wins++; st.streak++; st.best = Math.max(st.best, st.streak); } else st.streak = 0;
  save("mp-stats-free", st);
  if (won) window.MPG?.onWin(P[S.target], { src: "practice", tries: S.guesses.length });
}

// ===================================================================== actions
// Both modes give the same shape: guesses [{p: player, c: clues}], tries, target (player once done)
const vm = () => mode === "daily" ? (D && { ...D, tries: D.tries ?? D.guesses.length }) : practiceVM();

async function dailyCall(body) {
  busy = true; flash = ""; render();
  try {
    const wasDone = D && D.done;
    D = await api("/api/daily", { ...body, day: D && D.day });
    if (D.done && !wasDone) {
      if (D.won) window.MPG?.onWin(D.target, { src: "daily", tries: D.tries ?? D.guesses.length, pure: !!(D.result && D.result.bonus > 0) });
      loadMe(); busy = false; render(); $("end").scrollIntoView({ behavior: "smooth", block: "start" }); return;
    }
  } catch (e) { flash = e.code === "rate" ? t().err.rate : t().serverErr; }
  busy = false; render();
}
async function loadDaily() {
  Derr = null; render();
  try {
    D = await api("/api/daily", { action: "state" });
    if (D.done && D.won) window.MPG?.onWin(D.target, { src: "daily", tries: D.tries ?? D.guesses.length, pure: !!(D.result && D.result.bonus > 0) });
  } catch (e) { D = null; Derr = e.code; }
  render();
}
async function loadMe() {
  try { ME = await api("/api/profile", { action: "me" }); } catch (e) { /* stays as is */ }
  if (view !== "play") render();
}
async function loadBoard() {
  LBerr = null; LB = null; render();
  try { LB = await api("/api/leaderboard?board=" + board); } catch (e) { LBerr = e.code; }
  render();
}

function guess(i) {
  $("q").value = ""; $("sug").innerHTML = "";
  if (mode === "daily") { if (D && !D.done && !busy) dailyCall({ action: "guess", name: P[i].name }); return; }
  if (S.done || S.guesses.includes(i)) return;
  S.guesses.push(i);
  if (i === S.target) practiceFinish(true); else if (S.guesses.length >= MAX) practiceFinish(false);
  render(); if (!S.done) $("q").focus();
}
function useHint(k) {
  if (mode === "daily") return dailyCall({ action: "hint", k });
  if (!S.hints.includes(k)) S.hints.push(k);
  render();
}
function giveUp() {
  if (mode === "daily") { if (D && !D.done) dailyCall({ action: "giveup" }); return; }
  if (!S.done) { practiceFinish(false); render(); }
}

function shareText() {
  const v = vm(), sq = c => c === "hit" ? "🟩" : c === "near" ? "🟨" : "⬛";
  const lines = v.guesses.map(g => [g.c.country, g.c.pos, g.c.born, g.c.clubs].map(sq).join(""));
  const head = `${t().title} ${mode === "daily" ? D.day : "(" + t().free + ")"} ${v.won ? v.tries : "X"}/${MAX}`;
  const pts = mode === "daily" && v.result && v.result.points ? ` · ${v.result.points} ${t().pts}` : "";
  return `${head}${pts}\n${lines.join("\n")}\n${location.origin}`;
}

// ===================================================================== search (accent-insensitive, ranked)
function search(qs, exclude) {
  const q = fold(qs.trim()), qc = compact(q);
  if (!qc) return [];
  const out = [];
  for (const p of P) {
    if (exclude.has(p.name)) continue;
    const r = p.k.startsWith(q) ? 0 : p.w.some(w => w.startsWith(q)) ? 1 : p.k.includes(q) || p.kc.includes(qc) ? 2 : -1;
    if (r >= 0) out.push([r, p.i]);
  }
  out.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  return out.slice(0, 8).map(x => P[x[1]]);
}
function suggest() {
  const v = $("q").value, cur = vm();
  if (!v.trim() || !cur) { $("sug").innerHTML = ""; return; }
  const list = search(v, new Set(cur.guesses.map(g => g.p.name))); pick = 0;
  $("sug").innerHTML = list.length ? list.map((p, k) => `<li><button data-i="${p.i}" class="${k ? "" : "on"}" role="option">
      <span class="fl">${flag(p.country)}</span><span class="nm">${esc(p.name)}<br><span class="ct">${esc(ctry(p.country))}</span></span>
      <span class="badge ${p.pos}">${esc(t().pos[p.pos])}</span></button></li>`).join("")
    : `<li><button disabled>${esc(t().noMatch)}</button></li>`;
}

// ===================================================================== drawing: play
const HEART = on => `<svg class="heart ${on ? "on" : ""}" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 21s-7.5-4.6-10-9.1C.3 8.6 2.1 4.5 6.2 4.5c2.3 0 3.8 1.3 4.6 2.6.4.7 2 .7 2.4 0 .8-1.3 2.3-2.6 4.6-2.6 4.1 0 5.9 4.1 4.2 7.4C19.5 16.4 12 21 12 21z"/></svg>`;

// ===================================================================== kits (shirts)
// Colours: kit_overrides.json (hand-picked) > kits.json (Wikidata, made by build_players.py)
// > a fallback palette picked from the team name. Current players wear their current club's
// kit, past players their national team's.
let KITS = { clubs: {}, nations: {} }, KO = { clubs: {}, nations: {} };
async function loadKits() {
  const get = f => fetch(f).then(r => r.ok ? r.json() : {}).catch(() => ({}));
  const [k, o] = await Promise.all([get("kits.json"), get("kit_overrides.json")]);
  KITS = { clubs: k.clubs || {}, nations: k.nations || {} };
  KO = { clubs: o.clubs || {}, nations: o.nations || {} };
  if (P.length) render();
}
const FALLBACK = [["#1D4E89", "#F2C94C"], ["#B3202A", "#FFFFFF"], ["#0E7C47", "#FFFFFF"], ["#202A44", "#E94F37"],
  ["#F4F1EA", "#1F3A93"], ["#5B2A86", "#F7C548"], ["#F28C28", "#1B1B1B"], ["#0F8B8D", "#F4F1EA"],
  ["#111111", "#E9C46A"], ["#8C1C13", "#F2E8CF"], ["#2E86DE", "#FFFFFF"], ["#FFD23F", "#0B3954"]];
const hashStr = s => { let h = 2166136261; for (const ch of s) h = Math.imul(h ^ ch.codePointAt(0), 16777619); return h >>> 0; };
const toKit = ([body, accent, pat = "solid", sleeves]) => ({ body, accent, pat, sleeves: sleeves || body });
function kitFor(p) {
  const club = p.cur !== null && p.cur !== undefined ? p.clubs[p.cur] : null;
  return toKit((club && (KO.clubs[club] || KITS.clubs[club])) || KO.nations[p.country] || KITS.nations[p.country]
    || FALLBACK[hashStr(club || p.country || p.name) % FALLBACK.length]);
}
const clubKit = club => toKit(KO.clubs[club] || KITS.clubs[club] || FALLBACK[hashStr(club) % FALLBACK.length]);
const NEUTRAL = { body: "#F3F5F7", accent: "#9AA6B2", pat: "solid", sleeves: "#E1E6EB", neutral: true };
const lum = hex => {
  const n = parseInt(hex.slice(1), 16), f = c => { c /= 255; return c <= .03928 ? c / 12.92 : ((c + .055) / 1.055) ** 2.4; };
  return .2126 * f(n >> 16) + .7152 * f(n >> 8 & 255) + .0722 * f(n & 255);
};
let kitN = 0;
const SHIRT = "M78 12 L40 26 L4 70 L36 100 L54 84 L54 222 L186 222 L186 84 L204 100 L236 70 L200 26 L162 12 Q120 40 78 12Z";
const TORSO = "M78 12 Q120 40 162 12 L188 22 L186 84 L186 222 L54 222 L54 84 L52 22Z";
/** Layered SVG shirt: sleeves, body, pattern (clipped to the body), collar, cuffs, shading, text. */
function kitSVG(k, { mini = false, label = "", num = "", mark = "", title = "" } = {}) {
  const id = "k" + (++kitN), { body, accent, sleeves, pat } = k;
  const pattern = {
    stripes: [70, 102, 134, 166].map(x => `<rect x="${x - 8}" y="0" width="16" height="230" fill="${accent}"/>`).join(""),
    hoops: [40, 84, 128, 172, 216].map(y => `<rect x="0" y="${y}" width="240" height="22" fill="${accent}"/>`).join(""),
    sash: `<path d="M40 30 L80 10 L210 210 L170 230Z" fill="${accent}"/>`,
    halves: `<rect x="120" y="0" width="120" height="230" fill="${accent}"/>`,
    band: `<rect x="0" y="70" width="240" height="30" fill="${accent}"/>`,
    checks: Array.from({ length: 48 }, (_, n) => (n % 2) ^ (Math.floor(n / 8) % 2) ? `<rect x="${(n % 8) * 30}" y="${Math.floor(n / 8) * 38 + 10}" width="30" height="38" fill="${accent}"/>` : "").join(""),
  }[pat] || "";
  const ink = lum(body) > .45 ? "#121417" : "#FFFFFF", halo = ink === "#FFFFFF" ? "rgba(0,0,0,.45)" : "rgba(255,255,255,.7)";
  const F = `font-family="Saira Condensed,Arial Narrow,sans-serif" font-weight="800" text-anchor="middle" fill="${ink}" stroke="${halo}" stroke-width="${pattern ? 4 : 0}" paint-order="stroke"`;
  const fs = label.length > 10 ? 20 : label.length > 7 ? 26 : 34;
  return `<svg viewBox="0 0 240 230" ${mini ? 'aria-hidden="true"' : `role="img" aria-label="${esc(title || "?")}"`}>
    <defs><clipPath id="${id}c"><path d="${TORSO}"/></clipPath>
      <linearGradient id="${id}g" x1="0" x2="1" y1="0" y2="1"><stop offset="0" stop-color="#fff" stop-opacity=".22"/><stop offset=".55" stop-color="#fff" stop-opacity="0"/><stop offset="1" stop-color="#000" stop-opacity=".18"/></linearGradient></defs>
    <path d="${SHIRT}" fill="${sleeves}"/>
    <path d="${TORSO}" fill="${body}"/>
    <g clip-path="url(#${id}c)">${pattern}</g>
    <path d="M4 70 L36 100 L43 93 L12 62Z M236 70 L204 100 L197 93 L228 62Z" fill="${accent}"/>
    ${mini ? "" : `<path d="M54 84 L54 222 M186 84 L186 222" stroke="${accent}" stroke-width="4" opacity=".55"/>`}
    <path d="M78 12 Q120 40 162 12" fill="none" stroke="${accent}" stroke-width="${mini ? 14 : 10}" stroke-linecap="round"/>
    ${mini ? "" : `<path d="M86 17 Q120 38 154 17" fill="none" stroke="${body}" stroke-width="2" opacity=".8"/>`}
    <path d="${SHIRT}" fill="url(#${id}g)"/>
    <path d="M186 84 L186 222 L166 222 L168 70Z" fill="rgba(0,0,0,.07)"/>
    <path d="${SHIRT}" fill="none" stroke="rgba(0,0,0,.28)" stroke-width="${mini ? 6 : 3}" stroke-linejoin="round"/>
    ${label ? `<text x="120" y="88" ${F} font-size="${fs}">${esc(label)}</text>` : ""}
    ${num !== "" ? `<text x="120" y="${label ? 190 : 180}" ${F} font-size="${label ? 80 : 120}">${esc(String(num))}</text>` : ""}
    ${mark}
  </svg>`;
}
/** The mystery shirt stays neutral (no colours = no clue) until the game is over. */
function shirtSVG(v) {
  const x = v && v.done ? v.target : null;
  if (!x) return kitSVG(NEUTRAL, { num: "?", title: "?" }).replace(/fill="#121417" stroke/g, 'fill="#0f6c36" stroke');
  const mark = `<g transform="translate(212 24)"><circle r="20" fill="${v.won ? "#1f9d55" : "#d6332b"}" stroke="#fff" stroke-width="4"/>
    <path d="${v.won ? "M-9 0 L-3 7 L10 -7" : "M-7 -7 L7 7 M7 -7 L-7 7"}" stroke="#fff" stroke-width="5" fill="none" stroke-linecap="round"/></g>`;
  return kitSVG(kitFor(x), { label: x.name.split(" ").slice(-1)[0].toUpperCase(), num: v.tries, mark, title: x.name });
}

function countdown(ms) {
  const s = Math.max(0, Math.floor(ms / 1000));
  return [Math.floor(s / 3600), Math.floor(s % 3600 / 60), s % 60].map(n => String(n).padStart(2, "0")).join(":");
}

function renderStatus() {
  const d = t();
  if (mode === "practice") {
    $("status").innerHTML = `<p class="pnote">${esc(d.practiceNote)}</p>`;
    $("poolBox").hidden = false; return;
  }
  $("poolBox").hidden = true;
  if (!D) { $("status").innerHTML = ""; return; }
  const r = D.run;
  $("status").innerHTML = `
    <div class="run">
      <span class="hearts" aria-label="${r.lives}/${r.maxLives}">${Array.from({ length: r.maxLives }, (_, k) => HEART(k < r.lives)).join("")}</span>
      <span>${esc(r.days ? d.runDay(r.days) : d.runNone)} · <b>${esc(d.nextMult(Number(r.nextMult).toFixed(1)))}</b></span>
    </div>
    <p class="risk">${esc(d.riskTip)}</p>
    <p class="cd">${esc(d.nextIn)} <b id="cd" dir="ltr">${countdown(D.nextAt - Date.now())}</b></p>`;
}

function renderHints(v) {
  const d = t(), misses = v.tries - (v.won ? 1 : 0);
  const name = [d.hCont, d.hClub, d.hInit];
  const val = (k, raw) => k === 0 ? (d.cont[raw] || "—") : raw;
  return `<p>${esc(d.left(MAX - v.tries))}</p>` + v.hints.map((h, k) => {
    let right;
    if (h.value !== null && h.value !== undefined) right = `<b>${esc(val(k, h.value))}</b>`;
    else if (misses >= h.at && !v.done) right = `<button class="hint" data-k="${k}" ${busy ? "disabled" : ""}>${esc(d.show)}</button>`;
    else right = `<span class="lk">${esc(d.locked(h.at))}</span>`;
    return `<p class="hrow"><span>${esc(name[k])}</span>${right}</p>`;
  }).join("") + (v.done ? "" : `<p class="hcost">${esc(d.hintCost)}</p>`);
}

function rowsHTML(v) {
  const d = t();
  return v.guesses.slice().reverse().map(({ p: g, c }, k) => {
    const ar = c.arrow === "up" ? "↑" : c.arrow === "down" ? "↓" : "";
    return `<div class="g${k ? "" : " new"}">
      <div class="pn"><span class="mk">${kitSVG(kitFor(g), { mini: true })}</span><span>${esc(g.name)}</span></div>
      <div class="${c.country}" data-l="${esc(d.cCountry)}">${flag(g.country)} ${esc(ctry(g.country))}</div>
      <div class="${c.pos}" data-l="${esc(d.cPos)}">${esc(d.pos[g.pos])}</div>
      <div class="${c.born}" data-l="${esc(d.cBorn)}"><span dir="ltr">${g.born} ${ar}</span></div>
      <div class="${c.clubs}" data-l="${esc(d.cClubs)}">${c.clubs === "hit" ? esc(d.allMatch) : c.shared.length ? esc(d.shared(c.shared.join(", "))) : esc(d.noShared)}</div>
    </div>`;
  }).join("");
}

function endHTML(v) {
  const d = t(), x = v.target;
  if (!v.done || !x) return "";
  let extra = "";
  if (mode === "daily" && v.result) {
    const r = v.result;
    if (v.won) extra += `<table class="bd"><tbody>
      <tr><td>${esc(d.bGuesses)} (${v.tries})</td><td>${r.base}</td></tr>
      <tr><td>${esc(d.bNoHint)}</td><td>+${r.bonus}</td></tr>
      <tr><td>${esc(d.bRun)}</td><td>×${Number(r.mult).toFixed(1)}</td></tr>
      <tr class="tot"><td>${esc(d.bTotal)}</td><td>${num(r.points)} ${esc(d.pts)}</td></tr></tbody></table>`;
    const ev = [];
    if (r.lifeLost && !r.runEnded) ev.push(d.evLifeLost);
    if (r.lifeGained) ev.push(d.evLifeGained);
    if (r.runEnded && r.lostRun) ev.push(d.evRunEnded(r.lostRun.days, num(r.lostRun.pts)));
    if (r.flagged) ev.push(d.flagged);
    if (ev.length) extra += ev.map(e => `<p class="ev">${esc(e)}</p>`).join("");
    if (!D.named) extra += `<button class="btn cta" id="toClaim">${esc(d.claimCta)}</button>`;
  }
  return `<div class="end">
    <h2 class="disp">${esc(v.won ? d.win(x.name) : d.lose(x.name))}</h2>
    <div>${flag(x.country)} ${esc(ctry(x.country))} · ${esc(d.pos[x.pos])} · ${esc(d.born)} ${x.born}</div>
    <div class="note">${esc(x.clubs.join(" → "))}</div>
    ${extra}
    <div class="acts"><button class="btn" id="share">${esc(d.copy)}</button>
      <button class="btn ghost" id="again">${esc(mode === "practice" ? d.next : d.playFree)}</button></div>
    <div id="shareOut"></div></div>`;
}

function statsHTML() {
  const d = t();
  let cells;
  if (mode === "daily" && D) {
    const s = D.stats;
    cells = [[d.played, s.played], [d.winPct, s.played ? Math.round(100 * s.wins / s.played) : 0], [d.streak, D.run.days], [d.best, D.run.best]];
  } else {
    const s = load("mp-stats-free", { played: 0, wins: 0, streak: 0, best: 0 });
    cells = [[d.played, s.played], [d.winPct, s.played ? Math.round(100 * s.wins / s.played) : 0], [d.streak, s.streak], [d.best, s.best]];
  }
  return cells.map(([l, v]) => `<div><b>${num(v)}</b>${esc(l)}</div>`).join("");
}

function renderPlay() {
  const d = t();
  $("mDaily").setAttribute("aria-pressed", mode === "daily");
  $("mFree").setAttribute("aria-pressed", mode === "practice");
  renderStatus();
  const v = vm();
  $("shirt").innerHTML = shirtSVG(v);
  const used = v ? v.tries : 0;
  $("tries").innerHTML = Array.from({ length: MAX }, (_, k) => `<i class="${k < used ? "used" : ""}"></i>`).join("");
  $("tries").setAttribute("aria-label", d.left(MAX - used));
  $("hints").hidden = !v;
  if (v) $("hints").innerHTML = renderHints(v);

  if (!v) {
    const msg = Derr ? (Derr === "offline" || Derr === "network" ? d.offline : Derr === "not_configured" ? d.notConfigured : d.serverErr) : null;
    $("rows").innerHTML = msg
      ? `<div class="empty">${esc(msg)}<div class="acts"><button class="btn ghost" id="retry">${esc(d.retry)}</button><button class="btn" id="goPractice">${esc(d.playFree)}</button></div></div>`
      : `<div class="loading">${esc(d.loading)}</div>`;
  } else $("rows").innerHTML = v.guesses.length ? rowsHTML(v) : `<div class="empty">${esc(d.empty)}</div>`;
  $("msg").textContent = flash;
  $("q").disabled = !v || v.done || busy;
  $("giveup").disabled = !v || v.done || busy;
  $("end").innerHTML = v ? endHTML(v) : "";
  $("stats").innerHTML = statsHTML();
}

// ===================================================================== drawing: ranking
function renderRank() {
  const d = t();
  document.querySelectorAll("#seg button").forEach(b => b.setAttribute("aria-pressed", b.dataset.b === board));
  const nations = board === "nations";
  let html;
  if (LBerr) html = `<div class="empty">${esc(LBerr === "offline" || LBerr === "network" ? d.offline : LBerr === "not_configured" ? d.notConfigured : d.serverErr)}
      <div class="acts"><button class="btn ghost" id="lbRetry">${esc(d.retry)}</button></div></div>`;
  else if (!LB) html = `<div class="loading">${esc(d.loading)}</div>`;
  else if (!LB.list.length) html = `<div class="empty">${esc(d.lbEmpty)}</div>`;
  else html = `<ol class="lb">${LB.list.map(r => `<li class="${r.you ? "you" : ""}">
      <span class="rk">${r.rank}</span><span class="fl">${regionFlag(r.country)}</span>
      <span class="nm">${esc(nations ? regionName(r.country) : r.name)}${r.you ? ` <small>${esc(d.lbYou)}</small>` : ""}</span>
      <span class="pt">${num(r.pts)}</span></li>`).join("")}</ol>`;
  $("lbList").innerHTML = html;
  const me = LB && LB.me;
  $("lbMe").innerHTML = me
    ? `<span class="rk">${me.rank}</span><span class="fl">${regionFlag(me.country)}</span><span class="nm">${esc(nations ? regionName(me.country) : me.name)} <small>${esc(d.lbYou)}</small></span><span class="pt">${num(me.pts)}</span>`
    : `<span class="nm">${esc(d.lbJoin)}</span>`;
  $("lbMe").hidden = !LB || !!(me && LB.list.some(r => r.you));   // already visible in the top 50
  $("lbNote").textContent = board === "all" ? "" : d.lbResets;
}

// ===================================================================== drawing: profile
function countryOptions(sel) {
  const coll = new Intl.Collator(L);
  return `<option value="">${esc(t().pickCountry)}</option>` + REGIONS.map(cc => [cc, regionName(cc)])
    .sort((a, b) => coll.compare(a[1], b[1]))
    .map(([cc, n]) => `<option value="${cc}" ${cc === sel ? "selected" : ""}>${regionFlag(cc)} ${esc(n)}</option>`).join("");
}
function renderMe() {
  const d = t(), m = ME || {}, s = m.stats || { total: 0, wins: 0, played: 0 }, r = m.run || { days: 0, best: 0 };
  const code = load("mp-code", null);
  $("meHead").innerHTML = `<span class="bigflag">${m.named ? regionFlag(m.country) : "⚽"}</span>
    <div><h2 class="disp">${esc(m.named ? m.name : d.guest)}</h2>${m.named ? `<div class="soft">${esc(regionName(m.country))}</div>` : ""}</div>`;
  $("meStats").innerHTML = [[d.meTotal, num(s.total)], [d.meWeekRank, m.weekRank ? "#" + num(m.weekRank) : "—"],
    [d.meRun, d.days(r.days)], [d.meBestRun, d.days(r.best)], [d.meWins, num(s.wins)], [d.played, num(s.played)]]
    .map(([l, v]) => `<div><b>${esc(v)}</b>${esc(l)}</div>`).join("");
  $("claimBox").hidden = !!m.named;
  $("restoreBox").hidden = !!m.named;
  $("codeBox").hidden = !(m.named && code);
  if (m.named && code) $("codeVal").textContent = showCode ? code : "••••••";
  $("codeToggle").textContent = showCode ? d.hideCode : d.showCode;
  if (!$("cCountry").options.length || $("cCountry").dataset.lang !== L) {
    const cur = $("cCountry").value || guessRegion();
    $("cCountry").innerHTML = countryOptions(cur); $("cCountry").dataset.lang = L;
  }
  $("claimMsg").textContent = formMsg.claim;
  $("restoreMsg").textContent = formMsg.restore;
  window.MPG?.renderAlbum?.();
}

// ===================================================================== language & views
function pickLang() {
  const saved = load("mp-lang", null);
  if (LANGS.includes(saved)) return saved;
  for (const l of navigator.languages || [navigator.language || "en"]) { const b = (l || "").slice(0, 2).toLowerCase(); if (LANGS.includes(b)) return b; }
  return "en";
}
function applyLang() {
  const d = t();
  document.documentElement.lang = L;
  document.documentElement.dir = "ltr";
  document.title = d.title;
  document.querySelectorAll("[data-t]").forEach(el => { const v = d[el.dataset.t]; if (typeof v === "string") el.textContent = v; });
  $("q").placeholder = d.ph; $("lang").value = L; $("iosTip").textContent = d.ios;
  $("note").textContent = d.note(num(P.length));
}
const GAME_VIEW = { mystery: "v-play", career: "v-career", hol: "v-hol" };
const GAME_HASH = { mystery: "", career: "#career", hol: "#higher" };
function render() {
  for (const [g, id] of Object.entries(GAME_VIEW)) $(id).hidden = !(view === "play" && game === g);
  for (const v of ["rank", "me"]) $("v-" + v).hidden = view !== v;
  for (const v of ["play", "rank", "me"]) $("n-" + v).setAttribute("aria-current", view === v ? "page" : "false");
  document.querySelectorAll("nav.games button[data-g]").forEach(b => b.setAttribute("aria-selected", b.dataset.g === game));
  const nav = document.querySelector("nav.games"), sel = nav.querySelector('[aria-selected="true"]');
  if (sel) {   // keep the chosen game's tab visible on narrow screens
    const l = sel.offsetLeft - nav.offsetLeft, r = l + sel.offsetWidth;
    if (l < nav.scrollLeft) nav.scrollLeft = l - 16; else if (r > nav.scrollLeft + nav.clientWidth) nav.scrollLeft = r - nav.clientWidth + 16;
  }
  if (view === "play") { if (game === "mystery") renderPlay(); else window.MPG?.render(game); }
  else if (view === "rank") renderRank(); else renderMe();
}
function go(v) {
  view = v;
  const h = v === "play" ? GAME_HASH[game] : "#" + (v === "rank" ? "ranking" : "profile");
  if (location.hash !== h) history.replaceState(null, "", h || location.pathname);
  if (v === "rank") loadBoard();
  if (v === "me") loadMe();
  render(); window.scrollTo(0, 0);
}
function setGame(g) { game = g; go("play"); }
function viewFromHash() {
  const h = location.hash;
  if (h === "#career") game = "career"; else if (h === "#higher") game = "hol"; else if (!h) game = "mystery";
  return h === "#ranking" ? "rank" : h === "#profile" ? "me" : "play";
}

// ===================================================================== start-up
async function start(hot) {
  L = pickLang(); applyLang();
  render();
  try {
    loadKits();
    const [pr, cr] = await Promise.all([fetch("players.json"), fetch("countries.json")]);
    if (!pr.ok || !cr.ok) throw new Error("HTTP");
    const [raw, cc] = await Promise.all([pr.json(), cr.json()]);
    C = cc;
    P = raw.map(([name, country, pos, born, clubs, cur], i) => { const k = fold(name); return { i, name, country, pos, born: +born, clubs: clubs ? clubs.split("|") : [], cur: Number.isInteger(cur) ? cur : null, k, kc: compact(k), w: k.split(/[\s\-']+/) }; });
  } catch (e) { $("rows").innerHTML = `<div class="empty">${esc(t().loadErr)}</div>`; return; }
  applyLang();
  S = hot && hot.S && hot.S.target < P.length ? hot.S : newPractice();
  mode = hot && hot.mode || "daily";
  view = viewFromHash();
  if (view !== "play") go(view);
  render();
  loadDaily();
  loadMe();
  window.MPG?.ready?.();
  setInterval(() => {
    if (!D || view !== "play" || game !== "mystery" || mode !== "daily") return;
    const left = D.nextAt - Date.now();
    if (left <= 0) { D = null; loadDaily(); } else if ($("cd")) $("cd").textContent = countdown(left);
  }, 1000);
}

// ===================================================================== events
$("lang").addEventListener("change", e => { L = e.target.value; save("mp-lang", L); applyLang(); render(); suggest(); });
$("q").addEventListener("input", suggest);
$("q").addEventListener("keydown", e => {
  const b = [...$("sug").querySelectorAll("button[data-i]")];
  if (e.key === "ArrowDown" || e.key === "ArrowUp") {
    if (!b.length) return; e.preventDefault();
    pick = (pick + (e.key === "ArrowDown" ? 1 : -1) + b.length) % b.length;
    b.forEach((x, k) => x.classList.toggle("on", k === pick)); b[pick].scrollIntoView({ block: "nearest" });
  } else if (e.key === "Enter" && b[pick]) { e.preventDefault(); guess(+b[pick].dataset.i); }
  else if (e.key === "Escape") $("sug").innerHTML = "";
});
$("sug").addEventListener("click", e => { const b = e.target.closest("button[data-i]"); if (b) guess(+b.dataset.i); });
document.addEventListener("click", e => { if (!e.target.closest(".ask")) $("sug").innerHTML = ""; });
$("giveup").addEventListener("click", giveUp);
$("hints").addEventListener("click", e => { const b = e.target.closest("button[data-k]"); if (b) useHint(+b.dataset.k); });
$("mDaily").addEventListener("click", () => { mode = "daily"; if (!D) loadDaily(); render(); });
$("mFree").addEventListener("click", () => { mode = "practice"; render(); });
$("pool").addEventListener("change", () => { if (!S.guesses.length) { S = newPractice(); render(); } });
$("v-play").addEventListener("click", async e => {
  const id = e.target.id;
  if (id === "again") { mode = "practice"; if (S.done) S = newPractice(); render(); $("q").focus(); }
  if (id === "retry") loadDaily();
  if (id === "goPractice") { mode = "practice"; render(); }
  if (id === "toClaim") { go("me"); setTimeout(() => $("cName").focus(), 50); }
  if (id === "share") {
    const txt = shareText();
    try { await navigator.clipboard.writeText(txt); e.target.textContent = t().copied; }
    catch (err) { $("shareOut").innerHTML = `<textarea rows="${vm().guesses.length + 3}" readonly>${esc(txt)}</textarea>`; }
  }
});
document.querySelectorAll("nav.bottom button").forEach(b => b.addEventListener("click", () => go(b.dataset.v)));
$("seg").addEventListener("click", e => { const b = e.target.closest("button[data-b]"); if (b) { board = b.dataset.b; loadBoard(); } });
$("v-rank").addEventListener("click", e => { if (e.target.id === "lbRetry") loadBoard(); });
window.addEventListener("hashchange", () => { const g = game, v = viewFromHash(); if (v !== view || g !== game) go(v); });
document.querySelectorAll("nav.games button[data-g]").forEach(b => b.addEventListener("click", () => setGame(b.dataset.g)));

const NAME_RX = /^[\p{L}\p{N}][\p{L}\p{M}\p{N}_.\-]*$/u;
$("claimBox").addEventListener("submit", async e => {
  e.preventDefault();
  const name = $("cName").value.trim(), country = $("cCountry").value, d = t();
  const len = [...name].length;
  formMsg.claim = len < 3 || len > 16 ? d.err.short : !NAME_RX.test(name) ? d.err.chars : !country ? d.err.country : "";
  if (formMsg.claim) return render();
  $("claimBtn").disabled = true;
  try {
    ME = await api("/api/profile", { action: "claim", name, country });
    save("mp-code", ME.code); showCode = true; formMsg.claim = "";
    if (D) D.named = true;
  } catch (err) { formMsg.claim = d.err[err.code] || (err.code === "offline" || err.code === "network" ? d.serverErr : d.err.server); }
  $("claimBtn").disabled = false; render();
});
$("restoreBox").addEventListener("submit", async e => {
  e.preventDefault();
  const name = $("rName").value.trim(), code = $("rCode").value.trim(), d = t();
  if (!name || code.length < 6) { formMsg.restore = d.err.wrong; return render(); }
  try {
    ME = await api("/api/profile", { action: "recover", name, code });
    save("mp-code", code.toUpperCase()); formMsg.restore = d.restored;
    loadDaily();
  } catch (err) { formMsg.restore = d.err[err.code] || d.err.server; }
  render();
});
$("codeToggle").addEventListener("click", () => { showCode = !showCode; render(); });

// ===================================================================== PWA: service worker + install button
const standalone = matchMedia("(display-mode: standalone)").matches || navigator.standalone;
if ("serviceWorker" in navigator && /^https:|^http:\/\/localhost/.test(location.href)) navigator.serviceWorker.register("sw.js").catch(() => {});
window.addEventListener("beforeinstallprompt", e => { e.preventDefault(); deferred = e; if (!standalone) $("install").hidden = false; });
const iOS = /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
if (iOS && !standalone) $("install").hidden = false;
$("install").addEventListener("click", async () => {
  if (deferred) { deferred.prompt(); await deferred.userChoice.catch(() => {}); deferred = null; $("install").hidden = true; }
  else $("iosTip").hidden = !$("iosTip").hidden;
});
window.addEventListener("appinstalled", () => { $("install").hidden = true; });

// Bridge for games.js (Career Path, Higher or Lower, album & badges)
window.MPX = {
  get P() { return P; }, get C() { return C; }, get L() { return L; }, get D() { return D; }, get ME() { return ME; },
  get view() { return view; }, get game() { return game; },
  $, t, esc, num, load, save, flag, ctry, cont, fold, search, kitSVG, kitFor, clubKit, NEUTRAL, hashStr,
  render: () => render(), dayOf: () => new Date().toISOString().slice(0, 10),
};

window.claude?.hot?.snapshot?.(() => ({ S, mode }));
window.claude?.hot?.ready ? window.claude.hot.ready(start) : start(window.claude?.hot?.data ?? {});
}
