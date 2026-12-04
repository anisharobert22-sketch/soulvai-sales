const express = require("express");
const { query } = require("../db/queries");
const { requireAuth, requireRole } = require("../lib/auth");

const router = express.Router();
// The owner dashboard: an organization's admins only, and only their own
// organization's data (every query below filters by the caller's org_id).
router.use(requireAuth, requireRole("admin"));

const FAR_KM = 1; // a visit this far from the shop's earlier visits is flagged
const STALE_DAYS = 14;

function km(aLat, aLng, bLat, bLng) {
  const rad = (d) => (d * Math.PI) / 180;
  const dLat = rad(bLat - aLat), dLng = rad(bLng - aLng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(aLat)) * Math.cos(rad(bLat)) * Math.sin(dLng / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.sqrt(h));
}

// GET /reports/owner?from=ISO&to=ISO  (default: the last 24 hours)
// One call returns everything the dashboard shows, so the page (or an
// agent) needs a single request.
router.get("/owner", async (req, res) => {
  const org = req.user.org_id;
  const to = req.query.to && !Number.isNaN(Date.parse(req.query.to)) ? new Date(req.query.to) : new Date();
  const from = req.query.from && !Number.isNaN(Date.parse(req.query.from)) ? new Date(req.query.from) : new Date(to.getTime() - 864e5);

  const [visitsQ, usersQ, fuQ, wonQ, stagesQ, lostQ, speedQ, staleQ] = await Promise.all([
    query(
      `SELECT f.id, f.captured_at, f.temperature, f.products, f.note, f.transcript, f.transcript_en, f.voice_note_url,
              f.geo_lat, f.geo_lng, c.id AS contact_id, c.name AS contact_name, c.phone AS contact_phone,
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
       WHERE f.org_id = $1 AND f.captured_at >= $2 AND f.captured_at < $3
       ORDER BY f.captured_at DESC LIMIT 2000`,
      [org, from, to]
    ),
    query("SELECT id, name, role FROM users WHERE org_id = $1 AND active ORDER BY name", [org]),
    query(
      `SELECT assigned_to,
              count(*) FILTER (WHERE completed_at >= $2 AND completed_at < $3)::int AS done,
              count(*) FILTER (WHERE completed_at IS NULL AND due_at >= $2 AND due_at < LEAST($3, now()))::int AS missed
       FROM follow_up_reminders WHERE org_id = $1 GROUP BY assigned_to`,
      [org, from, to]
    ),
    query(
      `SELECT assigned_to, count(*)::int AS won FROM pipeline_cards
       WHERE org_id = $1 AND stage = 'closed_won' AND updated_at >= $2 AND updated_at < $3 GROUP BY assigned_to`,
      [org, from, to]
    ),
    query("SELECT stage, count(*)::int AS count, COALESCE(sum(value), 0)::float AS value FROM pipeline_cards WHERE org_id = $1 GROUP BY stage", [org]),
    query(
      `SELECT COALESCE(NULLIF(trim(objection_reason), ''), 'No reason given') AS reason, count(*)::int AS n
       FROM pipeline_cards WHERE org_id = $1 AND stage = 'closed_lost' GROUP BY 1 ORDER BY n DESC LIMIT 10`,
      [org]
    ),
    query(
      `SELECT avg(EXTRACT(EPOCH FROM (updated_at - created_at)) / 86400)::float AS days FROM pipeline_cards WHERE org_id = $1 AND stage = 'closed_won'`,
      [org]
    ),
    query(
      `SELECT c.name AS contact_name, c.phone AS contact_phone, u.name AS user_name, p.stage,
              floor(EXTRACT(EPOCH FROM (now() - p.last_activity_at)) / 86400)::int AS days
       FROM pipeline_cards p JOIN contacts c ON c.id = p.contact_id LEFT JOIN users u ON u.id = p.assigned_to
       WHERE p.org_id = $1 AND p.stage NOT IN ('closed_won', 'closed_lost') AND p.last_activity_at < now() - make_interval(days => $2)
       ORDER BY p.last_activity_at ASC LIMIT 50`,
      [org, STALE_DAYS]
    ),
  ]);

  const visits = visitsQ.rows.map((v) => {
    let location = "none"; // none | ok | first | far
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

  const fu = Object.fromEntries(fuQ.rows.map((r) => [r.assigned_to, r]));
  const won = Object.fromEntries(wonQ.rows.map((r) => [r.assigned_to, r.won]));
  const team = usersQ.rows.map((u) => {
    const mine = visits.filter((v) => v.user_id === u.id);
    return {
      user_id: u.id, name: u.name, role: u.role,
      visits: mine.length,
      new_shops: mine.filter((v) => v.first_visit).length,
      hot: mine.filter((v) => v.temperature === "hot").length,
      followups_done: fu[u.id]?.done || 0,
      followups_missed: fu[u.id]?.missed || 0,
      won: won[u.id] || 0,
      first_visit_at: mine.length ? mine[mine.length - 1].captured_at : null,
      last_visit_at: mine.length ? mine[0].captured_at : null,
    };
  });

  const stageCount = Object.fromEntries(stagesQ.rows.map((r) => [r.stage, r]));
  const totalCards = stagesQ.rows.reduce((n, r) => n + r.count, 0);
  const wonCards = stageCount.closed_won?.count || 0;

  res.json({
    from: from.toISOString(), to: to.toISOString(), generated_at: new Date().toISOString(),
    kpis: {
      visits: visits.length,
      new_shops: visits.filter((v) => v.first_visit).length,
      hot: visits.filter((v) => v.temperature === "hot").length,
      followups_missed: team.reduce((n, t) => n + t.followups_missed, 0),
      location_flags: visits.filter((v) => v.location === "far").length,
      no_location: visits.filter((v) => v.location === "none").length,
    },
    visits, team,
    pipeline: {
      stages: ["new_lead", "contacted", "demo_scheduled", "proposal_sent", "negotiation", "closed_won", "closed_lost"]
        .map((s) => ({ stage: s, count: stageCount[s]?.count || 0, value: stageCount[s]?.value || 0 })),
      lost_reasons: lostQ.rows,
      won_rate: totalCards ? Math.round((wonCards / totalCards) * 100) : null,
      avg_days_to_won: speedQ.rows[0].days == null ? null : Math.round(speedQ.rows[0].days),
    },
    stale_leads: staleQ.rows,
    rules: { far_km: FAR_KM, stale_days: STALE_DAYS },
  });
});

module.exports = router;
