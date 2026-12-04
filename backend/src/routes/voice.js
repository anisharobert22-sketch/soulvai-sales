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

module.exports = router;
