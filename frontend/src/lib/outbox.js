// Offline-first saving for the field phone.
//
// Every visit, new contact and follow-up is written to the phone first
// (IndexedDB, which survives the app being closed or the battery dying),
// shown with one tick, then sent to the server in the order it was made,
// and shown with two ticks once the server has it. Each record carries a
// client_id the phone made; the server treats a second send of the same
// client_id as the same record, so a retry after a dropped reply never
// makes a duplicate.
import { api } from "./api.js";

const DB = "soulvai-sales";
const STORE = "outbox";
const listeners = new Set();
let syncing = null;

function openDb() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE, { keyPath: "client_id" });
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}
async function tx(mode, fn) {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const t = db.transaction(STORE, mode);
    const out = fn(t.objectStore(STORE));
    t.oncomplete = () => resolve(out?.result ?? out);
    t.onerror = () => reject(t.error);
  });
}
const put = (item) => tx("readwrite", (s) => s.put(item));
export async function allItems() {
  const items = await tx("readonly", (s) => s.getAll());
  return (items || []).sort((a, b) => a.seq - b.seq);
}
function notify() { listeners.forEach((fn) => fn()); }

// Something to run after a visit reaches the server (the voice-note
// meeting check). Set once by the app; kept here to avoid an import loop.
let captureHook = null;
export function setCaptureHook(fn) { captureHook = fn; }

export async function removeItem(client_id) {
  await tx("readwrite", (s) => s.delete(client_id));
  notify();
}
export function onChange(fn) { listeners.add(fn); return () => listeners.delete(fn); }

export const newId = () => crypto.randomUUID();

async function add(kind, payload, label) {
  const item = { client_id: payload.client_id || newId(), kind, payload, label, status: "saved", seq: Date.now() + Math.random(), created_at: new Date().toISOString(), error: null };
  item.payload.client_id = item.client_id;
  await put(item);
  notify();
  syncNow();
  return item;
}

export const queueContact = (c) => add("contact", c, c.name);
export const queueCapture = (c, label) => add("capture", c, label);
export const queueReminder = (r, label) => add("reminder", r, label);

// The server id for a contact the phone made offline, once it is sent.
async function serverContactId(ref) {
  if (!ref?.startsWith("local:")) return ref;
  const items = await allItems();
  const c = items.find((i) => i.kind === "contact" && i.client_id === ref.slice(6));
  return c?.server_id || null;
}

async function sendOne(item) {
  const p = item.payload;
  if (item.kind === "contact") {
    const res = await api.createContact({ name: p.name, client_id: p.client_id });
    return res.id;
  }
  if (item.kind === "capture") {
    const contact_id = await serverContactId(p.contact_id);
    if (!contact_id) throw new Error("waiting for the new contact to send first");
    const f = new FormData();
    f.append("client_id", p.client_id);
    f.append("contact_id", contact_id);
    f.append("temperature", p.temperature);
    f.append("products", JSON.stringify(p.products || []));
    f.append("captured_at", p.captured_at);
    if (p.note) f.append("note", p.note);
    if (p.geo) { f.append("geo_lat", p.geo.lat); f.append("geo_lng", p.geo.lng); }
    if (p.entered_later) f.append("entered_later", "true");
    if (p.transcript) { f.append("transcript", p.transcript); f.append("transcript_en", p.transcript_en || ""); f.append("transcript_lang", p.transcript_lang || ""); }
    if (p.voice) f.append("voice_note", p.voice, "voice-note.webm");
    if (p.contact_phone) f.append("contact_phone", p.contact_phone);
    if (p.contact_email) f.append("contact_email", p.contact_email);
    if (p.contact_person) f.append("contact_person", p.contact_person);
    if (p.dm) {
      f.append("dm_met", p.dm.met ? "yes" : "no");
      if (!p.dm.met) {
        if (p.dm.name) f.append("dm_name", p.dm.name);
        if (p.dm.role) f.append("dm_role", p.dm.role);
        if (p.dm.phone) f.append("dm_phone", p.dm.phone);
        if (p.dm.meet_at) f.append("dm_meet_at", p.dm.meet_at);
      }
    }
    (p.photos || []).forEach((ph, i) => f.append(ph.kind === "card" ? "card_photo" : ph.kind === "software" ? "software_photos" : "board_photos", ph.blob, `${ph.kind}-${i + 1}.jpg`));
    const res = await api.submitFieldCapture(f);
    item.response = res;
    return res.id;
  }
  if (item.kind === "reminder") {
    const contact_id = p.contact_id ? await serverContactId(p.contact_id) : null;
    if (p.contact_id && !contact_id) throw new Error("waiting for the new contact to send first");
    const res = await api.createReminder({ contact_id, due_at: p.due_at, note: p.note, client_id: p.client_id });
    return res.id;
  }
  throw new Error("unknown item " + item.kind);
}

// Sends everything not yet sent, oldest first. Stops at the first failure
// (no signal, server down) so later items never overtake earlier ones;
// the next attempt picks up from there.
export function syncNow() {
  if (syncing) return syncing;
  syncing = (async () => {
    try {
      for (const item of await allItems()) {
        if (item.status === "sent" || item.status === "failed") continue;
        try {
          item.server_id = await sendOne(item);
          item.status = "sent";
          item.sent_at = new Date().toISOString();
          item.error = null;
          if (item.payload.voice) item.payload.voice = null; // the server has it now; free the phone's space
          if (item.payload.photos?.length) item.payload.photos = [];
          const res = item.response;
          delete item.response;
          await put(item);
          notify();
          if (item.kind === "capture" && captureHook) { try { await captureHook(item, res); } catch { /* never block the queue */ } }
        } catch (err) {
          item.error = err.message;
          // Refused for good (bad data, not "no signal" or "logged out"):
          // set it aside as failed, say why on the Me tab, and carry on, so
          // one bad record never holds up the visits behind it.
          const s = err.status;
          if (s && s >= 400 && s < 500 && ![401, 403, 408, 425, 429].includes(s)) {
            item.status = "failed";
            await put(item);
            notify();
            continue;
          }
          await put(item);
          notify();
          break;
        }
      }
      await prune();
    } finally {
      syncing = null;
    }
  })();
  return syncing;
}

// Keep sent items for a week (the Today list and contact mapping use them).
async function prune() {
  const cutoff = Date.now() - 7 * 864e5;
  const old = (await allItems()).filter((i) => i.status === "sent" && Date.parse(i.sent_at) < cutoff);
  if (old.length) await tx("readwrite", (s) => old.forEach((i) => s.delete(i.client_id)));
}

export function startAutoSync() {
  syncNow();
  window.addEventListener("online", syncNow);
  document.addEventListener("visibilitychange", () => document.visibilityState === "visible" && syncNow());
  const t = setInterval(syncNow, 30_000);
  return () => { clearInterval(t); window.removeEventListener("online", syncNow); };
}

// Contacts kept on the phone so search works with no signal.
const CACHE = "ss_contacts_cache";
export function cachedContacts() {
  try { return JSON.parse(localStorage.getItem(CACHE) || "[]"); } catch { return []; }
}
export async function refreshContactCache() {
  try { localStorage.setItem(CACHE, JSON.stringify(await api.searchContacts("", 2000))); } catch { /* offline: keep the old copy */ }
}
export async function searchContactsOffline(q) {
  const s = q.trim().toLowerCase();
  const pending = (await allItems()).filter((i) => i.kind === "contact" && i.status !== "sent")
    .map((i) => ({ id: "local:" + i.client_id, name: i.payload.name, phone: i.payload.phone, pending: true }));
  return [...pending, ...cachedContacts()].filter((c) => c.name.toLowerCase().includes(s) || (c.phone || "").includes(s)).slice(0, 20);
}
