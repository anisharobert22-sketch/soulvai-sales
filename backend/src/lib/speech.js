/**
 * Voice note -> words, for the Android app's transcript card.
 *
 * Google Speech-to-Text v1 (the same service Accura's voice billing uses),
 * called over REST with the Cloud Run service account's own token from the
 * metadata server - no key file, no extra npm dependency. Tamil first with
 * English as the alternative, because field notes mix the two. A Tamil
 * transcript also gets an English copy from Cloud Translation, so the office
 * can read every note.
 *
 * Off the cloud (a laptop, CI) there is no metadata server: isAvailable()
 * says so and callers save the visit without a transcript rather than fail.
 */
const METADATA = "http://metadata.google.internal/computeMetadata/v1";
let cached = { token: null, exp: 0, project: null };

async function getToken() {
  if (cached.token && Date.now() < cached.exp - 60_000) return cached;
  const h = { "Metadata-Flavor": "Google" };
  const [tok, project] = await Promise.all([
    fetch(`${METADATA}/instance/service-accounts/default/token`, { headers: h, signal: AbortSignal.timeout(2000) }).then((r) => r.json()),
    fetch(`${METADATA}/project/project-id`, { headers: h, signal: AbortSignal.timeout(2000) }).then((r) => r.text()),
  ]);
  cached = { token: tok.access_token, exp: Date.now() + tok.expires_in * 1000, project };
  return cached;
}

async function isAvailable() {
  if (process.env.SPEECH_DISABLED === "true") return false;
  try { await getToken(); return true; } catch { return false; }
}

async function google(url, body) {
  const { token, project } = await getToken();
  const res = await fetch(url, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json", "x-goog-user-project": project },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(30_000),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`${url.split("/")[2]} ${res.status}: ${data.error?.message || "error"}`);
  return data;
}

function encodingFor(mime) {
  if (/webm/.test(mime)) return { encoding: "WEBM_OPUS", sampleRateHertz: 48000 };
  if (/ogg/.test(mime)) return { encoding: "OGG_OPUS", sampleRateHertz: 48000 };
  return {}; // let the service detect it (wav/flac carry their own header)
}

async function transcribe(buffer, mime = "audio/webm") {
  const data = await google("https://speech.googleapis.com/v1/speech:recognize", {
    config: {
      ...encodingFor(mime),
      languageCode: "ta-IN",
      alternativeLanguageCodes: ["en-IN"],
      enableAutomaticPunctuation: true,
    },
    audio: { content: buffer.toString("base64") },
  });
  const results = data.results || [];
  const transcript = results.map((r) => r.alternatives?.[0]?.transcript || "").join(" ").replace(/\s+/g, " ").trim();
  const lang = (results.find((r) => r.languageCode)?.languageCode || "ta-IN").toLowerCase();
  let transcript_en = transcript;
  if (transcript && /[஀-௿]/.test(transcript)) {
    const t = await google("https://translation.googleapis.com/language/translate/v2", { q: transcript, source: "ta", target: "en", format: "text" });
    transcript_en = t.data?.translations?.[0]?.translatedText || transcript;
  }
  return { transcript, transcript_en, transcript_lang: lang, followup: findFollowUp(transcript_en) };
}

/**
 * A follow-up time mentioned in the note ("demo on Monday 10 am", "call
 * tomorrow at 4"). Only a suggestion: the phone shows it with an Add button
 * and nothing is created until the salesperson taps it. Returns an ISO time
 * in India time, or null.
 */
const DAYS = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];
function findFollowUp(text, now = new Date()) {
  if (!text) return null;
  const s = text.toLowerCase();
  const IST = 330 * 60_000;
  const local = new Date(now.getTime() + IST); // wall clock in India, read with getUTC*
  let dayOffset = null;
  if (/\bday after tomorrow\b/.test(s)) dayOffset = 2;
  else if (/\btomorrow\b/.test(s)) dayOffset = 1;
  else if (/\btoday\b|\bthis evening\b/.test(s)) dayOffset = 0;
  else {
    const d = DAYS.findIndex((n) => new RegExp(`\\b${n}\\b`).test(s));
    if (d >= 0) dayOffset = ((d - local.getUTCDay() + 7) % 7) || 7;
  }
  const tm = s.match(/\b(\d{1,2})(?:[:.](\d{2}))?\s*(a\.?m\.?|p\.?m\.?|o'?clock)\b/) || s.match(/\bat\s+(\d{1,2})(?:[:.](\d{2}))?\b/);
  if (dayOffset === null && !tm) return null;
  let hour = 10, minute = 0;
  if (tm) {
    hour = parseInt(tm[1], 10); minute = tm[2] ? parseInt(tm[2], 10) : 0;
    const mer = (tm[3] || "").replace(/\./g, "");
    if (mer === "pm" && hour < 12) hour += 12;
    if (mer === "am" && hour === 12) hour = 0;
    if (!mer && hour >= 1 && hour <= 7) hour += 12; // "at 4" in a sales note means 4 pm
  }
  if (hour > 23 || minute > 59) return null;
  const day = dayOffset ?? 0;
  const t = Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate() + day, hour, minute) - IST;
  if (t <= now.getTime()) return null;
  return new Date(t).toISOString();
}

// Business card photo -> lines of text, for phones whose own reader found no
// mobile number (e.g. a Tamil card) and for the website, which has no
// on-phone reader. Google Cloud Vision, English and Tamil.
async function readCardText(buffer) {
  const data = await google("https://vision.googleapis.com/v1/images:annotate", {
    requests: [{ image: { content: buffer.toString("base64") }, features: [{ type: "TEXT_DETECTION" }], imageContext: { languageHints: ["en", "ta"] } }],
  });
  const r = data.responses?.[0] || {};
  if (r.error) throw new Error(`vision: ${r.error.message}`);
  const text = r.fullTextAnnotation?.text || r.textAnnotations?.[0]?.description || "";
  // Height of each line's text, from the word boxes, so the biggest line
  // (usually the shop name) can be told apart.
  const words = (r.textAnnotations || []).slice(1).map((w) => {
    const ys = (w.boundingPoly?.vertices || []).map((v) => v.y || 0);
    return { t: w.description, h: ys.length ? Math.max(...ys) - Math.min(...ys) : 0 };
  });
  return text.split("\n").map((line) => line.trim()).filter(Boolean).map((line) => {
    const hs = words.filter((w) => line.includes(w.t)).map((w) => w.h);
    return { text: line, height: hs.length ? Math.round(hs.reduce((a, b) => a + b, 0) / hs.length) : 0 };
  });
}

module.exports = { isAvailable, transcribe, findFollowUp, readCardText };
