// End-to-end checks for the Android app's backend changes, against a real
// Postgres (DATABASE_URL). Run: node --test test/
const { test, before, after } = require("node:test");
const assert = require("node:assert");
const { execFileSync } = require("child_process");
const path = require("path");

process.env.JWT_SECRET ||= "test-secret";
process.env.SPEECH_DISABLED = "true";
process.env.PORT = "0";
process.env.ALERTS_CRON_TOKEN = "cron-test-token";
const { server, start } = require("../src/server");
const { findFollowUp } = require("../src/lib/speech");
const { pool } = require("../src/db/pool");
let base;

async function call(p, { method = "GET", token, body, form, origin } = {}) {
  const headers = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  if (origin) headers.Origin = origin;
  if (body) headers["Content-Type"] = "application/json";
  const res = await fetch(base + p, { method, headers, body: form || (body && JSON.stringify(body)) });
  const text = await res.text();
  let json; try { json = JSON.parse(text); } catch { json = text; }
  return { status: res.status, json, headers: res.headers };
}
function seed(name, phone) {
  execFileSync("node", [path.join(__dirname, "..", "scripts", "seed-org.js"), "--name", name, "--admin-name", "A " + name,
    "--admin-phone", phone, "--admin-password", "pw-" + phone], { env: process.env });
}

before(async () => {
  await start();
  base = `http://127.0.0.1:${server.address().port}`;
  seed("OrgA", "9000000001");
  seed("OrgB", "9000000002");
});
after(async () => { server.close(); await pool.end(); });

const login = async (phone) => (await call("/auth/login", { method: "POST", body: { phone, password: "pw-" + phone } })).json;

test("only SoulvAI front ends get CORS access", async () => {
  for (const o of ["https://app.soulvai.ai", "https://localhost"]) {
    const r = await call("/health", { origin: o });
    assert.equal(r.headers.get("access-control-allow-origin"), o);
  }
  const bad = await call("/health", { origin: "https://evil.example" });
  assert.equal(bad.headers.get("access-control-allow-origin"), null);
});

test("offline resends create one contact, one visit, one card, one follow-up", async () => {
  const { token, user } = await login("9000000001");
  const cid = "11111111-1111-4111-8111-111111111111";
  const c1 = await call("/contacts", { method: "POST", token, body: { name: "Lucky Hardware", phone: "+91 94431 22345", client_id: cid } });
  const c2 = await call("/contacts", { method: "POST", token, body: { name: "Lucky Hardware", phone: "+91 94431 22345", client_id: cid } });
  assert.equal(c1.status, 201); assert.equal(c2.status, 200); assert.equal(c1.json.id, c2.json.id);

  const vid = "22222222-2222-4222-8222-222222222222";
  const mk = () => {
    const f = new FormData();
    f.append("contact_id", c1.json.id); f.append("temperature", "hot"); f.append("products", JSON.stringify(["Trade billing"]));
    f.append("client_id", vid); f.append("note", "Wants e-way bill"); f.append("captured_at", "2026-12-04T05:30:00Z");
    f.append("transcript", "முருகன் சார்"); f.append("transcript_en", "Murugan sir"); f.append("transcript_lang", "ta-in");
    f.append("voice_note", new Blob([Buffer.from("OggS-fake")], { type: "audio/webm" }), "v.webm");
    return f;
  };
  const v1 = await call("/field-captures", { method: "POST", token, form: mk() });
  const v2 = await call("/field-captures", { method: "POST", token, form: mk() });
  assert.equal(v1.status, 201, JSON.stringify(v1.json)); assert.equal(v2.status, 200); assert.equal(v1.json.id, v2.json.id);
  assert.equal(v1.json.note, "Wants e-way bill"); assert.equal(v1.json.transcript_en, "Murugan sir");
  assert.equal(new Date(v1.json.captured_at).toISOString(), "2026-12-04T05:30:00.000Z");
  const db = await pool.query("SELECT count(*)::int n FROM field_captures WHERE client_id = $1", [vid]);
  assert.equal(db.rows[0].n, 1);
  const cards = await pool.query("SELECT count(*)::int n FROM pipeline_cards WHERE contact_id = $1", [c1.json.id]);
  assert.equal(cards.rows[0].n, 1);

  const rid = "33333333-3333-4333-8333-333333333333";
  const due = new Date(Date.now() + 3600e3).toISOString();
  const r1 = await call("/reminders", { method: "POST", token, body: { contact_id: c1.json.id, due_at: due, note: "Demo", client_id: rid } });
  const r2 = await call("/reminders", { method: "POST", token, body: { contact_id: c1.json.id, due_at: due, note: "Demo", client_id: rid } });
  assert.equal(r1.status, 201); assert.equal(r2.status, 200); assert.equal(r1.json.id, r2.json.id);
  assert.equal(r1.json.assigned_to, user.id);
});

test("a repeat visit updates the shop's open lead, no duplicate card", async () => {
  const { token } = await login("9000000001");
  const c = await call("/contacts", { method: "POST", token, body: { name: "Repeat Shop" } });
  for (const t of ["cold", "hot"]) {
    const f = new FormData(); f.append("contact_id", c.json.id); f.append("temperature", t);
    assert.equal((await call("/field-captures", { method: "POST", token, form: f })).status, 201);
  }
  const cards = await pool.query("SELECT temperature FROM pipeline_cards WHERE contact_id = $1", [c.json.id]);
  assert.equal(cards.rows.length, 1); assert.equal(cards.rows[0].temperature, "hot");
});

test("website-style saves without client_id still work as before", async () => {
  const { token } = await login("9000000001");
  const c = await call("/contacts", { method: "POST", token, body: { name: "Walk-in" } });
  const f = new FormData(); f.append("contact_id", c.json.id); f.append("temperature", "cold");
  const v = await call("/field-captures", { method: "POST", token, form: f });
  assert.equal(v.status, 201); assert.equal(v.json.client_id, null);
});

test("no cross-organization writes", async () => {
  const a = await login("9000000001"); const b = await login("9000000002");
  const r = await call("/reminders", { method: "POST", token: a.token, body: { assigned_to: b.user.id, due_at: new Date(Date.now() + 9e6).toISOString() } });
  assert.equal(r.status, 404);
  const bc = await call("/contacts", { method: "POST", token: b.token, body: { name: "B's lead" } });
  const f = new FormData(); f.append("contact_id", bc.json.id); f.append("temperature", "warm");
  const v = await call("/field-captures", { method: "POST", token: a.token, form: f });
  assert.equal(v.status, 404);
});

test("owner report: whole org for admins, own data for others, every number has details", async () => {
  const a = await login("9000000001"); const b = await login("9000000002");
  const c = await call("/contacts", { method: "POST", token: a.token, body: { name: "Geo Shop", phone: "9443100900" } });
  const visit = async (lat, lng, at) => {
    const f = new FormData(); f.append("contact_id", c.json.id); f.append("temperature", "hot");
    f.append("geo_lat", lat); f.append("geo_lng", lng); f.append("captured_at", at);
    assert.equal((await call("/field-captures", { method: "POST", token: a.token, form: f })).status, 201);
  };
  const t0 = Date.now() - 3 * 3600e3;
  await visit(10.787, 79.138, new Date(t0).toISOString());
  await visit(10.7871, 79.1381, new Date(t0 + 3600e3).toISOString());
  await visit(10.85, 79.138, new Date(t0 + 7200e3).toISOString()); // ~7 km north
  const r = await call("/reports/owner", { token: a.token });
  assert.equal(r.status, 200);
  const geo = r.json.visits.filter((v) => v.contact_name === "Geo Shop").reverse();
  assert.deepEqual(geo.map((v) => v.location), ["first", "ok", "far"]);
  assert.ok(geo[2].far_km > 6 && geo[2].far_km < 8);
  assert.equal(geo[0].first_visit, true); assert.equal(geo[1].first_visit, false);
  assert.equal(r.json.kpis.location_flags, 1);
  const me = r.json.team.find((t) => t.user_id === a.user.id);
  assert.ok(me.visits >= 3 && me.hot >= 3);
  assert.equal(r.json.pipeline.stages.length, 7);
  // another organization's admin sees none of it
  const other = await call("/reports/owner", { token: b.token });
  assert.equal(other.json.visits.filter((v) => v.contact_name === "Geo Shop").length, 0);
  // a non-admin is refused
  const u = await call("/auth/users", { method: "POST", token: a.token, body: { name: "Field One", phone: "9000000011", password: "pw-9000000011", role: "salesperson" } });
  assert.ok(u.status < 300, JSON.stringify(u.json));
  const field = await login("9000000011");
  // a salesperson sees only their own numbers, even when asking for someone else's
  const mine = await call(`/reports/owner?user_id=${a.user.id}`, { token: field.token });
  assert.equal(mine.status, 200); assert.equal(mine.json.scope, "person");
  assert.equal(mine.json.visits.length, 0); assert.deepEqual(mine.json.team.map((t) => t.user_id), [field.user.id]);
  const fd = await call(`/reports/details?kind=visits&user_id=${a.user.id}`, { token: field.token });
  assert.equal(fd.json.rows.length, 0);

  // every number has rows behind it that match it
  const o = r.json;
  for (const [kind, n] of [["visits", o.kpis.visits], ["new_shops", o.kpis.new_shops], ["hot", o.kpis.hot], ["flags", o.kpis.location_flags], ["missed", o.kpis.followups_missed], ["due", o.kpis.followups_due], ["won", o.kpis.won]]) {
    const d = await call(`/reports/details?kind=${kind}&from=${o.from}&to=${o.to}`, { token: a.token });
    assert.equal(d.status, 200, kind); assert.equal(d.json.rows.length, n, kind);
  }
  const flagged = await call(`/reports/details?kind=flags&from=${o.from}&to=${o.to}`, { token: a.token });
  assert.equal(flagged.json.rows[0].contact_name, "Geo Shop");
  // per-person cell = that person's rows
  const perMe = await call(`/reports/details?kind=hot&user_id=${a.user.id}&from=${o.from}&to=${o.to}`, { token: a.token });
  assert.equal(perMe.json.rows.length, me.hot);
  // stage bar
  const st = o.pipeline.stages.find((x) => x.count > 0);
  const sd = await call(`/reports/details?kind=stage&stage=${st.stage}`, { token: a.token });
  assert.equal(sd.json.rows.length, st.count);
  assert.equal((await call("/reports/details?kind=stage&stage=bogus", { token: a.token })).status, 400);
  // shop history: all visits to the shop, by anyone in the org; other orgs get 404
  const h = await call(`/reports/shop/${c.json.id}`, { token: field.token });
  assert.equal(h.status, 200); assert.equal(h.json.visits.length, 3); assert.equal(h.json.contact.name, "Geo Shop");
  assert.equal((await call(`/reports/shop/${c.json.id}`, { token: b.token })).status, 404);
});

test("a visit's reply carries the meeting time found in its transcript; follow-ups can be undone", async () => {
  const a = await login("9000000001"); const b = await login("9000000002");
  const c = await call("/contacts", { method: "POST", token: a.token, body: { name: "Meeting Shop" } });
  const f = new FormData(); f.append("contact_id", c.json.id); f.append("temperature", "warm");
  f.append("transcript", "நாளை 11 மணிக்கு"); f.append("transcript_en", "He asked to meet tomorrow 11 am");
  const v = await call("/field-captures", { method: "POST", token: a.token, form: f });
  assert.equal(v.status, 201);
  const ist = new Date(Date.now() + 330 * 60000); // tomorrow 11:00 India time
  const want = new Date(Date.UTC(ist.getUTCFullYear(), ist.getUTCMonth(), ist.getUTCDate() + 1, 11, 0) - 330 * 60000).toISOString();
  assert.equal(v.json.followup, want);
  const r = await call("/reminders", { method: "POST", token: a.token, body: { due_at: want, note: "Meeting with Meeting Shop" } });
  assert.equal((await call(`/reminders/${r.json.id}`, { method: "DELETE", token: b.token })).status, 404); // other org
  assert.equal((await call(`/reminders/${r.json.id}`, { method: "DELETE", token: a.token })).status, 204);
  const left = await pool.query("SELECT count(*)::int n FROM follow_up_reminders WHERE id = $1", [r.json.id]);
  assert.equal(left.rows[0].n, 0);
});

test("contact mobile and email, decision maker, photos", async () => {
  const { token } = await login("9000000001");
  const c = await call("/contacts", { method: "POST", token, body: { name: "Sri Balaji Stores" } });
  assert.equal(c.status, 201);
  assert.equal((await call("/contacts", { method: "POST", token, body: { name: "X", phone: "94431" } })).status, 400);
  assert.equal((await call("/contacts", { method: "POST", token, body: { name: "X", phone: "5443122345" } })).status, 400);
  assert.equal((await call("/contacts", { method: "POST", token, body: { name: "X", email: "a@b" } })).status, 400);
  const mkForm = () => { const f = new FormData(); f.append("contact_id", c.json.id); f.append("temperature", "warm"); return f; };
  const jpg = (n) => new Blob([Buffer.from("\xff\xd8fake" + n)], { type: "image/jpeg" });

  // bad details are refused and nothing is saved
  let f = mkForm(); f.append("contact_phone", "94431 2234");
  assert.equal((await call("/field-captures", { method: "POST", token, form: f })).status, 400);
  f = mkForm(); f.append("contact_phone", "9443122346"); f.append("contact_email", "ravi@shop");
  assert.equal((await call("/field-captures", { method: "POST", token, form: f })).status, 400);
  f = mkForm(); f.append("dm_met", "no"); f.append("dm_role", "Cousin");
  assert.equal((await call("/field-captures", { method: "POST", token, form: f })).status, 400);
  f = mkForm(); f.append("board_photos", new Blob(["x"], { type: "text/plain" }), "a.txt");
  assert.equal((await call("/field-captures", { method: "POST", token, form: f })).status, 400);
  f = mkForm(); for (let i = 0; i < 4; i++) f.append("board_photos", jpg(i), `b${i}.jpg`);
  assert.equal((await call("/field-captures", { method: "POST", token, form: f })).status, 400);
  assert.equal((await pool.query("SELECT count(*)::int n FROM field_captures WHERE contact_id = $1", [c.json.id])).rows[0].n, 0);

  // a good visit: details saved on the shop, decision maker and photos on the visit
  f = mkForm();
  f.append("contact_person", "Ravi"); f.append("contact_phone", "+91 94431-22346"); f.append("contact_email", "ravi@balaji.in");
  f.append("dm_met", "no"); f.append("dm_name", "Murugan"); f.append("dm_role", "Owner"); f.append("dm_phone", "09443122347");
  f.append("dm_meet_at", "2026-12-05T05:30:00Z");
  f.append("board_photos", jpg(1), "b1.jpg"); f.append("board_photos", jpg(2), "b2.jpg"); f.append("software_photos", jpg(3), "s1.jpg");
  const v = await call("/field-captures", { method: "POST", token, form: f });
  assert.equal(v.status, 201, JSON.stringify(v.json));
  assert.equal(v.json.dm_met, false); assert.equal(v.json.dm_name, "Murugan"); assert.equal(v.json.dm_phone, "9443122347");
  assert.deepEqual(v.json.photos.map((p) => p.kind), ["board", "board", "software"]);
  const shot = await fetch(base + v.json.photos[0].url);
  assert.equal(shot.status, 200);
  const shop = (await pool.query("SELECT phone, email, contact_person FROM contacts WHERE id = $1", [c.json.id])).rows[0];
  assert.deepEqual(shop, { phone: "9443122346", email: "ravi@balaji.in", contact_person: "Ravi" });

  // met the decision maker: no decision-maker fields kept
  f = mkForm(); f.append("dm_met", "yes"); f.append("dm_name", "ignored");
  const v2 = await call("/field-captures", { method: "POST", token, form: f });
  assert.equal(v2.json.dm_met, true); assert.equal(v2.json.dm_name, null);

  // owner view: counted, listed, and shown in the shop's history
  const from = "2000-01-01T00:00:00Z", to = new Date(Date.now() + 60000).toISOString();
  const rep = await call(`/reports/owner?from=${from}&to=${to}`, { token });
  assert.ok(rep.json.kpis.dm_not_met >= 1);
  const det = await call(`/reports/details?kind=dm_not_met&from=${from}&to=${to}`, { token });
  assert.equal(det.json.rows.length, rep.json.kpis.dm_not_met);
  const row = det.json.rows.find((r) => r.id === v.json.id);
  assert.equal(row.dm_role, "Owner"); assert.equal(row.photos.length, 3); assert.equal(row.contact_email, "ravi@balaji.in");
  const hist = await call(`/reports/shop/${c.json.id}`, { token });
  assert.equal(hist.json.contact.contact_person, "Ravi"); assert.equal(hist.json.visits.find((x) => x.id === v.json.id).photos.length, 3);
});

test("business card: photo kept with the visit, reading needs a photo and says when it is off", async () => {
  const { token } = await login("9000000001");
  const c = await call("/contacts", { method: "POST", token, body: { name: "Card Test Stores" } });
  const f = new FormData(); f.append("contact_id", c.json.id); f.append("temperature", "cold");
  f.append("card_photo", new Blob([Buffer.from("\xff\xd8card")], { type: "image/jpeg" }), "card.jpg");
  const v = await call("/field-captures", { method: "POST", token, form: f });
  assert.equal(v.status, 201);
  assert.deepEqual(v.json.photos.map((p) => p.kind), ["card"]);
  const two = new FormData(); two.append("contact_id", c.json.id); two.append("temperature", "cold");
  two.append("card_photo", new Blob(["a"], { type: "image/jpeg" }), "a.jpg"); two.append("card_photo", new Blob(["b"], { type: "image/jpeg" }), "b.jpg");
  assert.equal((await call("/field-captures", { method: "POST", token, form: two })).status, 400);
  assert.equal((await call("/voice/read-card", { method: "POST", token, form: new FormData() })).status, 400);
  const rc = new FormData(); rc.append("card", new Blob([Buffer.from("\xff\xd8x")], { type: "image/jpeg" }), "c.jpg");
  const r = await call("/voice/read-card", { method: "POST", token, form: rc });
  assert.equal(r.status, 503); // no Google credentials on a test machine
  assert.match(r.json.error, /Type the details/);
  assert.equal((await call("/voice/read-card", { method: "POST", form: rc })).status, 401);
});

test("phone stays logged in: renew, rotate, copied token, removal and password reset end it", async () => {
  const jwt = require("jsonwebtoken");
  const admin = await login("9000000001");
  // a fresh salesperson for this test
  const mk = await call("/auth/users", { method: "POST", token: admin.token, body: { name: "Renew Test", phone: "9000000077", password: "pw-9000000077", role: "salesperson" } });
  assert.equal(mk.status, 201);
  const s1 = await login("9000000077");
  assert.ok(s1.refresh_token && s1.refresh_token.length > 30);
  const expired = jwt.sign({ sub: mk.json.id }, process.env.JWT_SECRET, { expiresIn: -10 });
  assert.equal((await call("/contacts", { token: expired })).status, 401);

  // renew: new login works, old refresh token is replaced
  const r1 = await call("/auth/refresh", { method: "POST", body: { refresh_token: s1.refresh_token } });
  assert.equal(r1.status, 200);
  assert.notEqual(r1.json.refresh_token, s1.refresh_token);
  assert.equal((await call("/contacts", { token: r1.json.token })).status, 200);
  // the replaced token used again within a minute: refused, but nothing else ended
  assert.equal((await call("/auth/refresh", { method: "POST", body: { refresh_token: s1.refresh_token } })).status, 401);
  const r2 = await call("/auth/refresh", { method: "POST", body: { refresh_token: r1.json.refresh_token } });
  assert.equal(r2.status, 200);
  // a replaced token used again later = copied: every login of that person ends
  await pool.query("UPDATE refresh_tokens SET revoked_at = now() - interval '5 minutes' WHERE token_hash = encode(sha256($1::bytea), 'hex')", [r1.json.refresh_token]);
  assert.equal((await call("/auth/refresh", { method: "POST", body: { refresh_token: r1.json.refresh_token } })).status, 401);
  assert.equal((await call("/auth/refresh", { method: "POST", body: { refresh_token: r2.json.refresh_token } })).status, 401);

  // password reset ends phone logins
  const s2 = await login("9000000077");
  await call(`/auth/users/${mk.json.id}/reset-password`, { method: "POST", token: admin.token, body: { password: "pw-9000000077" } });
  assert.equal((await call("/auth/refresh", { method: "POST", body: { refresh_token: s2.refresh_token } })).status, 401);
  // an edit that keeps the role does not; a role change does
  const s3 = await login("9000000077");
  await call(`/auth/users/${mk.json.id}`, { method: "PATCH", token: admin.token, body: { name: "Renew Test 2", role: "salesperson" } });
  const r3 = await call("/auth/refresh", { method: "POST", body: { refresh_token: s3.refresh_token } });
  assert.equal(r3.status, 200);
  await call(`/auth/users/${mk.json.id}`, { method: "PATCH", token: admin.token, body: { role: "cce" } });
  assert.equal((await call("/auth/refresh", { method: "POST", body: { refresh_token: r3.json.refresh_token } })).status, 401);
  // removal ends it
  const s4 = await login("9000000077");
  await call(`/auth/users/${mk.json.id}`, { method: "PATCH", token: admin.token, body: { active: false } });
  assert.equal((await call("/auth/refresh", { method: "POST", body: { refresh_token: s4.refresh_token } })).status, 401);
  // log out ends it; expiry ends it; nonsense is refused
  await call(`/auth/users/${mk.json.id}`, { method: "PATCH", token: admin.token, body: { active: true } });
  const s5 = await login("9000000077");
  await call("/auth/logout", { method: "POST", body: { refresh_token: s5.refresh_token } });
  assert.equal((await call("/auth/refresh", { method: "POST", body: { refresh_token: s5.refresh_token } })).status, 401);
  const s6 = await login("9000000077");
  await pool.query("UPDATE refresh_tokens SET expires_at = now() - interval '1 second' WHERE token_hash = encode(sha256($1::bytea), 'hex')", [s6.refresh_token]);
  assert.equal((await call("/auth/refresh", { method: "POST", body: { refresh_token: s6.refresh_token } })).status, 401);
  assert.equal((await call("/auth/refresh", { method: "POST", body: {} })).status, 401);
  // only hashes are stored
  const stored = await pool.query("SELECT count(*)::int n FROM refresh_tokens WHERE token_hash = $1", [s6.refresh_token]);
  assert.equal(stored.rows[0].n, 0);
});

test("visit entered on a later day: up to 7 days, no location, counted per person", async () => {
  const { token, user } = await login("9000000001");
  const c = await call("/contacts", { method: "POST", token, body: { name: "Later Stores", phone: "9443177001" } });
  const visit = (when, extra = {}) => { const f = new FormData(); f.append("contact_id", c.json.id); f.append("temperature", "warm");
    f.append("entered_later", "true"); if (when) f.append("captured_at", when); Object.entries(extra).forEach(([k, v]) => f.append(k, v));
    return call("/field-captures", { method: "POST", token, form: f }); };
  const day = 86400000;
  assert.equal((await visit(null)).status, 400);
  assert.equal((await visit(new Date(Date.now() + 3600000).toISOString())).status, 400);
  const old = await visit(new Date(Date.now() - 8 * day).toISOString());
  assert.equal(old.status, 400); assert.match(old.json.error, /older than 7 days/);
  const ok = await visit(new Date(Date.now() - 2 * day).toISOString(), { geo_lat: "10.5", geo_lng: "79.1" });
  assert.equal(ok.status, 201);
  assert.equal(ok.json.entered_later, true);
  assert.equal(ok.json.geo_lat, null); // location ignored for a later entry
  // an offline visit sent late is NOT an earlier-day entry and keeps its time
  const off = new FormData(); off.append("contact_id", c.json.id); off.append("temperature", "cold"); off.append("captured_at", new Date(Date.now() - 9 * day).toISOString());
  const o = await call("/field-captures", { method: "POST", token, form: off });
  assert.equal(o.status, 201); assert.equal(o.json.entered_later, false);
  const from = new Date(Date.now() - 30 * day).toISOString(), to = new Date(Date.now() + 60000).toISOString();
  const rep = await call(`/reports/owner?from=${from}&to=${to}`, { token });
  assert.ok(rep.json.kpis.entered_later >= 1);
  const me = rep.json.team.find((t) => t.user_id === user.id);
  assert.equal(me.entered_later, rep.json.kpis.entered_later);
  const det = await call(`/reports/details?kind=entered_later&from=${from}&to=${to}`, { token });
  assert.equal(det.json.rows.length, rep.json.kpis.entered_later);
  assert.ok(det.json.rows.every((r) => r.entered_later && r.created_at));
  // later entries are not counted as "no location"
  assert.ok(!det.json.rows.some((r) => r.location === "none"));
});

test("alerts: the five kinds are found once each, pushed to nobody without phones, and the list/seen/settings work", async () => {
  const { findAlerts } = require("../src/lib/alerts");
  const admin = await login("9000000001");
  const org = (await pool.query("SELECT org_id FROM users WHERE phone = '9000000001'")).rows[0].org_id;
  const sp = await call("/auth/users", { method: "POST", token: admin.token, body: { name: "Idle Ravi", phone: "9000000088", password: "pw-9000000088", role: "salesperson" } });
  const now = new Date("2026-12-09T08:30:00Z"); // Wed 14:00 India time
  const c = (await pool.query("INSERT INTO contacts (org_id, name, phone) VALUES ($1, 'Alert Stores', '9443199001') RETURNING id", [org])).rows[0].id;
  await pool.query("INSERT INTO follow_up_reminders (org_id, contact_id, assigned_to, due_at) VALUES ($1, $2, $3, $4)", [org, c, sp.json.id, new Date(now - 2 * 3600000)]);
  await pool.query("INSERT INTO follow_up_reminders (org_id, contact_id, assigned_to, due_at) VALUES ($1, $2, $3, $4)", [org, c, sp.json.id, new Date(now - 10 * 60000)]); // only 10 min late: not yet
  await pool.query("INSERT INTO pipeline_cards (org_id, contact_id, temperature, last_activity_at) VALUES ($1, $2, 'hot', $3)", [org, c, new Date(now - 4 * 86400000)]);
  await pool.query("INSERT INTO field_captures (org_id, contact_id, temperature, created_by, captured_at, created_at, geo_lat, geo_lng) VALUES ($1, $2, 'warm', $3, $4, $4, 10.787, 79.138)", [org, c, admin.user.id, new Date(now - 3 * 86400000)]);
  await pool.query("INSERT INTO field_captures (org_id, contact_id, temperature, created_by, captured_at, created_at, geo_lat, geo_lng, dm_met, dm_name, dm_role, dm_meet_at) VALUES ($1, $2, 'warm', $3, $4, $4, 10.810, 79.138, false, 'Murugan', 'Owner', $5)",
    [org, c, admin.user.id, new Date(now - 3600000), new Date("2026-12-09T10:30:00Z")]);
  const found = await findAlerts(org, now);
  const kinds = found.map((a) => a.kind);
  for (const k of ["missed", "hot_cold", "idle", "dm_today", "location_flag"]) assert.ok(kinds.includes(k), `expected a ${k} alert, got ${kinds}`);
  assert.equal(found.filter((a) => a.kind === "missed" && a.body.includes("Alert Stores")).length, 1); // the 10-min-late one is not yet missed
  assert.ok(found.find((a) => a.kind === "idle" && a.body.startsWith("Idle Ravi")));
  assert.ok(!found.some((a) => a.kind === "idle" && a.body.startsWith("A OrgA"))); // admins are not "idle"
  assert.match(found.find((a) => a.kind === "dm_today").body, /Murugan \(Owner\) at Alert Stores 16:00/);
  assert.ok(found.some((a) => a.kind === "location_flag" && /Alert Stores 2\.6 km/.test(a.body)), found.filter((a) => a.kind === "location_flag").map((a) => a.body).join(" | "));
  // before 13:00 nobody is idle; on Sunday nobody is idle; before 08:30 no decision-maker list
  assert.ok(!(await findAlerts(org, new Date("2026-12-09T06:00:00Z"))).some((a) => a.kind === "idle"));
  assert.ok(!(await findAlerts(org, new Date("2026-12-13T08:30:00Z"))).some((a) => a.kind === "idle"));
  assert.ok(!(await findAlerts(org, new Date("2026-12-09T02:00:00Z"))).some((a) => a.kind === "dm_today"));

  // the scheduler's call: needs the token; stores each alert once
  assert.equal((await call("/alerts/run", { method: "POST" })).status, 401);
  const run = async () => (await fetch(base + "/alerts/run", { method: "POST", headers: { "x-alerts-token": "cron-test-token" } })).json();
  const r1 = await run(); const r2 = await run();
  assert.ok(r1.created >= 1); assert.equal(r2.created, 0);

  // the bell list, seen, settings; salespeople can't see alerts; other org can't mark them
  const list = await call("/alerts", { token: admin.token });
  assert.ok(list.json.unseen >= 1);
  const first = list.json.alerts[0];
  assert.equal((await call(`/alerts/${first.id}/seen`, { method: "POST", token: admin.token })).status, 200);
  assert.equal((await call("/alerts", { token: admin.token })).json.unseen, list.json.unseen - 1);
  const b = await login("9000000002");
  assert.equal((await call(`/alerts/${first.id}/seen`, { method: "POST", token: b.token })).status, 404);
  const spl = await login("9000000088");
  assert.equal((await call("/alerts", { token: spl.token })).status, 403);
  assert.equal((await call("/alerts/settings", { method: "PUT", token: admin.token, body: { kinds: { idle: false } } })).status, 200);
  assert.equal((await call("/alerts/settings", { token: admin.token })).json.kinds.idle, false);
  assert.ok(!(await call("/alerts", { token: admin.token })).json.alerts.some((a) => a.kind === "idle"));
  assert.equal((await call("/alerts/settings", { method: "PUT", token: admin.token, body: { kinds: { bogus: true } } })).status, 400);
  // phones: subscribe/unsubscribe; push stays off without keys
  assert.equal((await call("/alerts/subscribe", { method: "POST", token: admin.token, body: { subscription: { endpoint: "https://push.example/abc", keys: { p256dh: "k", auth: "a" } } } })).status, 201);
  assert.equal((await call("/alerts/settings", { token: admin.token })).json.devices, 1);
  assert.equal((await call("/alerts/vapid-public", { token: admin.token })).status, 503);
  await call("/alerts/unsubscribe", { method: "POST", token: admin.token, body: { endpoint: "https://push.example/abc" } });
  assert.equal((await call("/alerts/settings", { token: admin.token })).json.devices, 0);
});

test("transcribe says plainly when transcripts are off", async () => {
  const { token } = await login("9000000001");
  const f = new FormData(); f.append("audio", new Blob([Buffer.from("x")], { type: "audio/webm" }), "a.webm");
  const r = await call("/voice/transcribe", { method: "POST", token, form: f });
  assert.equal(r.status, 503); assert.match(r.json.error, /voice note is still saved/);
});

test("follow-up times are found in notes, India time", () => {
  const now = new Date("2026-12-04T03:00:00Z"); // Fri 08:30 IST
  assert.equal(findFollowUp("Demo at the main branch on Monday, 10 am.", now), "2026-12-07T04:30:00.000Z");
  assert.equal(findFollowUp("call tomorrow at 4", now), "2026-12-05T10:30:00.000Z");
  assert.equal(findFollowUp("send price list today 5:30 pm", now), "2026-12-04T12:00:00.000Z");
  assert.equal(findFollowUp("he liked the demo", now), null);
  assert.equal(findFollowUp("call at 7 am today", new Date("2026-12-04T03:00:00Z")), null); // already past
});
