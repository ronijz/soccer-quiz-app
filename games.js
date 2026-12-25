// Career Path, Higher or Lower, sticker album and badges. Runs on the device (works offline).
// Uses the helpers app.js shares in window.MPX; text lives in i18n.js.
{
const X = window.MPX, { $, esc, load, save } = X;
const t = () => X.t(), num = n => X.num(n);
const rnd = n => Math.floor(Math.random() * n);
let byName = null;
const player = name => {
  if (!byName || byName.size !== X.P.length) byName = new Map(X.P.map(p => [p.name, p]));
  return byName.get(name);
};
const kit = (k, o) => X.kitSVG(k, o);

// ===================================================================== search box (shared by the games)
function searchBox(id, onPick, excluded) {
  const box = $(id + "Q"), list = $(id + "Sug");
  let pick = 0;
  const draw = () => {
    const v = box.value;
    if (!v.trim()) { list.innerHTML = ""; return; }
    const found = X.search(v, excluded());
    pick = 0;
    list.innerHTML = found.length ? found.map((p, k) => `<li><button data-n="${esc(p.name)}" class="${k ? "" : "on"}" role="option">
        <span class="fl">${X.flag(p.country)}</span><span class="nm">${esc(p.name)}<br><span class="ct">${esc(X.ctry(p.country))}</span></span>
        <span class="badge ${p.pos}">${esc(t().pos[p.pos])}</span></button></li>`).join("")
      : `<li><button disabled>${esc(t().noMatch)}</button></li>`;
  };
  const choose = n => { box.value = ""; list.innerHTML = ""; onPick(n); };
  box.addEventListener("input", draw);
  box.addEventListener("keydown", e => {
    const b = [...list.querySelectorAll("button[data-n]")];
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      if (!b.length) return; e.preventDefault();
      pick = (pick + (e.key === "ArrowDown" ? 1 : -1) + b.length) % b.length;
      b.forEach((x, k) => x.classList.toggle("on", k === pick)); b[pick].scrollIntoView({ block: "nearest" });
    } else if (e.key === "Enter" && b[pick]) { e.preventDefault(); choose(b[pick].dataset.n); }
    else if (e.key === "Escape") list.innerHTML = "";
  });
  list.addEventListener("click", e => { const b = e.target.closest("button[data-n]"); if (b) choose(b.dataset.n); });
  document.addEventListener("click", e => { if (!e.target.closest("#" + id + "Ask")) list.innerHTML = ""; });
}
const askHTML = (id, d, disabled) => `<div class="ask" id="${id}Ask">
    <input id="${id}Q" type="search" autocomplete="off" spellcheck="false" placeholder="${esc(d.ph)}" aria-label="${esc(d.guessLabel)}" ${disabled ? "disabled" : ""}>
    <ul class="sug" id="${id}Sug" role="listbox"></ul></div>`;

async function copy(text, btn, out) {
  try { await navigator.clipboard.writeText(text); btn.textContent = t().copied; }
  catch (e) { $(out).innerHTML = `<textarea rows="${text.split("\n").length + 1}" readonly>${esc(text)}</textarea>`; }
}

// ===================================================================== CAREER PATH
// Guess the player from his clubs, in order. Two clubs to start; each miss shows one more,
// then nationality, position and birth year. Daily career (same for everyone) + endless.
const CMAX = 6;
let cmode = "daily", CE = null, careerPool = null;
function pool() {
  if (!careerPool || careerPool.src !== X.P) {
    careerPool = X.P.slice(0, 1500).filter(p => p.clubs.length >= 4);
    careerPool.src = X.P;
  }
  return careerPool;
}
function careerDaily() {
  const day = X.dayOf();
  let s = load("mp-career-day", null);
  if (!s || s.day !== day || !player(s.name)) {
    const el = pool();
    s = { day, name: el[X.hashStr("career:" + day) % el.length].name, guesses: [], done: false, won: false };
    save("mp-career-day", s);
  }
  return s;
}
const newEndless = () => { const el = pool(); return { name: el[rnd(el.length)].name, guesses: [], done: false, won: false }; };
const cState = () => cmode === "daily" ? careerDaily() : (CE ||= newEndless());
const cSave = s => { if (cmode === "daily") save("mp-career-day", s); };
const stars = tries => tries <= 1 ? 3 : tries <= 3 ? 2 : 1;

function careerGuess(name) {
  const s = cState(), x = player(s.name);
  if (s.done || s.guesses.includes(name) || !player(name)) return;
  s.guesses.push(name);
  if (name === s.name) { s.done = true; s.won = true; }
  else if (s.guesses.length >= CMAX) s.done = true;
  cSave(s);
  if (s.done) careerFinished(s, x);
  renderCareer();
  if (!s.done) $("cQ")?.focus();
}
function careerGiveUp() { const s = cState(); if (s.done) return; s.done = true; cSave(s); careerFinished(s, player(s.name)); renderCareer(); }
function careerFinished(s, x) {
  const st = load("mp-career-stats", { played: 0, wins: 0, streak: 0, best: 0, last: "" });
  if (cmode === "daily") {
    st.played++;
    if (s.won) {
      st.wins++;
      const yest = new Date(Date.now() - 864e5).toISOString().slice(0, 10);
      st.streak = st.last === yest ? st.streak + 1 : 1; st.best = Math.max(st.best, st.streak); st.last = s.day;
    } else st.streak = 0;
    save("mp-career-stats", st);
  }
  if (s.won) MPG.onWin(x, { src: "career", tries: s.guesses.length });
}

function renderCareer() {
  const d = t(), s = cState(), x = player(s.name);
  const el = $("v-career");
  if (!x) { el.innerHTML = `<div class="page"><div class="loading">${esc(d.loading)}</div></div>`; return; }
  const misses = s.guesses.filter(n => n !== s.name).length;
  const shown = s.done ? 99 : 2 + misses;                // clubs + extra clues revealed so far
  const clubs = x.clubs.map((c, k) => {
    const open = k < shown, now = open && x.cur === k;
    return `<li class="${open ? "open" : "shut"}${k === shown - 1 && !s.done && k > 1 ? " fresh" : ""}">
      <span class="step">${k + 1}</span>
      <span class="ck">${kit(open ? X.clubKit(c) : X.NEUTRAL, { mini: true })}</span>
      <span class="cn">${open ? esc(c) : "? ? ?"}</span>${now ? `<span class="now">${esc(d.cNow)}</span>` : ""}</li>`;
  }).join("");
  const extra = Math.max(0, shown - x.clubs.length);
  const clue = (k, label, value) => `<div class="clue ${extra > k ? "" : "shut"}"><small>${esc(label)}</small><b>${extra > k ? value : "?"}</b></div>`;
  const rows = s.guesses.slice().reverse().map(n => {
    const g = player(n), ok = n === s.name;
    const c = (a, b) => a ? "hit" : b ? "near" : "";
    return `<li class="${ok ? "win" : ""}"><span class="mk">${kit(X.kitFor(g), { mini: true })}</span><span class="nm">${esc(n)}</span>
      <i class="${c(g.country === x.country, X.cont(g.country) && X.cont(g.country) === X.cont(x.country))}" title="${esc(d.cCountry)}">${X.flag(g.country)}</i>
      <i class="${c(g.pos === x.pos)}" title="${esc(d.cPos)}">${esc(g.pos)}</i>
      <i class="${c(g.born === x.born, Math.abs(g.born - x.born) <= 3)}" title="${esc(d.cBorn)}">${g.born}${g.born < x.born ? "↑" : g.born > x.born ? "↓" : ""}</i></li>`;
  }).join("");
  const st = load("mp-career-stats", { played: 0, wins: 0, streak: 0, best: 0 });
  let end = "";
  if (s.done) {
    const tries = s.guesses.length;
    end = `<div class="end">
      <h2 class="disp">${esc(s.won ? d.win(x.name) : d.lose(x.name))}</h2>
      ${s.won ? `<div class="stars" aria-label="${stars(tries)}/3">${"★".repeat(stars(tries))}<span>${"★".repeat(3 - stars(tries))}</span></div>` : ""}
      <div>${X.flag(x.country)} ${esc(X.ctry(x.country))} · ${esc(d.pos[x.pos])} · ${esc(d.born)} ${x.born}</div>
      ${cmode === "daily" ? `<p class="soft">${esc(d.cTomorrow)}</p>` : ""}
      <div class="acts"><button class="btn" id="cShare">${esc(d.copy)}</button>
        <button class="btn ghost" id="cNext">${esc(d.cNext)}</button></div><div id="cOut"></div></div>`;
  }
  el.innerHTML = `<div class="duo">
    <section class="pitch tight">
      <div class="modes"><button id="cmDaily" aria-pressed="${cmode === "daily"}">${esc(d.daily)}</button><button id="cmEnd" aria-pressed="${cmode === "endless"}">${esc(d.cEndless)}</button></div>
      <p class="pnote">${esc(d.cIntro)}</p>
      <ol class="career">${clubs}</ol>
      <div class="clues">${clue(0, d.cCountry, `${X.flag(x.country)} ${esc(X.ctry(x.country))}`)}${clue(1, d.cPos, esc(d.pos[x.pos]))}${clue(2, d.cBorn, x.born)}</div>
    </section>
    <section class="play">
      <label class="lbl" for="cQ">${esc(d.guessLabel)}</label>
      <div class="askrow">${askHTML("c", d, s.done)}<button class="btn ghost" id="cGive" ${s.done ? "disabled" : ""}>${esc(d.giveUp)}</button></div>
      <p class="soft small">${esc(d.left(CMAX - s.guesses.length))} · ${esc(d.cHow)}</p>
      <ul class="cguess">${rows}</ul>
      ${end}
      <div class="stats">${[[d.played, st.played], [d.winPct, st.played ? Math.round(100 * st.wins / st.played) : 0], [d.streak, st.streak], [d.best, st.best]]
        .map(([l, v]) => `<div><b>${num(v)}</b>${esc(l)}</div>`).join("")}</div>
    </section></div>`;
  searchBox("c", careerGuess, () => new Set(cState().guesses));
}
function careerShare() {
  const s = cState(), d = t();
  const sq = s.guesses.map(n => n === s.name ? "🟩" : "🟥").join("") + "⬛".repeat(CMAX - s.guesses.length);
  return `${d.gCareer} ${cmode === "daily" ? s.day : "(" + d.cEndless + ")"} ${s.won ? "★".repeat(stars(s.guesses.length)) + " " + s.guesses.length : "X"}/${CMAX}\n${sq}\n${location.origin}/#career`;
}
$("v-career").addEventListener("click", e => {
  const id = e.target.closest("button")?.id;
  if (id === "cmDaily") { cmode = "daily"; renderCareer(); }
  if (id === "cmEnd") { cmode = "endless"; renderCareer(); }
  if (id === "cGive") careerGiveUp();
  if (id === "cNext") { cmode = "endless"; CE = newEndless(); renderCareer(); $("cQ").focus(); }
  if (id === "cShare") copy(careerShare(), e.target, "cOut");
});

// ===================================================================== HIGHER OR LOWER
// Two players, one question: older or younger? more or fewer clubs? more or less famous?
// One wrong answer ends the run. Fame = Wikipedia editions (players.json is sorted by it).
const CATS = ["mix", "age", "clubs", "fame"];
let H = null, hcat = load("mp-hol-cat", "mix");
const holPool = () => X.P.slice(0, 1500);
const value = (p, c) => c === "age" ? p.born : c === "clubs" ? p.clubs.length : p.i + 1;
function nextPlayer(a, c) {
  const pl = holPool();
  for (let k = 0; k < 40; k++) {
    const b = pl[rnd(pl.length)];
    if (b !== a && value(b, c) !== value(a, c) && (c !== "fame" || Math.abs(b.i - a.i) > 25)) return b;
  }
  return pl[(a.i + 7) % pl.length];
}
function newRound(a, streak) {
  const c = hcat === "mix" ? CATS[1 + rnd(3)] : hcat;
  a = a || holPool()[rnd(holPool().length)];
  H = { a, b: nextPlayer(a, c), c, streak, phase: "ask", fresh: true };
}
// For each category: is "up" (older / more clubs / more famous) the right answer?
const isUp = (a, b, c) => c === "age" ? b.born < a.born : c === "clubs" ? b.clubs.length > a.clubs.length : b.i < a.i;
function answer(up) {
  if (!H || H.phase !== "ask") return;
  const ok = isUp(H.a, H.b, H.c) === up;
  H.phase = ok ? "right" : "over";
  if (ok) H.streak++;
  const best = load("mp-hol-best", {});
  H.newBest = H.streak > (best[hcat] || 0);
  if (H.newBest) { best[hcat] = H.streak; save("mp-hol-best", best); }
  if (ok) MPG.feat("holBest", H.streak);
  renderHol();
  countUp();
  if (ok) setTimeout(() => { if (H.phase === "right") { newRound(H.b, H.streak); renderHol(); } }, 1500);
}
function countUp() {
  const el = document.querySelector("#v-hol .val[data-to]");
  if (!el) return;
  const to = +el.dataset.to, from = +el.dataset.from, fmt = el.dataset.c, t0 = performance.now();
  const show = v => { el.textContent = valueText(fmt, v); };
  if (matchMedia("(prefers-reduced-motion: reduce)").matches) return show(to);
  const step = now => { const k = Math.min(1, (now - t0) / 650); show(Math.round(from + (to - from) * (1 - (1 - k) ** 3))); if (k < 1) requestAnimationFrame(step); };
  requestAnimationFrame(step);
}
const valueText = (c, v) => { const d = t(); return c === "age" ? d.hvAge(v) : c === "clubs" ? d.hvClubs(v) : d.hvFame(num(v)); };

function holCard(p, c, side, hidden) {
  const d = t(), v = value(p, c), cls = side === "b" && H.phase !== "ask" ? (H.phase === "over" ? "bad" : "good") : "";
  return `<div class="hcard ${cls} ${side === "b" && H.fresh ? "slide" : ""}">
    <div class="hkit">${kit(X.kitFor(p), { label: p.name.split(" ").slice(-1)[0].toUpperCase(), title: p.name })}</div>
    <h3 class="disp">${esc(p.name)}</h3>
    <div class="soft">${X.flag(p.country)} ${esc(X.ctry(p.country))} · ${esc(d.pos[p.pos])}</div>
    ${hidden ? `<div class="val q">?</div>`
      : side === "b" ? `<div class="val" data-c="${c}" data-from="${value(H.a, c)}" data-to="${v}">${esc(valueText(c, value(H.a, c)))}</div>`
      : `<div class="val">${esc(valueText(c, v))}</div>`}
  </div>`;
}
function renderHol() {
  const d = t(), el = $("v-hol");
  if (!X.P.length) { el.innerHTML = `<div class="page"><div class="loading">${esc(d.loading)}</div></div>`; return; }
  if (!H) newRound(null, 0);
  const best = load("mp-hol-best", {})[hcat] || 0;
  const q = { age: d.hqAge, clubs: d.hqClubs, fame: d.hqFame }[H.c](H.b.name, H.a.name);
  const [up, down] = { age: [d.hOlder, d.hYounger], clubs: [d.hMore, d.hFewer], fame: [d.hMoreF, d.hLessF] }[H.c];
  const over = H.phase === "over";
  el.innerHTML = `<div class="page wide">
    <div class="hhead"><h2 class="disp">${esc(d.gHigher)}</h2>
      <div class="hscore"><div><b>${num(H.streak)}</b>${esc(d.streak)}</div><div><b>${num(best)}</b>${esc(d.best)}</div></div></div>
    <div class="seg" id="hSeg" role="group">${CATS.map(c => `<button data-c="${c}" aria-pressed="${c === hcat}">${esc(d["hc_" + c])}</button>`).join("")}</div>
    <p class="hq">${esc(q)}</p>
    <div class="versus">${holCard(H.a, H.c, "a")}<div class="vs disp">VS</div>${holCard(H.b, H.c, "b", H.phase === "ask")}</div>
    <div class="hbtns">${H.phase === "ask"
      ? `<button class="btn big" id="hUp">▲ ${esc(up)}</button><button class="btn big alt" id="hDown">▼ ${esc(down)}</button>`
      : H.phase === "right" ? `<p class="ok">✔ ${esc(d.hRight)}</p>` : ""}</div>
    ${over ? `<div class="end">
      <h2 class="disp">${esc(d.hOver(H.streak))}</h2>
      ${H.newBest && H.streak ? `<p class="ev">🏆 ${esc(d.hNewBest)}</p>` : ""}
      <div class="acts"><button class="btn" id="hAgain">${esc(d.hAgain)}</button><button class="btn ghost" id="hShare">${esc(d.copy)}</button></div><div id="hOut"></div></div>` : ""}
    <p class="note">${esc(d.hFameNote)}</p></div>`;
  H.fresh = false;
}
$("v-hol").addEventListener("click", e => {
  const b = e.target.closest("button");
  if (!b) return;
  if (b.id === "hUp") answer(true);
  if (b.id === "hDown") answer(false);
  if (b.id === "hAgain") { newRound(null, 0); renderHol(); }
  if (b.id === "hShare") copy(`${t().gHigher}: ${t().hShare(H.streak, t()["hc_" + hcat])} ${"🔥".repeat(Math.min(10, Math.ceil(H.streak / 3)))}\n${location.origin}/#higher`, b, "hOut");
  if (b.dataset.c) { hcat = b.dataset.c; save("mp-hol-cat", hcat); newRound(null, 0); renderHol(); }
});
document.addEventListener("keydown", e => {
  if (X.view !== "play" || X.game !== "hol" || e.target.closest("input,select,textarea")) return;
  if (e.key === "ArrowUp") { e.preventDefault(); answer(true); }
  if (e.key === "ArrowDown") { e.preventDefault(); answer(false); }
});

// ===================================================================== ALBUM & BADGES
// Every player you guess becomes a sticker. Badges come from what you've done (all on this device).
const album = () => load("mp-album", []);
const feats = () => load("mp-feats", {});
const BADGES = [
  ["first", "⚽", c => [Math.min(c.n, 1), 1]],
  ["sniper", "🎯", c => [c.f.sniper ? 1 : 0, 1]],
  ["pure", "🧠", c => [c.f.pure ? 1 : 0, 1]],
  ["fire", "🔥", c => [Math.min(c.run, 7), 7]],
  ["scout", "🔎", c => [Math.min(c.n, 25), 25]],
  ["chief", "📋", c => [Math.min(c.n, 100), 100]],
  ["legend", "🏟️", c => [Math.min(c.n, 250), 250]],
  ["globe", "🌍", c => [Math.min(c.conts, 5), 5]],
  ["historian", "📜", c => [Math.min(c.f.careerWins || 0, 10), 10]],
  ["genius", "📚", c => [c.f.careerPerfect ? 1 : 0, 1]],
  ["roll", "📈", c => [Math.min(c.f.holBest || 0, 10), 10]],
  ["unstoppable", "🚀", c => [Math.min(c.f.holBest || 0, 25), 25]],
  ["podium", "🥇", c => [c.rank && c.rank <= 3 ? 1 : 0, 1]],
];
function context() {
  const a = album(), f = feats(), me = X.ME || {}, D = X.D;
  const conts = new Set(a.map(s => X.cont(player(s.n)?.country || "")).filter(Boolean));
  return { n: a.length, f, conts: conts.size, run: Math.max((D && D.run && D.run.best) || 0, (me.run && me.run.best) || 0), rank: me.weekRank };
}
function checkBadges() {
  const c = context(), have = new Set(load("mp-badges", [])), fresh = [];
  for (const [k, , test] of BADGES) { const [cur, goal] = test(c); if (cur >= goal && !have.has(k)) { have.add(k); fresh.push(k); } }
  if (fresh.length) { save("mp-badges", [...have]); fresh.forEach(k => toast(k)); }
}
let toastQ = [], toastOn = false;
function toast(k) {
  toastQ.push(k);
  if (toastOn) return;
  const next = () => {
    const key = toastQ.shift();
    if (!key) { toastOn = false; $("toast").hidden = true; return; }
    toastOn = true;
    const [, icon] = BADGES.find(b => b[0] === key), [name] = t().badges[key];
    $("toast").innerHTML = `<span class="ti">${icon}</span><span><small>${esc(t().badgeNew)}</small><b>${esc(name)}</b></span>`;
    $("toast").hidden = false; $("toast").classList.remove("in"); void $("toast").offsetWidth; $("toast").classList.add("in");
    setTimeout(next, 3200);
  };
  next();
}

function renderAlbum() {
  const d = t(), a = album(), c = context(), have = new Set(load("mp-badges", []));
  const total = X.P.length || 5000, open = $("album").dataset.all === "1";
  const list = a.slice().reverse().map(s => ({ s, p: player(s.n) })).filter(x => x.p);
  const shown = open ? list : list.slice(0, 24);
  $("album").innerHTML = `
    <div class="box">
      <h3>${esc(d.bTitle)} <small class="soft">${have.size}/${BADGES.length}</small></h3>
      <ul class="badges">${BADGES.map(([k, icon, test]) => {
        const [cur, goal] = test(c), done = have.has(k) || cur >= goal, [name, desc] = d.badges[k];
        return `<li class="${done ? "got" : ""}" title="${esc(desc)}"><span class="bi">${icon}</span><b>${esc(name)}</b><small>${esc(desc)}</small>
          ${done ? "" : goal > 1 ? `<i class="bar"><i style="width:${Math.round(100 * cur / goal)}%"></i></i><small>${num(cur)}/${num(goal)}</small>` : ""}</li>`;
      }).join("")}</ul>
    </div>
    <div class="box">
      <h3>${esc(d.alTitle)}</h3>
      <p>${esc(d.alCount(num(a.length), num(total)))}</p>
      <i class="bar big"><i style="width:${Math.max(a.length ? 1 : 0, Math.round(100 * a.length / total))}%"></i></i>
      ${list.length ? `<ul class="stickers">${shown.map(({ s, p }) => `<li class="${p.i < 300 ? "gold" : ""}">
          <span class="sk">${kit(X.kitFor(p), { mini: true })}</span><b>${esc(p.name)}</b><small>${X.flag(p.country)} ${esc(d.src[s.s] || "")}</small></li>`).join("")}</ul>
        ${list.length > 24 ? `<button class="btn ghost" id="alMore">${esc(open ? d.alLess : d.alAll(num(list.length)))}</button>` : ""}`
      : `<div class="empty">${esc(d.alEmpty)}</div>`}
    </div>`;
}
$("album").addEventListener("click", e => {
  if (e.target.id === "alMore") { $("album").dataset.all = $("album").dataset.all === "1" ? "" : "1"; renderAlbum(); }
});

// ===================================================================== hooks used by app.js
window.MPG = {
  render(g) { if (g === "career") renderCareer(); else if (g === "hol") renderHol(); },
  ready() { const d = X.D; if (d && d.done && d.won && d.target) MPG.onWin(d.target, { src: "daily" }); else checkBadges(); },
  renderAlbum,
  /** A player was guessed: add the sticker and record feats. */
  onWin(p, info = {}) {
    if (!p || !p.name) return;
    const a = album();
    if (!a.some(s => s.n === p.name)) { a.push({ n: p.name, s: info.src || "", d: X.dayOf() }); save("mp-album", a); }
    const f = feats();
    if ((info.src === "daily" || info.src === "practice") && info.tries && info.tries <= 2) f.sniper = 1;
    if (info.src === "daily" && info.pure) f.pure = 1;
    if (info.src === "career") { f.careerWins = (f.careerWins || 0) + 1; if (info.tries === 1) f.careerPerfect = 1; }
    save("mp-feats", f);
    checkBadges();
  },
  feat(k, v) { const f = feats(); if (v > (f[k] || 0)) { f[k] = v; save("mp-feats", f); checkBadges(); } },
};
// app.js may have drawn before this file loaded
if (X.P.length) { X.render(); MPG.ready(); }
}
