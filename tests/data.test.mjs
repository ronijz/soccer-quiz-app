// Checks the public data files: run with  npm test
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = f => JSON.parse(readFileSync(new URL("../" + f, import.meta.url), "utf8"));
const P = read("players.json"), C = read("countries.json"), K = read("kits.json"), KO = read("kit_overrides.json");
const fold = s => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
const HEX = /^#[0-9A-F]{6}$/i, PATTERNS = ["solid", "stripes", "hoops", "sash", "halves", "band", "checks"];

test("about 5,000 players, mostly current", () => {
  assert.ok(P.length >= 4750 && P.length <= 5250, `${P.length} players`);
  const current = P.filter(p => p.length > 5).length / P.length;
  assert.ok(current >= 0.6 && current <= 0.7, `current share ${current.toFixed(2)}`);
});

test("no duplicate names (also ignoring accents and case)", () => {
  const seen = new Map();
  for (const [name] of P) {
    const k = fold(name);
    assert.ok(!seen.has(k), `duplicate: ${name} / ${seen.get(k)}`);
    seen.set(k, name);
  }
});

test("every player has all the required fields", () => {
  for (const p of P) {
    const [name, country, pos, born, clubs, cur] = p;
    const where = JSON.stringify(p);
    assert.ok(p.length === 5 || p.length === 6, where);
    assert.ok(typeof name === "string" && name.trim() === name && name.length > 1 && !/^Q\d+$/.test(name), where);
    assert.ok(C[country], "unknown country: " + where);
    assert.ok(["GK", "DF", "MF", "FW"].includes(pos), where);
    assert.ok(Number.isInteger(born) && born > 1850 && born < 2015, where);
    const list = clubs.split("|");
    assert.ok(clubs && list.every(Boolean) && list.length <= 12, where);
    if (p.length === 6) assert.ok(Number.isInteger(cur) && cur >= 0 && cur < list.length, where);
  }
});

test("countries: flag, continent and the 5 languages, no Arabic", () => {
  for (const [en, c] of Object.entries(C)) {
    for (const k of ["flag", "en", "zh", "hi", "es", "fr"]) assert.ok(c[k], `${en}.${k}`);
    assert.ok(!("ar" in c), en + " still has Arabic");
  }
});

test("kit colours are valid", () => {
  for (const [kind, map] of [["clubs", K.clubs], ["nations", K.nations], ["clubs", KO.clubs], ["nations", KO.nations]]) {
    for (const [team, [a, b, pat = "solid", sl]] of Object.entries(map)) {
      assert.ok(HEX.test(a) && HEX.test(b) && (!sl || HEX.test(sl)), `${kind}: ${team}`);
      assert.ok(PATTERNS.includes(pat), `${kind}: ${team} pattern ${pat}`);
    }
  }
});

test("Latin names have no Greek/Cyrillic look-alike letters (they break search)", () => {
  for (const [name] of P) {
    if (/\p{Script=Latin}/u.test(name)) assert.ok(!/[\p{Script=Greek}\p{Script=Cyrillic}]/u.test(name), name);
  }
});

test("Career Path and Higher or Lower have enough well-known players", () => {
  const top = P.slice(0, 1500);
  assert.ok(top.filter(p => p[4].split("|").length >= 4).length > 400);
  const japan = top.filter(p => p[1] === "Japan").length;
  assert.ok(japan < 200, `${japan} Japanese players in the top 1,500: fame ranking skewed again?`);
});
