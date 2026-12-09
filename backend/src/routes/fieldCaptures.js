const express = require("express");
const multer = require("multer");
const path = require("path");
const crypto = require("crypto");
const { query } = require("../db/queries");
const { requireAuth } = require("../lib/auth");
const { postInboxItem } = require("../lib/inbox");
const speech = require("../lib/speech");
const fs = require("fs");
const { normalizeMobile, isMobile, isEmail, MOBILE_ERROR } = require("../lib/phone");

const router = express.Router();

// A meeting time found in the visit's transcript, so a phone that recorded
// the note offline can add it to the salesperson's calendar once it syncs.
function withFollowUp(capture) {
  return { ...capture, followup: speech.findFollowUp(capture.transcript_en || capture.transcript || "") };
}
router.use(requireAuth);

const UPLOADS = path.join(__dirname, "..", "..", "uploads");
const PHOTO_FIELDS = { board_photos: "board", software_photos: "software", card_photo: "card" };
const storage = multer.diskStorage({
  destination: (req, file, cb) => {
    const dir = path.join(UPLOADS, PHOTO_FIELDS[file.fieldname] ? "photos" : "voice-notes");
    fs.mkdir(dir, { recursive: true }, (err) => cb(err, dir));
  },
  filename: (req, file, cb) => cb(null, `${crypto.randomUUID()}${PHOTO_FIELDS[file.fieldname] ? ".jpg" : path.extname(file.originalname) || ".m4a"}`),
});
// 5MB per file is generous: a press-and-hold voice note, or a photo the
// phone has already shrunk to about 300 KB.
const upload = multer({
  storage,
  limits: { fileSize: 5 * 1024 * 1024, files: 8 },
  fileFilter: (req, file, cb) => {
    if (PHOTO_FIELDS[file.fieldname] && !/^image\//.test(file.mimetype)) return cb(Object.assign(new Error("Photos must be images"), { status: 400 }));
    cb(null, true);
  },
}).fields([{ name: "voice_note", maxCount: 1 }, { name: "board_photos", maxCount: 3 }, { name: "software_photos", maxCount: 3 }, { name: "card_photo", maxCount: 1 }]);
const DM_ROLES = ["Owner", "Partner", "Manager", "Accountant"];

function removeFiles(req) {
  Object.values(req.files || {}).flat().forEach((f) => fs.unlink(f.path, () => {}));
}

// The whole point of "three taps": contact + temperature + product chips
// is the only required input, voice note and geotag are optional
// enrichments on top. If no pipeline_card_id is given, a fresh card is
// created in new_lead so a capture always has somewhere to live on the
// board.
router.post("/", (req, res, next) => upload(req, res, (err) => {
  if (!err) return next();
  res.status(err.status || (err.code?.startsWith("LIMIT_") ? 400 : 500)).json({ error: err.code === "LIMIT_FILE_SIZE" ? "A file is larger than 5 MB" : err.code === "LIMIT_UNEXPECTED_FILE" ? "Up to 3 photos of each kind" : err.message });
}), async (req, res) => {
  const voiceFile = req.files?.voice_note?.[0] || null;
  const { contact_id, pipeline_card_id, temperature, geo_lat, geo_lng, client_id, captured_at } = req.body;
  const note = (req.body.note || "").trim() || null;

  // A phone resending a visit it saved offline (or retrying after a lost
  // reply): return the copy already saved, change nothing.
  if (client_id) {
    const existing = await query("SELECT * FROM field_captures WHERE org_id = $1 AND client_id = $2", [req.user.org_id, client_id]);
    if (existing.rows.length) { removeFiles(req); return res.status(200).json(withFollowUp(existing.rows[0])); }
  }
  // Contact details and the decision maker, checked before anything is saved.
  const bad = (msg) => { removeFiles(req); return res.status(400).json({ error: msg }); };
  const b = req.body;
  let contactPhone = null;
  if (b.contact_phone != null && b.contact_phone !== "") {
    contactPhone = normalizeMobile(b.contact_phone);
    if (!isMobile(contactPhone)) return bad(MOBILE_ERROR);
  }
  const contactEmail = (b.contact_email || "").trim() || null;
  if (contactEmail && !isEmail(contactEmail)) return bad("This email looks incomplete");
  const contactPerson = (b.contact_person || "").trim().slice(0, 120) || null;
  let dm = { met: null, name: null, role: null, phone: null, meet_at: null };
  if (b.dm_met === "true" || b.dm_met === "yes") dm.met = true;
  else if (b.dm_met === "false" || b.dm_met === "no") {
    dm = { met: false, name: (b.dm_name || "").trim().slice(0, 120) || null, role: b.dm_role || null, phone: null, meet_at: null };
    if (dm.role && !DM_ROLES.includes(dm.role)) return bad("dm_role must be one of " + DM_ROLES.join(", "));
    if (b.dm_phone) { dm.phone = normalizeMobile(b.dm_phone); if (!isMobile(dm.phone)) return bad("Decision maker's " + MOBILE_ERROR.toLowerCase()); }
    if (b.dm_meet_at) { if (Number.isNaN(Date.parse(b.dm_meet_at))) return bad("dm_meet_at is not a date"); dm.meet_at = b.dm_meet_at; }
  } else if (b.dm_met) return bad("dm_met must be yes or no");
  let products = req.body.products;
  if (typeof products === "string") {
    try { products = JSON.parse(products); } catch { products = products.split(",").map((p) => p.trim()).filter(Boolean); }
  }
  products = Array.isArray(products) ? products : [];

  if (!contact_id) return bad("contact_id is required");
  const contactOk = await query("SELECT 1 FROM contacts WHERE id = $1 AND org_id = $2", [contact_id, req.user.org_id]);
  if (!contactOk.rows.length) { removeFiles(req); return res.status(404).json({ error: "contact_id not found for this org" }); }
  if (!["cold", "warm", "hot"].includes(temperature)) return bad("temperature must be cold, warm, or hot");
  // The latest details the salesperson confirmed at the shop win.
  if (contactPhone || contactEmail || contactPerson) {
    await query(
      `UPDATE contacts SET phone = COALESCE($1, phone), email = COALESCE($2, email), contact_person = COALESCE($3, contact_person)
       WHERE id = $4 AND org_id = $5`,
      [contactPhone, contactEmail, contactPerson, contact_id, req.user.org_id]
    );
  }

  let cardId = pipeline_card_id || null;
  // A repeat visit to a shop updates its open lead instead of adding a
  // second card for the same shop to the board.
  if (!cardId) {
    const open = await query(
      `SELECT id FROM pipeline_cards WHERE org_id = $1 AND contact_id = $2 AND stage NOT IN ('closed_won', 'closed_lost')
       ORDER BY updated_at DESC LIMIT 1`,
      [req.user.org_id, contact_id]
    );
    cardId = open.rows[0]?.id || null;
  }
  if (cardId) {
    const owned = await query("SELECT id FROM pipeline_cards WHERE id = $1 AND org_id = $2", [cardId, req.user.org_id]);
    if (!owned.rows.length) return res.status(404).json({ error: "pipeline_card_id not found for this org" });
    await query(
      "UPDATE pipeline_cards SET temperature = $1, products = $2, last_activity_at = now(), updated_at = now() WHERE id = $3",
      [temperature, products, cardId]
    );
  } else {
    const { rows } = await query(
      `INSERT INTO pipeline_cards (org_id, contact_id, temperature, products, assigned_to, created_by)
       VALUES ($1, $2, $3, $4, $5, $5) RETURNING id`,
      [req.user.org_id, contact_id, temperature, products, req.user.sub]
    );
    cardId = rows[0].id;
  }

  const voice_note_url = voiceFile ? `/uploads/voice-notes/${voiceFile.filename}` : null;
  const photos = Object.entries(PHOTO_FIELDS).flatMap(([field, kind]) => (req.files?.[field] || []).map((f) => ({ kind, url: `/uploads/photos/${f.filename}` })));

  // A transcript the phone already got (online, from /voice/transcribe) comes
  // with the visit. One recorded offline gets its transcript here instead,
  // best effort: a failed transcript never stops the visit being saved.
  let transcript = (req.body.transcript || "").trim() || null;
  let transcript_en = (req.body.transcript_en || "").trim() || null;
  let transcript_lang = req.body.transcript_lang || null;
  if (voiceFile && !transcript && (await speech.isAvailable())) {
    try {
      const t = await speech.transcribe(fs.readFileSync(voiceFile.path), voiceFile.mimetype);
      ({ transcript, transcript_en, transcript_lang } = t);
    } catch (err) {
      console.error("transcript on save failed:", err.message);
    }
  }
  const when = captured_at && !Number.isNaN(Date.parse(captured_at)) ? captured_at : null;
  // A visit entered on a later day: up to 7 days back, never in the future,
  // no location (the salesperson is not at the shop now).
  const enteredLater = req.body.entered_later === "true" || req.body.entered_later === true;
  if (enteredLater) {
    const t = when ? Date.parse(when) : NaN;
    if (Number.isNaN(t)) return bad("An earlier visit needs its date");
    if (t > Date.now() + 5 * 60_000) return bad("An earlier visit can't be in the future");
    if (t < Date.now() - 7 * 24 * 3600_000 - 60 * 60_000) return bad("Visits older than 7 days can't be entered. Ask your admin.");
  }

  const { rows: captureRows } = await query(
    `INSERT INTO field_captures (org_id, contact_id, pipeline_card_id, temperature, products, voice_note_url, geo_lat, geo_lng, created_by,
                                 client_id, note, transcript, transcript_en, transcript_lang, captured_at,
                                 dm_met, dm_name, dm_role, dm_phone, dm_meet_at, photos, entered_later)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, COALESCE($15::timestamptz, now()), $16, $17, $18, $19, $20, $21, $22)
     ON CONFLICT (org_id, client_id) WHERE client_id IS NOT NULL DO UPDATE SET note = field_captures.note
     RETURNING *`,
    [req.user.org_id, contact_id, cardId, temperature, products, voice_note_url, enteredLater ? null : geo_lat || null, enteredLater ? null : geo_lng || null, req.user.sub,
     client_id || null, note, transcript, transcript_en, transcript_lang, when,
     dm.met, dm.name, dm.role, dm.phone, dm.meet_at, JSON.stringify(photos), enteredLater]
  );
  const capture = captureRows[0];

  await postInboxItem(req.user.org_id, {
    kind: "field_capture",
    pipeline_card_id: cardId,
    contact_id,
    summary: `New ${temperature} capture${products.length ? " - " + products.join(", ") : ""}`,
  });

  res.status(201).json(withFollowUp({ ...capture, pipeline_card_id: cardId }));
});

module.exports = router;
