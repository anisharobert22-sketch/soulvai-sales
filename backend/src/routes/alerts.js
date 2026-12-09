const express = require("express");
const crypto = require("crypto");
const { query } = require("../db/queries");
const { requireAuth, requireRole } = require("../lib/auth");
const { runAlerts, KINDS, pushReady } = require("../lib/alerts");

const router = express.Router();

// Cloud Scheduler calls this every 15 minutes with the shared secret.
router.post("/run", async (req, res) => {
  const want = process.env.ALERTS_CRON_TOKEN;
  const got = req.get("x-alerts-token") || "";
  if (!want || got.length !== want.length || !crypto.timingSafeEqual(Buffer.from(got), Buffer.from(want))) {
    return res.status(401).json({ error: "Not allowed" });
  }
  try { res.json(await runAlerts()); }
  catch (err) { console.error("alerts run failed:", err); res.status(500).json({ error: "alerts run failed" }); }
});

router.use(requireAuth, requireRole("admin"));

router.get("/vapid-public", (req, res) => {
  if (!pushReady()) return res.status(503).json({ error: "Phone alerts are not switched on for this server yet." });
  res.json({ key: process.env.VAPID_PUBLIC_KEY });
});

// The "Needs action" list: last 7 days, unseen first.
router.get("/", async (req, res) => {
  const { rows } = await query(
    `SELECT a.id, a.kind, a.title, a.body, a.target, a.created_at, (s.alert_id IS NOT NULL) AS seen
       FROM alerts a LEFT JOIN alert_seen s ON s.alert_id = a.id AND s.user_id = $2
      WHERE a.org_id = $1 AND a.created_at > now() - interval '7 days'
        AND NOT EXISTS (SELECT 1 FROM alert_settings x WHERE x.user_id = $2 AND x.kind = a.kind AND x.enabled = false)
      ORDER BY (s.alert_id IS NOT NULL), a.created_at DESC LIMIT 100`,
    [req.user.org_id, req.user.sub]
  );
  res.json({ alerts: rows, unseen: rows.filter((r) => !r.seen).length });
});

router.post("/:id/seen", async (req, res) => {
  const ok = await query("SELECT 1 FROM alerts WHERE id = $1 AND org_id = $2", [req.params.id, req.user.org_id]).catch(() => ({ rows: [] }));
  if (!ok.rows.length) return res.status(404).json({ error: "Not found" });
  await query("INSERT INTO alert_seen (alert_id, user_id) VALUES ($1, $2) ON CONFLICT DO NOTHING", [req.params.id, req.user.sub]);
  res.json({ ok: true });
});

router.get("/settings", async (req, res) => {
  const { rows } = await query("SELECT kind, enabled FROM alert_settings WHERE user_id = $1", [req.user.sub]);
  const off = new Set(rows.filter((r) => !r.enabled).map((r) => r.kind));
  const subs = await query("SELECT count(*)::int n FROM push_subscriptions WHERE user_id = $1", [req.user.sub]);
  res.json({ kinds: Object.fromEntries(KINDS.map((k) => [k, !off.has(k)])), devices: subs.rows[0].n, push_ready: pushReady() });
});

router.put("/settings", async (req, res) => {
  const kinds = req.body?.kinds || {};
  for (const [k, v] of Object.entries(kinds)) {
    if (!KINDS.includes(k) || typeof v !== "boolean") return res.status(400).json({ error: `kinds must be ${KINDS.join(", ")} → true/false` });
  }
  for (const [k, v] of Object.entries(kinds)) {
    await query(`INSERT INTO alert_settings (user_id, kind, enabled) VALUES ($1, $2, $3) ON CONFLICT (user_id, kind) DO UPDATE SET enabled = $3`, [req.user.sub, k, v]);
  }
  res.json({ ok: true });
});

router.post("/subscribe", async (req, res) => {
  const s = req.body?.subscription;
  if (!s?.endpoint || !/^https:\/\//.test(s.endpoint) || !s.keys?.p256dh || !s.keys?.auth) return res.status(400).json({ error: "subscription is required" });
  await query(
    `INSERT INTO push_subscriptions (user_id, endpoint, p256dh, auth, device) VALUES ($1, $2, $3, $4, $5)
     ON CONFLICT (endpoint) DO UPDATE SET user_id = $1, p256dh = $3, auth = $4, device = $5`,
    [req.user.sub, s.endpoint, s.keys.p256dh, s.keys.auth, String(req.get("user-agent") || "").slice(0, 200)]
  );
  res.status(201).json({ ok: true });
});

router.post("/unsubscribe", async (req, res) => {
  if (req.body?.endpoint) await query("DELETE FROM push_subscriptions WHERE endpoint = $1 AND user_id = $2", [req.body.endpoint, req.user.sub]);
  res.json({ ok: true });
});

module.exports = router;
