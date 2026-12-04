// Reads the fields a salesperson needs from the text of a business card.
// Mobile numbers and emails have a fixed shape, so they are found reliably.
// The company and the person's name are a best guess (cards have no fixed
// layout); the app marks them for the salesperson to check.
//
// Input: the recognised text as lines, optionally with each line's height
// in pixels (bigger text is more likely the company name).

const COMPANY_WORDS = /\b(stores?|traders?|trading|enterprises?|agenc(y|ies)|electricals?|electronics|hardwares?|industr(y|ies)|pvt|private|ltd|limited|llp|corporation|corp|company|co\.|& sons|sons|mart|super ?market|bakery|cafe|restaurant|hotel|textiles?|jewell?ers?|motors|associates|solutions|systems|technologies|services|distributors?|wholesale|exports?|imports?|pharma|medicals?|clinic|hospital|builders?|constructions?|infra|steels?|cements?|paints?|plastics?|foods?|sweets|bhavan|emporium|centre|center|depot|works)\b/i;
const ROLE_WORDS = /\b(proprietor|propr?\.?|owner|partner|director|managing director|md|ceo|cfo|coo|founder|co-founder|manager|gm|general manager|sales|marketing|executive|officer|head|accountant|consultant|engineer|chairman|president|secretary)\b/i;
const ADDRESS_WORDS = /\b(road|rd\.?|street|st\.?|nagar|colony|lane|cross|main|salai|bazaar|bazar|market|near|opp\.?|opposite|po|p\.o\.|dist\.?|district|taluk|pin|pincode|floor|building|complex|plot|no\.|door|tamil ?nadu|thanjavur|trichy|tiruchirappalli|chennai|madurai|coimbatore|kumbakonam|india)\b/i;
const EMAIL_RE = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;
const WEB_RE = /\b((?:https?:\/\/)?(?:www\.)[A-Za-z0-9.-]+\.[A-Za-z]{2,}(?:\/\S*)?)/gi;
// Runs of digits that may be split by spaces, dashes, dots or brackets.
const NUM_RE = /(?:\+?\d[\d\s\-().]{7,}\d)/g;

function digitsOf(s) { return s.replace(/\D/g, ""); }
export function asMobile(s) {
  let d = digitsOf(s);
  if (d.length === 12 && d.startsWith("91")) d = d.slice(2);
  if (d.length === 11 && d.startsWith("0")) d = d.slice(1);
  return /^[6-9]\d{9}$/.test(d) ? d : null;
}

// Fixes letters ML Kit commonly reads inside numbers (O→0, l/I→1, S→5, B→8).
function fixDigits(s) {
  return s.replace(/(?<=[\d\s-])[Oo](?=[\d\s-])/g, "0").replace(/(?<=[\d\s-])[lI|](?=[\d\s-])/g, "1")
    .replace(/(?<=\d)S(?=\d|\b)/g, "5").replace(/(?<=\d)B(?=\d|\b)/g, "8");
}

function cleanName(s) {
  return s.replace(/^[^A-Za-z஀-௿]+|[^A-Za-z.஀-௿)]+$/g, "").replace(/\s{2,}/g, " ").trim();
}
function titleCase(s) {
  if (s !== s.toUpperCase()) return s;
  return s.toLowerCase().replace(/(^|[\s.&(-])([a-z])/g, (m, a, b) => a + b.toUpperCase());
}
const looksLikeName = (s) => /^[A-Za-z][A-Za-z.\s']{2,40}$/.test(s) && s.split(/\s+/).length <= 4 && !COMPANY_WORDS.test(s) && !ADDRESS_WORDS.test(s);

export function parseCard(input) {
  const lines = (Array.isArray(input) ? input : String(input || "").split(/\r?\n/).map((text) => ({ text })))
    .map((l) => ({ text: fixDigits(String(l.text || "").trim()), h: l.height || 0 }))
    .filter((l) => l.text);

  const mobiles = [], others = [], emails = [], webs = [];
  const used = new Set();
  lines.forEach((l, i) => {
    const em = l.text.match(EMAIL_RE);
    if (em) { em.forEach((e) => emails.push(e.toLowerCase())); used.add(i); }
    const wb = l.text.replace(EMAIL_RE, " ").match(WEB_RE);
    if (wb) { wb.forEach((w) => webs.push(w.toLowerCase())); used.add(i); }
    const nums = l.text.replace(EMAIL_RE, " ").match(NUM_RE) || [];
    // "94431 22346 / 55210" style: a second number sharing the first half.
    const expanded = [];
    nums.forEach((n) => n.split(/\s*[/,]\s*/).forEach((p) => expanded.push(p)));
    expanded.forEach((n) => {
      const m = asMobile(n);
      if (m) { if (!mobiles.includes(m)) mobiles.push(m); used.add(i); }
      else if (digitsOf(n).length >= 6) { others.push({ kind: "phone", value: n.trim() }); used.add(i); }
    });
    if (/(ph|tel|mob|cell|phone|whatsapp|fax)\s*[:.]/i.test(l.text) && (nums.length || em)) used.add(i);
  });

  // The person: the line just above (or holding) a role word, else a name-shaped line.
  let person = null, role = null;
  lines.forEach((l, i) => {
    if (person || used.has(i) || !ROLE_WORDS.test(l.text)) return;
    const roleMatch = l.text.match(ROLE_WORDS);
    const own = cleanName(l.text.slice(0, roleMatch.index).replace(/[,|–—-]+\s*$/, ""));
    role = roleMatch ? titleCase(roleMatch[0]) : null;
    if (own && looksLikeName(own) && !ROLE_WORDS.test(own)) { person = own; used.add(i); return; }
    const prev = lines[i - 1];
    if (prev && !used.has(i - 1) && looksLikeName(cleanName(prev.text)) && !ROLE_WORDS.test(prev.text)) { person = cleanName(prev.text); used.add(i - 1); }
    used.add(i);
  });

  // The company: a line with a business word, preferring the biggest text.
  const free = lines.map((l, i) => ({ ...l, i })).filter((l) => !used.has(l.i) && !ADDRESS_WORDS.test(l.text) && /[A-Za-z]{2,}/.test(l.text));
  const byBusiness = free.filter((l) => COMPANY_WORDS.test(l.text));
  const pool = byBusiness.length ? byBusiness : free;
  const company = pool.length ? pool.slice().sort((a, b) => (b.h - a.h) || (a.i - b.i))[0] : null;
  if (company) used.add(company.i);
  if (!person) {
    const cand = free.find((l) => !used.has(l.i) && looksLikeName(cleanName(l.text)));
    if (cand) { person = cleanName(cand.text); used.add(cand.i); }
  }
  // The salesperson's company field falls back to the email's domain name.
  let companyName = company ? cleanName(company.text) : null;
  if (!companyName && emails[0] && !/gmail|yahoo|hotmail|outlook|rediff|icloud/i.test(emails[0])) { const d = emails[0].split("@")[1].split(".")[0]; companyName = d.charAt(0).toUpperCase() + d.slice(1); }

  return {
    company: companyName ? titleCase(companyName) : null,
    person: person ? titleCase(person) : null,
    role,
    mobile: mobiles[0] || null,
    email: emails[0] || null,
    // Everything else on the card, so the salesperson can pick it instead.
    alternates: [
      ...mobiles.slice(1).map((v) => ({ kind: "mobile", value: v })),
      ...emails.slice(1).map((v) => ({ kind: "email", value: v })),
      ...others, ...webs.map((v) => ({ kind: "website", value: v })),
    ],
    text: lines.map((l) => l.text).join("\n"),
  };
}
