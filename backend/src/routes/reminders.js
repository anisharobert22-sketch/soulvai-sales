const express = require("express");
const { query } = require("../db/queries");
const { requireAuth } = require("../lib/auth");
const { emitToUser } = require("../realtime/io");

const router = express.Router();
router.use(requireAuth);

// "My" reminders: not yet completed, and either never snoozed or the
// snooze has already lapsed - a snoozed reminder simply doesn't show up
// again until its snoozed_until passes.
router.get("/mine", async (req, res) => {
  // include_snoozed=1: the Android app plans its rings for snoozed
  // follow-ups too (at their snoozed_until), so it asks for all of them.
  const withSnoozed = req.query.include_snoozed === "1";
  const { rows } = await query(
    `SELECT r.*, c.name AS contact_name, c.phone AS contact_phone
     FROM follow_up_reminders r LEFT JOIN contacts c ON c.id = r.contact_id
     WHERE r.assigned_to = $1 AND r.completed_at IS NULL
       AND ($2 OR r.snoozed_until IS NULL OR r.snoozed_until <= now())
     ORDER BY r.due_at ASC`,
    [req.user.sub, withSnoozed]
  );
  res.json(rows);
});

router.post("/", async (req, res) => {
  const { pipeline_card_id, contact_id, assigned_to, due_at, note, client_id } = req.body || {};
  if (!due_at) return res.status(400).json({ error: "due_at is required" });
  if (client_id) {
    const existing = await query("SELECT * FROM follow_up_reminders WHERE org_id = $1 AND client_id = $2", [req.user.org_id, client_id]);
    if (existing.rows.length) return res.status(200).json(existing.rows[0]);
  }
  // A follow-up can only go to someone in the caller's own organization.
  const assignee = assigned_to || req.user.sub;
  const inOrg = await query("SELECT 1 FROM users WHERE id = $1 AND org_id = $2", [assignee, req.user.org_id]);
  if (!inOrg.rows.length) return res.status(404).json({ error: "That person is not in your organization" });
  const { rows } = await query(
    `INSERT INTO follow_up_reminders (org_id, pipeline_card_id, contact_id, assigned_to, due_at, note, client_id)
     VALUES ($1, $2, $3, $4, $5, $6, $7)
     ON CONFLICT (org_id, client_id) WHERE client_id IS NOT NULL DO UPDATE SET note = follow_up_reminders.note
     RETURNING *`,
    [req.user.org_id, pipeline_card_id || null, contact_id || null, assignee, due_at, note || null, client_id || null]
  );
  const reminder = rows[0];
  emitToUser(reminder.assigned_to, "reminder:new", reminder);
  res.status(201).json(reminder);
});

router.patch("/:id/snooze", async (req, res) => {
  const { snoozed_until } = req.body || {};
  if (!snoozed_until) return res.status(400).json({ error: "snoozed_until is required" });
  const { rows } = await query(
    "UPDATE follow_up_reminders SET snoozed_until = $1 WHERE id = $2 AND org_id = $3 RETURNING *",
    [snoozed_until, req.params.id, req.user.org_id]
  );
  if (!rows.length) return res.status(404).json({ error: "Reminder not found" });
  res.json(rows[0]);
});

router.patch("/:id/complete", async (req, res) => {
  const { rows } = await query(
    "UPDATE follow_up_reminders SET completed_at = now() WHERE id = $1 AND org_id = $2 RETURNING *",
    [req.params.id, req.user.org_id]
  );
  if (!rows.length) return res.status(404).json({ error: "Reminder not found" });
  res.json(rows[0]);
});

// Undo of a follow-up the app added by itself from a voice note. Only the
// person it is assigned to (or an admin of the same organization).
router.delete("/:id", async (req, res) => {
  const { rows } = await query(
    `DELETE FROM follow_up_reminders WHERE id = $1 AND org_id = $2 AND (assigned_to = $3 OR $4)
     RETURNING id`,
    [req.params.id, req.user.org_id, req.user.sub, req.user.role === "admin"]
  );
  if (!rows.length) return res.status(404).json({ error: "Reminder not found" });
  res.status(204).end();
});

module.exports = router;
