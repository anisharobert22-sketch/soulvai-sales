const express = require("express");
const multer = require("multer");
const path = require("path");
const crypto = require("crypto");
const { query } = require("../db/queries");
const { requireAuth } = require("../lib/auth");
const { postInboxItem } = require("../lib/inbox");
const speech = require("../lib/speech");

const router = express.Router();

// A meeting time found in the visit's transcript, so a phone that recorded
// the note offline can add it to the salesperson's calendar once it syncs.
function withFollowUp(capture) {
  return { ...capture, followup: speech.findFollowUp(capture.transcript_en || capture.transcript || "") };
}
router.use(requireAuth);

const UPLOAD_DIR = path.join(__dirname, "..", "..", "uploads", "voice-notes");
const storage = multer.diskStorage({
  destination: UPLOAD_DIR,
  filename: (req, file, cb) => cb(null, `${crypto.randomUUID()}${path.extname(file.originalname) || ".m4a"}`),
});
// 5MB is generous for a press-and-hold voice note - a field visit isn't a podcast.
const upload = multer({ storage, limits: { fileSize: 5 * 1024 * 1024 } });

// The whole point of "three taps": contact + temperature + product chips
// is the only required input, voice note and geotag are optional
// enrichments on top. If no pipeline_card_id is given, a fresh card is
// created in new_lead so a capture always has somewhere to live on the
// board.
router.post("/", upload.single("voice_note"), async (req, res) => {
  const { contact_id, pipeline_card_id, temperature, geo_lat, geo_lng, client_id, captured_at } = req.body;
  const note = (req.body.note || "").trim() || null;

  // A phone resending a visit it saved offline (or retrying after a lost
  // reply): return the copy already saved, change nothing.
  if (client_id) {
    const existing = await query("SELECT * FROM field_captures WHERE org_id = $1 AND client_id = $2", [req.user.org_id, client_id]);
    if (existing.rows.length) return res.status(200).json(withFollowUp(existing.rows[0]));
  }
  let products = req.body.products;
  if (typeof products === "string") {
    try { products = JSON.parse(products); } catch { products = products.split(",").map((p) => p.trim()).filter(Boolean); }
  }
  products = Array.isArray(products) ? products : [];

  if (!contact_id) return res.status(400).json({ error: "contact_id is required" });
  const contactOk = await query("SELECT 1 FROM contacts WHERE id = $1 AND org_id = $2", [contact_id, req.user.org_id]);
  if (!contactOk.rows.length) return res.status(404).json({ error: "contact_id not found for this org" });
  if (!["cold", "warm", "hot"].includes(temperature)) {
    return res.status(400).json({ error: "temperature must be cold, warm, or hot" });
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

  const voice_note_url = req.file ? `/uploads/voice-notes/${req.file.filename}` : null;

  // A transcript the phone already got (online, from /voice/transcribe) comes
  // with the visit. One recorded offline gets its transcript here instead,
  // best effort: a failed transcript never stops the visit being saved.
  let transcript = (req.body.transcript || "").trim() || null;
  let transcript_en = (req.body.transcript_en || "").trim() || null;
  let transcript_lang = req.body.transcript_lang || null;
  if (req.file && !transcript && (await speech.isAvailable())) {
    try {
      const fs = require("fs");
      const t = await speech.transcribe(fs.readFileSync(req.file.path), req.file.mimetype);
      ({ transcript, transcript_en, transcript_lang } = t);
    } catch (err) {
      console.error("transcript on save failed:", err.message);
    }
  }
  const when = captured_at && !Number.isNaN(Date.parse(captured_at)) ? captured_at : null;

  const { rows: captureRows } = await query(
    `INSERT INTO field_captures (org_id, contact_id, pipeline_card_id, temperature, products, voice_note_url, geo_lat, geo_lng, created_by,
                                 client_id, note, transcript, transcript_en, transcript_lang, captured_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, COALESCE($15::timestamptz, now()))
     ON CONFLICT (org_id, client_id) WHERE client_id IS NOT NULL DO UPDATE SET note = field_captures.note
     RETURNING *`,
    [req.user.org_id, contact_id, cardId, temperature, products, voice_note_url, geo_lat || null, geo_lng || null, req.user.sub,
     client_id || null, note, transcript, transcript_en, transcript_lang, when]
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
