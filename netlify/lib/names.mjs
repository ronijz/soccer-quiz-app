// Username rules: 3–16 letters/numbers (any alphabet) plus _ . -
// The "skeleton" is what we compare for duplicates and bad words:
// "B1G_B0SS" and "big.boss" are the same name.

// ISO 3166 country codes + the four UK football nations (same list as the app)
export const REGIONS = new Set((
  "AD AE AF AG AI AL AM AO AR AS AT AU AW AX AZ BA BB BD BE BF BG BH BI BJ BL BM BN BO BQ BR BS BT BW BY BZ " +
  "CA CC CD CF CG CH CI CK CL CM CN CO CR CU CV CW CX CY CZ DE DJ DK DM DO DZ EC EE EG EH ER ES ET FI FJ FK FM " +
  "FO FR GA GB GD GE GF GG GH GI GL GM GN GP GQ GR GT GU GW GY HK HN HR HT HU ID IE IL IM IN IQ IR IS IT JE JM " +
  "JO JP KE KG KH KI KM KN KP KR KW KY KZ LA LB LC LI LK LR LS LT LU LV LY MA MC MD ME MF MG MH MK ML MM MN MO " +
  "MP MQ MR MS MT MU MV MW MX MY MZ NA NC NE NF NG NI NL NO NP NR NU NZ OM PA PE PF PG PH PK PL PM PN PR PS PT " +
  "PW PY QA RE RO RS RU RW SA SB SC SD SE SG SH SI SJ SK SL SM SN SO SR SS ST SV SX SY SZ TC TD TG TH TJ TK TL " +
  "TM TN TO TR TT TV TW TZ UA UG US UY UZ VA VC VE VG VI VN VU WF WS XK YE YT ZA ZM ZW GB-ENG GB-SCT GB-WLS GB-NIR"
).split(" "));

const LEET = { 0: "o", 1: "i", 3: "e", 4: "a", 5: "s", 7: "t", 8: "b", "@": "a", "$": "s", "!": "i" };

export function skeleton(name) {
  return name.normalize("NFKC").toLowerCase()
    .normalize("NFD").replace(/[̀-ͯ]/g, "")
    .replace(/[0134578@$!]/g, c => LEET[c])
    .replace(/[_.\-\s]/g, "")
    .replace(/(.)\1+/g, "$1");           // "fuuuck" -> "fuck"
}

// Words that are blocked anywhere inside a name. Only distinctive words go here:
// short ones would block real names ("lund" -> Lundberg, "maric" -> Marić, "nazi" -> Nazir).
const BLOCK_INSIDE = [
  // English
  "fuck", "shit", "cunt", "bitch", "nigger", "nigga", "faggot", "whore", "slut", "rapist", "hitler",
  "pedophile", "paedo", "pussy", "penis", "vagina", "porn", "wank", "twat", "asshole", "motherf",
  // Spanish
  "puta", "mierda", "pendej", "maricon", "chinga", "culero", "cabron", "follar", "joder", "gilipolla",
  // French
  "merde", "salope", "putain", "encul", "connard", "batard",
  // Hindi / Urdu (romanised)
  "chutiy", "madarchod", "bhenchod", "behenchod", "gandu", "bhosd", "harami",
  // Arabic
  "sharmut", "sharmoot", "شرموط", "منيوك", "قحبة", "زبي",
  // Chinese
  "操你", "傻逼", "妈的", "鸡巴", "婊子", "草泥马",
  // Hindi (Devanagari)
  "चूतिया", "मादरचोद", "भेनचोद", "गांडू", "रंडी",
].map(w => skeleton(w));
// Short words and reserved names: blocked only as the whole name
const BLOCK_EXACT = ["ass", "fag", "cum", "sex", "anal", "dick", "cock", "nazi", "isis", "puto", "verga", "cono",
  "randi", "kus", "كس", "屌", "admin", "administrator", "moderator", "mod", "root", "system", "null",
  "undefined", "support", "official", "netlify", "mysteryplayer", "anonymous"].map(w => skeleton(w));

export function checkName(raw) {
  const name = String(raw || "").normalize("NFKC").trim();
  const len = [...name].length;
  if (len < 3 || len > 16) return { error: "short" };
  if (!/^[\p{L}\p{N}][\p{L}\p{M}\p{N}_.\-]*$/u.test(name) || /[_.\-]{2,}/.test(name)) return { error: "chars" };
  const key = skeleton(name);
  if (key.length < 2) return { error: "chars" };
  if (BLOCK_EXACT.includes(key) || BLOCK_INSIDE.some(w => key.includes(w))) return { error: "bad" };
  return { name, key };
}

export const checkCountry = cc => REGIONS.has(String(cc || "")) ? String(cc) : null;

const CODE_CHARS = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"; // no 0/O or 1/I
export function recoveryCode(bytes) {
  return [...bytes.subarray(0, 6)].map(b => CODE_CHARS[b % 32]).join("");
}
export const cleanCode = c => String(c || "").toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 6);
