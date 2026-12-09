// Alerts for admins ("possible actions"). runAlerts() is called every 15
// minutes by Google Cloud Scheduler (POST /alerts/run). It finds what needs
// action, stores each alert once (dedupe_key), and pushes it to the admins'
// phones and browsers. Nothing is pushed 21:00-08:00 India time; alerts found
// then are pushed at 08:00. Times are India time (Asia/Kolkata).
const webpush = require("web-push");
const { query } = require("../db/queries");

const TZ = "Asia/Kolkata";
const KINDS = ["missed", "hot_cold", "idle", "dm_today", "location_flag"];
const FAR_KM = 1;

function istParts(d) {
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-GB", { timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", weekday: "short", hour12: false })
    .formatToParts(d).map((x) => [x.type, x.value]));
  return { date: `${p.year}-${p.month}-${p.day}`, hour: Number(p.hour) % 24, minute: Number(p.minute), weekday: p.weekday };
}
const hm = (d) => new Intl.DateTimeFormat("en-GB", { timeZone: TZ, hour: "2-digit", minute: "2-digit", hour12: false }).format(d);
function km(aLat, aLng, bLat, bLng) {
  const r = (x) => (x * Math.PI) / 180;
  const h = Math.sin(r(bLat - aLat) / 2) ** 2 + Math.cos(r(aLat)) * Math.cos(r(bLat)) * Math.sin(r(bLng - aLng) / 2) ** 2;
  return 6371 * 2 * Math.asin(Math.sqrt(h));
}

let vapidReady = null;
function pushReady() {
  if (vapidReady !== null) return vapidReady;
  const { VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY } = process.env;
  vapidReady = !!(VAPID_PUBLIC_KEY && VAPID_PRIVATE_KEY);
  if (vapidReady) webpush.setVapidDetails("mailto:founder@soulvai.ai", VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY);
  return vapidReady;
}

// What needs action now, per org. Each entry: { kind, dedupe_key, title, body, target }.
async function findAlerts(orgId, now) {
  const t = istParts(now);
  const out = [];

  // 1. Follow-up missed: 30 min past its time, not done (only the last 2 days).
  const missed = await query(
    `SELECT r.id, r.due_at, r.note, u.name AS user_name, u.id AS user_id, c.name AS contact_name
       FROM follow_up_reminders r JOIN users u ON u.id = r.assigned_to LEFT JOIN contacts c ON c.id = r.contact_id
      WHERE r.org_id = $1 AND r.completed_at IS NULL AND r.due_at < $2::timestamptz - interval '30 minutes'
        AND r.due_at > $2::timestamptz - interval '2 days' AND (r.snoozed_until IS NULL OR r.snoozed_until < $2::timestamptz)`,
    [orgId, now.toISOString()]
  );
  for (const r of missed.rows) {
    out.push({ kind: "missed", dedupe_key: `missed:${r.id}`, title: "Follow-up missed",
      body: `${r.user_name} was to follow up with ${r.contact_name || "a shop"} at ${hm(new Date(r.due_at))}. Not done.`,
      target: { kind: "missed", user_id: r.user_id } });
  }

  // 2. Hot lead going cold: Hot, open, no activity for 3 days.
  const hot = await query(
    `SELECT p.id, p.last_activity_at, c.name AS contact_name, u.name AS user_name
       FROM pipeline_cards p JOIN contacts c ON c.id = p.contact_id LEFT JOIN users u ON u.id = p.assigned_to
      WHERE p.org_id = $1 AND p.temperature = 'hot' AND p.stage NOT IN ('closed_won', 'closed_lost')
        AND p.last_activity_at < $2::timestamptz - interval '3 days'`,
    [orgId, now.toISOString()]
  );
  for (const p of hot.rows) {
    const days = Math.floor((now - new Date(p.last_activity_at)) / 86400000);
    out.push({ kind: "hot_cold", dedupe_key: `hot:${p.id}:${new Date(p.last_activity_at).toISOString().slice(0, 10)}`, title: "Hot lead going cold",
      body: `${p.contact_name} — Hot, no activity for ${days} days${p.user_name ? ` (${p.user_name})` : ""}.`,
      target: { kind: "stale" } });
  }

  // 3. Salesperson idle: no visit logged by 13:00, Monday to Saturday.
  if (t.weekday !== "Sun" && t.hour >= 13) {
    const idle = await query(
      `SELECT u.id, u.name FROM users u
        WHERE u.org_id = $1 AND u.active AND u.role = 'salesperson'
          AND NOT EXISTS (SELECT 1 FROM field_captures f WHERE f.created_by = u.id
                            AND (f.created_at AT TIME ZONE '${TZ}')::date = $2::date)`,
      [orgId, t.date]
    );
    for (const u of idle.rows) {
      out.push({ kind: "idle", dedupe_key: `idle:${u.id}:${t.date}`, title: "No visits yet today",
        body: `${u.name} has not logged a visit by 1 pm.`, target: { kind: "visits", user_id: u.id } });
    }
  }

  // 4. Decision makers to meet today: one list from 08:30.
  if (t.hour > 8 || (t.hour === 8 && t.minute >= 30)) {
    const dm = await query(
      `SELECT f.dm_name, f.dm_role, f.dm_meet_at, c.name AS contact_name FROM field_captures f JOIN contacts c ON c.id = f.contact_id
        WHERE f.org_id = $1 AND f.dm_met = false AND (f.dm_meet_at AT TIME ZONE '${TZ}')::date = $2::date ORDER BY f.dm_meet_at`,
      [orgId, t.date]
    );
    if (dm.rows.length) {
      const list = dm.rows.slice(0, 3).map((d) => `${d.dm_name || d.dm_role || "Decision maker"}${d.dm_name && d.dm_role ? ` (${d.dm_role})` : ""} at ${d.contact_name} ${hm(new Date(d.dm_meet_at))}`).join(", ");
      out.push({ kind: "dm_today", dedupe_key: `dm:${t.date}`, title: dm.rows.length === 1 ? "Decision maker to meet today" : `${dm.rows.length} decision makers to meet today`,
        body: list + (dm.rows.length > 3 ? ` and ${dm.rows.length - 3} more` : ""), target: { kind: "dm_not_met" } });
    }
  }

  // 5. Location flag: a visit in the last day over 1 km from the shop's earlier visits.
  const flags = await query(
    `SELECT f.id, f.geo_lat, f.geo_lng, c.name AS contact_name, u.name AS user_name, prev.geo_lat AS plat, prev.geo_lng AS plng
       FROM field_captures f JOIN contacts c ON c.id = f.contact_id JOIN users u ON u.id = f.created_by
       JOIN LATERAL (SELECT p.geo_lat, p.geo_lng FROM field_captures p WHERE p.contact_id = f.contact_id AND p.captured_at < f.captured_at
                      AND p.geo_lat IS NOT NULL ORDER BY p.captured_at DESC LIMIT 1) prev ON true
      WHERE f.org_id = $1 AND f.geo_lat IS NOT NULL AND f.created_at > $2::timestamptz - interval '1 day'`,
    [orgId, now.toISOString()]
  );
  for (const f of flags.rows) {
    const d = km(f.geo_lat, f.geo_lng, f.plat, f.plng);
    if (d <= FAR_KM) continue;
    out.push({ kind: "location_flag", dedupe_key: `flag:${f.id}`, title: "Location flag",
      body: `${f.user_name} saved ${f.contact_name} ${Math.round(d * 10) / 10} km from its earlier visits.`, target: { kind: "flags" } });
  }
  return out;
}

async function pushTo(orgId, alert) {
  if (!pushReady()) return 0;
  const subs = await query(
    `SELECT s.* FROM push_subscriptions s JOIN users u ON u.id = s.user_id
      WHERE u.org_id = $1 AND u.active AND u.role = 'admin'
        AND NOT EXISTS (SELECT 1 FROM alert_settings a WHERE a.user_id = u.id AND a.kind = $2 AND a.enabled = false)`,
    [orgId, alert.kind]
  );
  let sent = 0;
  const payload = JSON.stringify({ id: alert.id, title: alert.title, body: alert.body, tag: alert.dedupe_key, url: `owner?alert=${alert.id}` });
  for (const s of subs.rows) {
    try {
      await webpush.sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, payload, { TTL: 6 * 3600, urgency: "high" });
      await query("UPDATE push_subscriptions SET last_ok_at = now() WHERE id = $1", [s.id]);
      sent++;
    } catch (err) {
      // The browser/phone dropped this subscription (app removed, permission off).
      if (err.statusCode === 404 || err.statusCode === 410) await query("DELETE FROM push_subscriptions WHERE id = $1", [s.id]);
      else console.error("push failed:", err.statusCode, err.body || err.message);
    }
  }
  return sent;
}

async function runAlerts(now = new Date()) {
  const t = istParts(now);
  const quiet = t.hour >= 21 || t.hour < 8;
  const orgs = await query("SELECT id FROM organizations");
  const summary = { created: 0, pushed: 0, quiet };
  for (const { id: orgId } of orgs.rows) {
    for (const a of await findAlerts(orgId, now)) {
      const ins = await query(
        `INSERT INTO alerts (org_id, kind, dedupe_key, title, body, target) VALUES ($1, $2, $3, $4, $5, $6)
         ON CONFLICT (org_id, dedupe_key) DO NOTHING RETURNING id`,
        [orgId, a.kind, a.dedupe_key, a.title, a.body, JSON.stringify(a.target)]
      );
      if (ins.rows.length) summary.created++;
    }
    if (quiet) continue;
    // Push what has not been pushed yet (including what was found overnight).
    const pending = await query("SELECT * FROM alerts WHERE org_id = $1 AND pushed_at IS NULL AND created_at > now() - interval '1 day' ORDER BY created_at", [orgId]);
    for (const a of pending.rows) {
      summary.pushed += await pushTo(orgId, a);
      await query("UPDATE alerts SET pushed_at = now() WHERE id = $1", [a.id]);
    }
  }
  return summary;
}

module.exports = { runAlerts, findAlerts, KINDS, pushReady, istParts };
