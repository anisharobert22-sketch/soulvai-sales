// Reading a business card. On the Android app, Google ML Kit reads the card
// on the phone itself — no signal needed, the photo never leaves the phone to
// be read. ML Kit reads Latin script (English) only, so if the phone finds no
// mobile number (a Tamil card, or a poor photo) and there is signal, the
// photo is sent once to Google Cloud Vision through our server, which also
// reads Tamil. The website always uses the server.
import { api } from "./api.js";
import { isNative } from "./native.js";
import { parseCard } from "./cardParse.js";
import { shrinkPhoto } from "./photos.js";

async function readOnPhone(blob) {
  const { Filesystem, Directory } = await import("@capacitor/filesystem");
  const { TextRecognition } = await import("@capacitor-mlkit/text-recognition");
  const data = await new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(String(r.result).split(",")[1]); r.onerror = rej; r.readAsDataURL(blob); });
  const path = `card-${Date.now()}.jpg`;
  await Filesystem.writeFile({ path, data, directory: Directory.Cache });
  try {
    const { uri } = await Filesystem.getUri({ path, directory: Directory.Cache });
    const result = await TextRecognition.processImage({ path: uri });
    const lines = (result.blocks || []).flatMap((b) => (b.lines || []).map((l) => ({
      text: l.text, height: l.boundingBox ? Math.abs((l.boundingBox.bottom ?? 0) - (l.boundingBox.top ?? 0)) : 0,
    })));
    return lines.length ? lines : String(result.text || "").split("\n").map((text) => ({ text }));
  } finally {
    Filesystem.deleteFile({ path, directory: Directory.Cache }).catch(() => {});
  }
}

async function readOnServer(blob) {
  const f = new FormData();
  f.append("card", blob, "card.jpg");
  const r = await api.readCard(f);
  return r.lines || [];
}

// Returns { fields, photo, via } or throws with a message for the salesperson.
export async function readCard(file) {
  // Big enough for small print on a card, small enough to keep with the visit.
  const photo = await shrinkPhoto(file, 2000, 0.8);
  let fields = null, via = null;
  if (isNative()) {
    try { fields = parseCard(await readOnPhone(photo)); via = "phone"; }
    catch (err) { console.warn("on-phone card reading failed", err); }
  }
  if ((!fields || !fields.mobile) && navigator.onLine) {
    try { const f = parseCard(await readOnServer(photo)); if (!fields || f.mobile || f.email) { fields = f; via = "server"; } }
    catch (err) { if (!fields) throw new Error(err.message || "Couldn't read the card just now."); }
  }
  if (!fields) throw new Error(navigator.onLine ? "Couldn't read this card." : "No signal, and this device can't read cards by itself. Type the details, or scan again when you have signal.");
  if (!fields.mobile && !fields.email && !fields.company && !fields.person) throw new Error("Couldn't read this card.");
  return { fields, photo, via };
}
