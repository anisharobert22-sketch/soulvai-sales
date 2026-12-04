const express = require("express");
const { query } = require("../db/queries");
const { requireAuth } = require("../lib/auth");
const { normalizeMobile, isMobile, isEmail, MOBILE_ERROR } = require("../lib/phone");

const router = express.Router();
router.use(requireAuth);

// The "contact picker" step of field capture reads this list - kept
// deliberately simple (name/phone/notes) since v1's job is speed in the
// field, not a full contact-management surface.
router.get("/", async (req, res) => {
  const search = (req.query.q || "").trim();
  const params = [req.user.org_id];
  let sql = "SELECT * FROM contacts WHERE org_id = $1";
  if (search) {
    params.push(`%${search}%`);
    sql += ` AND (name ILIKE $2 OR phone ILIKE $2 OR contact_person ILIKE $2)`;
  }
  // The Android app keeps the whole contact book on the phone for offline
  // search, so it asks for more than the website's 50.
  const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 50, 1), 2000);
  sql += ` ORDER BY name LIMIT ${limit}`;
  const { rows } = await query(sql, params);
  res.json(rows);
});

router.post("/", async (req, res) => {
  const { name, notes, client_id } = req.body || {};
  if (!name) return res.status(400).json({ error: "name is required" });
  let phone = null;
  if (req.body.phone) { phone = normalizeMobile(req.body.phone); if (!isMobile(phone)) return res.status(400).json({ error: MOBILE_ERROR }); }
  const email = (req.body.email || "").trim() || null;
  if (email && !isEmail(email)) return res.status(400).json({ error: "This email looks incomplete" });
  const person = (req.body.contact_person || "").trim() || null;
  // A phone resending a contact it made offline: return the first copy.
  if (client_id) {
    const existing = await query("SELECT * FROM contacts WHERE org_id = $1 AND client_id = $2", [req.user.org_id, client_id]);
    if (existing.rows.length) return res.status(200).json(existing.rows[0]);
  }
  const { rows } = await query(
    `INSERT INTO contacts (org_id, name, phone, notes, created_by, client_id, email, contact_person) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
     ON CONFLICT (org_id, client_id) WHERE client_id IS NOT NULL DO UPDATE SET name = contacts.name
     RETURNING *`,
    [req.user.org_id, name, phone, notes || null, req.user.sub, client_id || null, email, person]
  );
  res.status(201).json(rows[0]);
});

module.exports = router;
