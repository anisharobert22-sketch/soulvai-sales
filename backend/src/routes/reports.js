const express = require("express");
const { query } = require("../db/queries");
const { requireAuth } = require("../lib/auth");

const router = express.Router();
// Owner view and "My numbers". Admins see their whole organization (and can
// narrow to one person with ?user_id=); everyone else sees only their own
// visits, follow-ups and leads, whatever they ask for. Every query below
// also filters by the caller's org_id.
router.use(requireAuth);

const FAR_KM = 1; // a visit this far from the shop's earlier visits is flagged
const STALE_DAYS = 14;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function km(aLat, aLng, bLat, bLng) {
  const rad = (d) => (d * Math.PI) / 180;
  const dLat = rad(bLat - aLat), dLng = rad(bLng - aLng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(aLat)) * Math.cos(rad(bLat)) * Math.sin(dLng / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.sqrt(h));
}

function scope(req) {
  const isAdmin = req.user.role === "admin";
  const asked = UUID.test(req.query.user_id || "") ? req.query.user_id : null;
  const to = req.query.to && !Number.isNaN(Date.parse(req.query.to)) ? new Date(req.query.to) : new Date();
  const from = req.query.from && !Number.isNaN(Date.parse(req.query.from)) ? new Date(req.query.from) : new Date(to.getTime() - 864e5);
  return { org: req.user.org_id, isAdmin, user: isAdmin ? asked : req.user.sub, from, to };
}

async function visitsIn(s, extraWhere = "", extraArgs = []) {
  const { rows } = await query(
    `SELECT f.id, f.captured_at, f.temperature, f.products, f.note, f.transcript, f.transcript_en, f.voice_note_url,
            f.geo_lat, f.geo_lng, f.dm_met, f.dm_name, f.dm_role, f.dm_phone, f.dm_meet_at, f.photos, f.entered_later, f.created_at,
            c.id AS contact_id, c.name AS contact_name, c.phone AS contact_phone, c.email AS contact_email, c.contact_person,
            u.id AS user_id, u.name AS user_name,
            NOT EXISTS (SELECT 1 FROM field_captures p WHERE p.contact_id = f.contact_id AND p.captured_at < f.captured_at) AS first_visit,
            prev.lat AS prev_lat, prev.lng AS prev_lng
     FROM field_captures f
     JOIN contacts c ON c.id = f.contact_id
     JOIN users u ON u.id = f.created_by
     LEFT JOIN LATERAL (
       SELECT avg(p.geo_lat) AS lat, avg(p.geo_lng) AS lng FROM field_captures p
       WHERE p.contact_id = f.contact_id AND p.captured_at < f.captured_at AND p.geo_lat IS NOT NULL
     ) prev ON true
     WHERE f.org_id = $1 AND f.captured_at >= $2 AND f.captured_at < $3 AND ($4::uuid IS NULL OR f.created_by = $4) ${extraWhere}
     ORDER BY f.captured_at DESC LIMIT 2000`,
    [s.org, s.from, s.to, s.user, ...extraArgs]
  );
  return rows.map((v) => {
    let location = v.entered_later ? "later" : "none"; // none | later | ok | first | far
    let far_km = null;
    if (v.geo_lat != null) {
      if (v.prev_lat == null) location = "first";
      else {
        far_km = Math.round(km(v.geo_lat, v.geo_lng, v.prev_lat, v.prev_lng) * 10) / 10;
        location = far_km > FAR_KM ? "far" : "ok";
      }
    }
    const { prev_lat, prev_lng, ...rest } = v;
    return { ...rest, location, far_km };
  });
}

// Follow-ups: "missed" = past due, not done; "due" = not done, due before
// the end of the period (incl. overdue); "done" = completed in the period.
const FU_WHERE = {
  missed: "r.completed_at IS NULL AND r.due_at >= $2 AND r.due_at < LEAST($3, now())",
  due: "r.completed_at IS NULL AND r.due_at < $3 AND $2::timestamptz IS NOT NULL",
  done: "r.completed_at >= $2 AND r.completed_at < $3",
};
async function followUps(s, kind) {
  const { rows } = await query(
    `SELECT r.id, r.due_at, r.completed_at, r.snoozed_until, r.note, c.id AS contact_id, c.name AS contact_name, c.phone AS contact_phone,
            u.id AS user_id, u.name AS user_name
     FROM follow_up_reminders r LEFT JOIN contacts c ON c.id = r.contact_id LEFT JOIN users u ON u.id = r.assigned_to
     WHERE r.org_id = $1 AND ${FU_WHERE[kind]} AND ($4::uuid IS NULL OR r.assigned_to = $4)
     ORDER BY r.due_at ${kind === "due" ? "ASC" : "DESC"} LIMIT 1000`,
    [s.org, s.from, s.to, s.user]
  );
  return rows;
}

async function cards(s, where, args = []) {
  const { rows } = await query(
    `SELECT p.id, p.stage, p.temperature, p.value::float AS value, p.products, p.objection_reason, p.updated_at, p.last_activity_at,
            floor(EXTRACT(EPOCH FROM (now() - p.last_activity_at)) / 86400)::int AS idle_days,
            c.id AS contact_id, c.name AS contact_name, c.phone AS contact_phone, u.id AS user_id, u.name AS user_name
     FROM pipeline_cards p JOIN contacts c ON c.id = p.contact_id LEFT JOIN users u ON u.id = p.assigned_to
     WHERE p.org_id = $1 AND ($2::uuid IS NULL OR p.assigned_to = $2) AND ${where}
     ORDER BY p.updated_at DESC LIMIT 1000`,
    [s.org, s.user, ...args]
  );
  return rows;
}

// GET /reports/owner?from&to[&user_id]  — the numbers, in one call.
router.get("/owner", async (req, res) => {
  const s = scope(req);
  const [visits, usersQ, missedQ, dueQ, doneQ, wonQ, stagesQ, lostQ, speedQ, stale] = await Promise.all([
    visitsIn(s),
    query("SELECT id, name, role FROM users WHERE org_id = $1 AND active AND ($2::uuid IS NULL OR id = $2) ORDER BY name", [s.org, s.user]),
    followUps(s, "missed"), followUps(s, "due"), followUps(s, "done"),
    cards(s, "p.stage = 'closed_won' AND p.updated_at >= $3 AND p.updated_at < $4", [s.from, s.to]),
    query(`SELECT stage, count(*)::int AS count, COALESCE(sum(value), 0)::float AS value FROM pipeline_cards
           WHERE org_id = $1 AND ($2::uuid IS NULL OR assigned_to = $2) GROUP BY stage`, [s.org, s.user]),
    query(`SELECT COALESCE(NULLIF(trim(objection_reason), ''), 'No reason given') AS reason, count(*)::int AS n
           FROM pipeline_cards WHERE org_id = $1 AND ($2::uuid IS NULL OR assigned_to = $2) AND stage = 'closed_lost' GROUP BY 1 ORDER BY n DESC LIMIT 10`, [s.org, s.user]),
    query(`SELECT avg(EXTRACT(EPOCH FROM (updated_at - created_at)) / 86400)::float AS days FROM pipeline_cards
           WHERE org_id = $1 AND ($2::uuid IS NULL OR assigned_to = $2) AND stage = 'closed_won'`, [s.org, s.user]),
    cards(s, `p.stage NOT IN ('closed_won', 'closed_lost') AND p.last_activity_at < now() - make_interval(days => $3)`, [STALE_DAYS]),
  ]);

  const by = (rows) => rows.reduce((m, r) => ((m[r.user_id] = (m[r.user_id] || 0) + 1), m), {});
  const missedBy = by(missedQ), doneBy = by(doneQ), wonBy = by(wonQ);
  const team = usersQ.rows.map((u) => {
    const mine = visits.filter((v) => v.user_id === u.id);
    return {
      user_id: u.id, name: u.name, role: u.role,
      visits: mine.length,
      new_shops: mine.filter((v) => v.first_visit).length,
      hot: mine.filter((v) => v.temperature === "hot").length,
      followups_done: doneBy[u.id] || 0,
      followups_missed: missedBy[u.id] || 0,
      won: wonBy[u.id] || 0,
      location_flags: mine.filter((v) => v.location === "far").length,
      dm_not_met: mine.filter((v) => v.dm_met === false).length,
      entered_later: mine.filter((v) => v.entered_later).length,
      first_visit_at: mine.length ? mine[mine.length - 1].captured_at : null,
      last_visit_at: mine.length ? mine[0].captured_at : null,
    };
  });

  const stageCount = Object.fromEntries(stagesQ.rows.map((r) => [r.stage, r]));
  const totalCards = stagesQ.rows.reduce((n, r) => n + r.count, 0);
  const wonCards = stageCount.closed_won?.count || 0;

  res.json({
    scope: s.isAdmin && !s.user ? "organization" : "person",
    from: s.from.toISOString(), to: s.to.toISOString(), generated_at: new Date().toISOString(),
    kpis: {
      visits: visits.length,
      new_shops: visits.filter((v) => v.first_visit).length,
      hot: visits.filter((v) => v.temperature === "hot").length,
      followups_missed: missedQ.length,
      followups_due: dueQ.length,
      won: wonQ.length,
      location_flags: visits.filter((v) => v.location === "far").length,
      dm_not_met: visits.filter((v) => v.dm_met === false).length,
      entered_later: visits.filter((v) => v.entered_later).length,
      no_location: visits.filter((v) => v.location === "none").length,
    },
    visits, team,
    pipeline: {
      stages: ["new_lead", "contacted", "demo_scheduled", "proposal_sent", "negotiation", "closed_won", "closed_lost"]
        .map((st) => ({ stage: st, count: stageCount[st]?.count || 0, value: stageCount[st]?.value || 0 })),
      lost_reasons: lostQ.rows,
      won_rate: totalCards ? Math.round((wonCards / totalCards) * 100) : null,
      avg_days_to_won: speedQ.rows[0].days == null ? null : Math.round(speedQ.rows[0].days),
    },
    stale_leads: stale,
    rules: { far_km: FAR_KM, stale_days: STALE_DAYS },
  });
});

// GET /reports/details?kind=...&from&to[&user_id][&stage][&reason]
// The rows behind any number on the owner view / My numbers.
const VISIT_KINDS = {
  visits: () => true,
  new_shops: (v) => v.first_visit,
  hot: (v) => v.temperature === "hot",
  flags: (v) => v.location === "far",
  no_location: (v) => v.location === "none",
  dm_not_met: (v) => v.dm_met === false,
  entered_later: (v) => v.entered_later,
};
const STAGES = ["new_lead", "contacted", "demo_scheduled", "proposal_sent", "negotiation", "closed_won", "closed_lost"];
router.get("/details", async (req, res) => {
  const s = scope(req);
  const kind = req.query.kind;
  if (VISIT_KINDS[kind]) return res.json({ kind, type: "visits", rows: (await visitsIn(s)).filter(VISIT_KINDS[kind]) });
  if (FU_WHERE[kind]) return res.json({ kind, type: "followups", rows: await followUps(s, kind) });
  if (kind === "won") return res.json({ kind, type: "leads", rows: await cards(s, "p.stage = 'closed_won' AND p.updated_at >= $3 AND p.updated_at < $4", [s.from, s.to]) });
  if (kind === "stale") return res.json({ kind, type: "leads", rows: await cards(s, `p.stage NOT IN ('closed_won', 'closed_lost') AND p.last_activity_at < now() - make_interval(days => $3)`, [STALE_DAYS]) });
  if (kind === "stage") {
    if (!STAGES.includes(req.query.stage)) return res.status(400).json({ error: "stage must be one of " + STAGES.join(", ") });
    return res.json({ kind, type: "leads", rows: await cards(s, "p.stage = $3", [req.query.stage]) });
  }
  if (kind === "lost") {
    const reason = String(req.query.reason || "");
    const rows = reason === "No reason given"
      ? await cards(s, "p.stage = 'closed_lost' AND NULLIF(trim(p.objection_reason), '') IS NULL")
      : await cards(s, "p.stage = 'closed_lost' AND trim(p.objection_reason) = $3", [reason]);
    return res.json({ kind, type: "leads", rows });
  }
  res.status(400).json({ error: "kind must be one of visits, new_shops, hot, flags, no_location, dm_not_met, entered_later, missed, due, done, won, stale, stage, lost" });
});

// GET /reports/shop/:contactId — one shop's whole history: every visit by
// anyone in the organization (newest first) and its leads. Shown to
// salespeople too, so they know what happened before they walk in.
router.get("/shop/:contactId", async (req, res) => {
  if (!UUID.test(req.params.contactId)) return res.status(404).json({ error: "Shop not found" });
  const c = await query("SELECT id, name, phone, notes, email, contact_person FROM contacts WHERE id = $1 AND org_id = $2", [req.params.contactId, req.user.org_id]);
  if (!c.rows.length) return res.status(404).json({ error: "Shop not found" });
  const [visits, leads] = await Promise.all([
    query(
      `SELECT f.id, f.captured_at, f.temperature, f.products, f.note, f.transcript, f.transcript_en, f.voice_note_url, f.geo_lat, f.geo_lng,
              f.dm_met, f.dm_name, f.dm_role, f.dm_meet_at, f.photos, f.entered_later, f.created_at, u.id AS user_id, u.name AS user_name
       FROM field_captures f JOIN users u ON u.id = f.created_by
       WHERE f.org_id = $1 AND f.contact_id = $2 ORDER BY f.captured_at DESC LIMIT 200`,
      [req.user.org_id, req.params.contactId]
    ),
    query(
      `SELECT p.id, p.stage, p.temperature, p.value::float AS value, p.objection_reason, p.updated_at, u.name AS user_name
       FROM pipeline_cards p LEFT JOIN users u ON u.id = p.assigned_to WHERE p.org_id = $1 AND p.contact_id = $2 ORDER BY p.updated_at DESC`,
      [req.user.org_id, req.params.contactId]
    ),
  ]);
  res.json({ contact: c.rows[0], visits: visits.rows, leads: leads.rows });
});

module.exports = router;
