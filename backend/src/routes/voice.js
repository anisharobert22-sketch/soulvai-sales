const express = require("express");
const multer = require("multer");
const { requireAuth } = require("../lib/auth");
const speech = require("../lib/speech");

const router = express.Router();
router.use(requireAuth);

// In memory: the audio is sent straight on to Google and not kept here.
// 2 MB is about a minute of Opus speech, the most a synchronous
// recognize call takes; the app stops recording at 60 seconds.
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 2 * 1024 * 1024 } });

router.post("/transcribe", upload.single("audio"), async (req, res) => {
  if (!req.file) return res.status(400).json({ error: "audio is required" });
  if (!(await speech.isAvailable())) {
    return res.status(503).json({ error: "Transcripts are not switched on for this server. The voice note is still saved with the visit." });
  }
  try {
    res.json(await speech.transcribe(req.file.buffer, req.file.mimetype));
  } catch (err) {
    console.error("transcribe failed:", err.message);
    res.status(502).json({ error: "Could not make a transcript just now. The voice note is still saved; type notes if you need them." });
  }
});

// A business card photo, read by Google (phones read cards themselves; this
// is for the website and for cards the phone could not read). Not kept.
const cardUpload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 6 * 1024 * 1024 },
  fileFilter: (req, file, cb) => cb(null, /^image\//.test(file.mimetype)) });
router.post("/read-card", cardUpload.single("card"), async (req, res) => {
  if (!req.file) return res.status(400).json({ error: "A photo of the card is required" });
  if (!(await speech.isAvailable())) return res.status(503).json({ error: "Card reading is not switched on for this server. Type the details instead." });
  try {
    res.json({ lines: await speech.readCardText(req.file.buffer) });
  } catch (err) {
    console.error("read-card failed:", err.message);
    res.status(502).json({ error: "Couldn't read the card just now. Try again, or type the details." });
  }
});

module.exports = router;
