import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "../lib/api.js";
import { COLORS } from "../constants/theme.js";
import ContactPicker from "../components/ContactPicker.jsx";
import TemperatureButtons from "../components/TemperatureButtons.jsx";
import ProductChips from "../components/ProductChips.jsx";
import VoiceNoteRecorder from "../components/VoiceNoteRecorder.jsx";
import { allItems, newId, onChange, queueCapture, queueContact, searchContactsOffline } from "../lib/outbox.js";
import CardScan from "../components/CardScan.jsx";
import WhenPicker, { NOW, dayLabel, whenIso } from "../components/WhenPicker.jsx";
import { addMeeting, fmtMeeting, undoMeeting } from "../lib/meetings.js";
import { isNative } from "../lib/native.js";
import { useOnline } from "../lib/useOnline.js";
import { ContactDetails, DecisionMaker, PhotoGroups, dmMeetAt, dmPhoneBad } from "../components/VisitExtras.jsx";
import { isEmail, isMobile, normalizeMobile } from "../lib/photos.js";

const NO_DM = { met: null, name: "", role: null, phone: "", when: null, pickAt: "" };
const NO_PHOTOS = { board: [], software: [] };

const label = { font: "600 12px Inter, sans-serif", letterSpacing: ".05em", textTransform: "uppercase", color: COLORS.inkSoft };

// The location is taken when the salesperson opens the visit form, after
// Android has asked them once; refused or unavailable just means no tag.
// Location is required to save a visit. It is read only while a visit is
// being logged (when this screen opens, and again at Save), never in the
// background. GPS works with no mobile data, so offline visits get it too.
// state: finding | on | denied | unavailable
function useLocation() {
  const [geo, setGeo] = useState(null);
  const [state, setState] = useState("finding");
  const read = useCallback((maxAge = 120000) => new Promise((resolve) => {
    if (!navigator.geolocation) { setState("unavailable"); resolve(null); return; }
    setState((s) => (s === "on" ? s : "finding"));
    navigator.geolocation.getCurrentPosition(
      (p) => { const g = { lat: p.coords.latitude, lng: p.coords.longitude, at: Date.now() }; setGeo(g); setState("on"); resolve(g); },
      (e) => { setState(e.code === 1 ? "denied" : "unavailable"); resolve(null); },
      { enableHighAccuracy: true, timeout: 15000, maximumAge: maxAge }
    );
  }), []);
  useEffect(() => { read(); }, [read]);
  return { geo, state, retry: () => read(0), fresh: () => read(60000) };
}

const LOCATION_WORDS = {
  en: {
    title: "Location is needed to save this visit",
    denied: "Please turn on location so we can record where this visit happened. It keeps your visit history accurate and shows your team the ground you've covered. Location is taken only while you log a visit, never while you travel.",
    unavailable: "We couldn't find your location just now. Step outside or near a window and try again — GPS works even without mobile data.",
    settings: "If nothing happens, allow it in phone Settings › Apps › SoulvAI Sales › Permissions › Location.",
    button: "Turn on location", retry: "Try again", finding: "Finding your location…",
  },
  ta: {
    title: "இந்த வருகையைச் சேமிக்க இருப்பிடம் தேவை",
    denied: "இந்த வருகை எங்கு நடந்தது என்று பதிவு செய்ய இருப்பிடத்தை இயக்கவும். இது உங்கள் வருகைப் பதிவுகளைச் சரியாக வைத்திருக்கும், உங்கள் பணியை அணிக்குக் காட்டும். வருகையைப் பதியும்போது மட்டுமே இருப்பிடம் எடுக்கப்படும், பயணத்தின்போது அல்ல.",
    unavailable: "இப்போது உங்கள் இருப்பிடத்தைக் கண்டறிய முடியவில்லை. வெளியே அல்லது ஜன்னல் அருகே சென்று மீண்டும் முயலவும் — மொபைல் டேட்டா இல்லாமலும் GPS வேலை செய்யும்.",
    settings: "எதுவும் நடக்கவில்லை என்றால்: Settings › Apps › SoulvAI Sales › Permissions › Location › Allow.",
    button: "இருப்பிடத்தை இயக்கு", retry: "மீண்டும் முயல்", finding: "இருப்பிடம் கண்டறியப்படுகிறது…",
  },
};

export default function CapturePage() {
  const online = useOnline();
  const loc = useLocation();
  const [contact, setContact] = useState(null);
  const [temperature, setTemperature] = useState(null);
  const [products, setProducts] = useState([]);
  const [voice, setVoice] = useState(null); // { blob, seconds, url }
  const [tx, setTx] = useState(null); // { state, transcript, transcript_en, transcript_lang, followup, error }
  const [showTamil, setShowTamil] = useState(false);
  const [note, setNote] = useState("");
  const [meeting, setMeeting] = useState(null); // { handle, calendar, when } once added
  const [meetingUndone, setMeetingUndone] = useState(false);
  const adding = useRef(false);
  const [today, setToday] = useState([]);
  const [message, setMessage] = useState("");
  const [details, setDetails] = useState({ person: "", mobile: "", email: "" });
  const [dm, setDm] = useState(NO_DM);
  const [dmMeeting, setDmMeeting] = useState(null); // { handle, calendar, when }
  const [photos, setPhotos] = useState(NO_PHOTOS);
  const [cardPhoto, setCardPhoto] = useState(null);
  const [when, setWhen] = useState(NOW);
  const earlier = when.mode === "earlier";

  // A scanned card: the same mobile number means the same shop; otherwise
  // the shop is added (offline-safe, like "+ New").
  async function findShopByMobile(mobile) {
    let list = [];
    try { list = navigator.onLine ? await api.searchContacts(mobile) : await searchContactsOffline(mobile); }
    catch { list = await searchContactsOffline(mobile); }
    return list.find((c) => normalizeMobile(c.phone || "") === mobile) || null;
  }
  async function applyCard(card) {
    let c = card.match;
    if (!c) {
      const client_id = newId();
      await queueContact({ client_id, name: card.company });
      c = { id: "local:" + client_id, name: card.company, phone: "", pending: true };
    }
    setContact(c);
    setDetails({ person: card.person || c.contact_person || "", mobile: card.mobile, email: card.email || c.email || "" });
    setCardPhoto(card.photo);
  }

  // Picking a shop fills in the details we already have for it.
  function pickContact(c) {
    setContact(c);
    setDetails({ person: c?.contact_person || "", mobile: normalizeMobile(c?.phone || ""), email: c?.email || "" });
  }

  // A decision-maker follow-up is for one time and one person: changing
  // either after it was added takes it back so the old one never rings.
  const dmWhen = dmMeetAt(dm);
  useEffect(() => {
    if (dmMeeting && (dmMeeting.when !== dmWhen || dm.met !== false)) { undoMeeting(dmMeeting.handle); setDmMeeting(null); }
  }, [dmWhen, dm.met, dmMeeting]);
  async function addDmFollowup() {
    if (!dmWhen || !contact || adding.current) return;
    adding.current = true;
    try {
      const who = dm.name.trim() || dm.role || "the decision maker";
      const title = `Meet ${who}${dm.name.trim() && dm.role ? ` (${dm.role})` : ""} at ${contact.name}`;
      const r = await addMeeting({ contact: { ...contact, phone: dm.phone || details.mobile }, whenIso: dmWhen, title, note: "Decision maker was not available on the visit", geo: loc.geo });
      setDmMeeting({ ...r, when: dmWhen });
    } finally { adding.current = false; }
  }

  useEffect(() => {
    const load = async () => {
      const start = new Date(); start.setHours(0, 0, 0, 0);
      setToday((await allItems()).filter((i) => i.kind === "capture" && Date.parse(i.created_at) >= start.getTime()).reverse());
    };
    load();
    return onChange(load);
  }, []);

  async function onRecorded(blob, seconds) {
    setVoice({ blob, seconds, url: URL.createObjectURL(blob) });
    setMeeting(null); setMeetingUndone(false);
    if (!navigator.onLine) {
      setTx({ state: "later" });
      return;
    }
    setTx({ state: "working" });
    try {
      const f = new FormData();
      f.append("audio", blob, "voice-note.webm");
      const r = await api.transcribe(f);
      setTx({ state: "done", ...r });
      setShowTamil(false);
      setNote((r.transcript_en || r.transcript || "").trim());
    } catch (err) {
      setTx({ state: "failed", error: err.message });
    }
  }

  function clearVoice() {
    if (voice?.url) URL.revokeObjectURL(voice.url);
    setVoice(null); setTx(null); setNote(""); setMeeting(null); setMeetingUndone(false);
  }

  // Redo throws away the recording, so a meeting it added goes too.
  async function redo() {
    if (meeting) await undoMeeting(meeting.handle);
    clearVoice();
  }

  async function addFollowup() {
    if (!tx?.followup || !contact || adding.current) return;
    adding.current = true;
    try {
      const r = await addMeeting({ contact, whenIso: tx.followup, note: (note || tx.transcript_en || "").trim(), geo: loc.geo });
      setMeeting({ ...r, when: tx.followup }); setMeetingUndone(false);
    } finally { adding.current = false; }
  }

  async function undo() {
    if (!meeting) return;
    await undoMeeting(meeting.handle);
    setMeeting(null); setMeetingUndone(true);
  }

  // In the Android app a meeting time heard in the note is added by itself
  // (calendar + ringing follow-up) as soon as both the time and the contact
  // are known; Undo takes it back. On the website it waits for a tap.
  useEffect(() => {
    if (!isNative() || meeting || meetingUndone || tx?.state !== "done" || !tx.followup || !contact) return;
    if (Date.parse(tx.followup) <= Date.now()) return;
    addFollowup();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tx, contact, meeting, meetingUndone]);

  async function save() {
    if (missing) return;
    // Where the visit is saved, not where the form was opened (the
    // salesperson may have walked to the next shop). Falls back to the
    // reading taken when the screen opened if GPS is slow right now.
    // An earlier-day visit has no location: the salesperson is not at the shop now.
    const where = earlier ? null : (await loc.fresh()) || loc.geo;
    await queueCapture({
      client_id: newId(),
      contact_id: contact.id,
      temperature,
      products,
      note: note.trim() || null,
      geo: where ? { lat: where.lat, lng: where.lng } : null,
      entered_later: earlier,
      voice: voice?.blob || null,
      transcript: tx?.state === "done" ? tx.transcript : null,
      transcript_en: tx?.state === "done" ? tx.transcript_en : null,
      transcript_lang: tx?.state === "done" ? tx.transcript_lang : null,
      captured_at: whenIso(when),
      contact_phone: details.mobile,
      contact_email: details.email.trim() || null,
      contact_person: details.person.trim() || null,
      dm: { met: dm.met, name: dm.name.trim() || null, role: dm.role, phone: dm.phone || null, meet_at: dmWhen },
      photos: [...(cardPhoto ? [{ kind: "card", blob: cardPhoto }] : []), ...photos.board.map((p) => ({ kind: "board", blob: p.blob })), ...photos.software.map((p) => ({ kind: "software", blob: p.blob }))],
      // The phone already dealt with any meeting in this note (added it,
      // or the salesperson undid it), so the after-sync check skips it.
      followup_handled: tx?.state === "done",
    }, contact.name);
    const forDay = earlier ? ` · ${dayLabel(when.daysAgo)}` : "";
    setMessage(navigator.onLine ? `Saved: ${contact.name}${forDay}` : `Saved on phone: ${contact.name}${forDay}. It sends when signal returns.`);
    setWhen(NOW);
    [...photos.board, ...photos.software].forEach((p) => URL.revokeObjectURL(p.url));
    setContact(null); setTemperature(null); setProducts([]); clearVoice();
    setDetails({ person: "", mobile: "", email: "" }); setDm(NO_DM); setDmMeeting(null); setPhotos(NO_PHOTOS); setCardPhoto(null);
  }

  const lw = LOCATION_WORDS[localStorage.getItem("ss_lang") === "ta" ? "ta" : "en"];
  const missing = !contact ? "Pick who you met"
    : !isMobile(details.mobile) ? "Add a 10-digit mobile number to save"
    : details.email && !isEmail(details.email) ? "Fix the email or leave it empty"
    : dm.met == null ? "Choose if you met the decision maker"
    : dmPhoneBad(dm) ? "Fix the decision maker's mobile or leave it empty"
    : !temperature ? "Tap Cold, Warm or Hot" : !earlier && !loc.geo ? (loc.state === "finding" ? lw.finding : "Turn on location to save") : null;
  const latest = today[0];

  return (
    <div style={{ maxWidth: "480px", margin: "0 auto", display: "flex", flexDirection: "column", gap: "10px", fontFamily: "Inter, sans-serif", color: COLORS.ink }}>
      <header style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
        <h1 style={{ margin: 0, font: "600 24px Fraunces, Georgia, serif" }}>Log a visit</h1>
        <div role="status" style={{ display: "flex", alignItems: "center", gap: "6px", height: "32px", padding: "0 12px", borderRadius: "16px", background: online ? COLORS.cardBg : COLORS.ink, color: online ? COLORS.ledgerGreen : COLORS.textOnAccent, border: online ? `1px solid ${COLORS.border}` : "none", fontSize: "12px", fontWeight: 600 }}>
          {online ? "Online" : "No signal · saving on phone"}
        </div>
      </header>

      <section style={{ display: "flex", flexDirection: "column", gap: "6px" }}>
        <div style={label}>When was the visit?</div>
        <WhenPicker value={when} onChange={setWhen} />
      </section>

      <section style={{ display: "flex", flexDirection: "column", gap: "6px" }}>
        <div style={label}>Who did you meet?</div>
        {!contact && <CardScan onUse={applyCard} findShopByMobile={findShopByMobile} />}
        <ContactPicker selected={contact} onSelect={(c) => { pickContact(c); if (!c) setCardPhoto(null); }} />
        {contact && cardPhoto && (
          <div style={{ display: "flex", alignItems: "center", gap: "8px", fontSize: "12px", color: COLORS.inkSoft }}>
            <span style={{ flex: 1 }}>✓ Filled from the business card · card photo kept with this visit</span>
            <button type="button" onClick={() => setCardPhoto(null)} style={{ minHeight: "36px", padding: "0 10px", borderRadius: "8px", border: `1.5px solid ${COLORS.border}`, background: COLORS.cardBg, font: "600 12px Inter, sans-serif", cursor: "pointer" }}>Remove photo</button>
          </div>
        )}
        {contact && <ContactDetails value={details} onChange={setDetails} />}
      </section>

      <section style={{ display: "flex", flexDirection: "column", gap: "6px" }}>
        <div style={label}>Did you meet the person who decides? <span style={{ color: COLORS.correction }}>*</span></div>
        <DecisionMaker value={dm} onChange={setDm} followup={dm.met === false && (
          <div role="status" style={{ display: "flex", alignItems: "center", gap: "8px", minHeight: "44px", padding: "4px 4px 4px 10px", borderRadius: "10px", background: "#E8F0EC" }}>
            <span style={{ flex: 1, fontSize: "13px", fontWeight: 600, lineHeight: 1.35, color: COLORS.ledgerGreenDeep }}>
              {!dmWhen ? "Pick a time to get a reminder to meet them."
                : !contact ? `Pick who you met to set a reminder for ${fmtMeeting(dmWhen)}.`
                : dmMeeting ? (dmMeeting.calendar === "added" ? `Added to calendar: ${fmtMeeting(dmWhen)}` : `Follow-up set: ${fmtMeeting(dmWhen)}. It rings at that time.`)
                : `Remind me: meet ${dm.name.trim() || dm.role || "them"}, ${fmtMeeting(dmWhen)}`}
            </span>
            {dmWhen && contact && (
              <button type="button" onClick={dmMeeting ? async () => { await undoMeeting(dmMeeting.handle); setDmMeeting(null); } : addDmFollowup}
                style={{ flex: "none", height: "36px", padding: "0 12px", borderRadius: "8px", border: "none", background: dmMeeting ? COLORS.ink : COLORS.ledgerGreen, color: COLORS.textOnAccent, font: "600 13px Inter, sans-serif", cursor: "pointer" }}>
                {dmMeeting ? "Undo" : "Add"}
              </button>
            )}
          </div>
        )} />
      </section>

      <section style={{ display: "flex", flexDirection: "column", gap: "6px" }}>
        <div style={label}>How interested?</div>
        <TemperatureButtons value={temperature} onChange={setTemperature} />
      </section>

      <section style={{ display: "flex", flexDirection: "column", gap: "6px" }}>
        <div style={label}>Interested in</div>
        <ProductChips selected={products} onChange={setProducts} />
      </section>

      <section style={{ display: "flex", flexDirection: "column", gap: "6px" }}>
        <div style={label}>Photos (optional · up to 3 each)</div>
        <PhotoGroups value={photos} onChange={setPhotos} />
      </section>

      {!voice ? (
        <section style={{ display: "grid", gridTemplateColumns: "repeat(2, minmax(0, 1fr))", gap: "8px", alignItems: "start" }}>
          <VoiceNoteRecorder onRecorded={onRecorded} />
          <div style={{ height: "64px", borderRadius: "12px", border: `1.5px solid ${COLORS.border}`, background: COLORS.cardBg, display: "flex", alignItems: "center", justifyContent: "center", gap: "8px", padding: "0 8px", font: "600 14px Inter, sans-serif", textAlign: "center" }}>
            {loc.state === "on" ? "Location ✓" : loc.state === "finding" ? lw.finding : "Location off"}
          </div>
        </section>
      ) : (
        <section style={{ background: COLORS.cardBg, border: `1.5px solid ${COLORS.brass}`, borderRadius: "12px", padding: "10px 12px", display: "flex", flexDirection: "column", gap: "8px" }}>
          <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
            <audio src={voice.url} controls style={{ height: "40px", flex: 1, minWidth: 0 }} aria-label="Play voice note" />
            {tx?.state === "done" && tx.transcript !== tx.transcript_en && (
              <button type="button" onClick={() => { const next = !showTamil; setShowTamil(next); setNote(next ? tx.transcript : tx.transcript_en); }}
                style={{ height: "44px", padding: "0 10px", borderRadius: "10px", border: `1.5px solid ${COLORS.border}`, background: COLORS.parchment, font: showTamil ? "600 13px Inter, sans-serif" : "600 13px 'Noto Sans Tamil', sans-serif", cursor: "pointer" }}>
                {showTamil ? "English" : "தமிழ்"}
              </button>
            )}
            <button type="button" onClick={redo} style={{ height: "44px", padding: "0 10px", borderRadius: "10px", border: `1.5px solid ${COLORS.border}`, background: COLORS.parchment, font: "600 13px Inter, sans-serif", cursor: "pointer" }}>Redo</button>
          </div>
          <div style={{ fontSize: "12px", color: tx?.state === "failed" ? COLORS.correction : COLORS.inkSoft }}>
            {tx?.state === "working" && "Making the transcript…"}
            {tx?.state === "done" && `Voice note · ${voice.seconds}s · transcript below — tap to add notes`}
            {tx?.state === "later" && `Voice note · ${voice.seconds}s · no signal: the transcript is made after it sends. Type notes now if you like.`}
            {tx?.state === "failed" && `${tx.error}`}
          </div>
          <label style={{ display: "flex", flexDirection: "column" }}>
            <span style={{ position: "absolute", width: 1, height: 1, overflow: "hidden" }}>Notes about the customer</span>
            <textarea rows={3} value={note} onChange={(e) => setNote(e.target.value)} placeholder="Notes about the customer"
              style={{ resize: "none", border: `1px solid ${COLORS.border}`, borderRadius: "8px", background: "#FFFDF8", padding: "8px 10px", font: `400 14px/1.45 ${showTamil ? "'Noto Sans Tamil', " : ""}Inter, sans-serif`, color: COLORS.ink }} />
          </label>
          {tx?.state === "done" && tx.followup && (() => {
            const when = fmtMeeting(tx.followup);
            const past = Date.parse(tx.followup) <= Date.now();
            let text, color = COLORS.ledgerGreenDeep, action = null;
            if (meeting) {
              text = meeting.calendar === "added" ? `Added to calendar: ${when} · Meeting with ${contact?.name || "this shop"}`
                : meeting.calendar === "denied" ? `Follow-up set: ${when}. Calendar not allowed — allow Calendar for SoulvAI Sales in phone Settings to add meetings there.`
                : meeting.calendar === "failed" ? `Follow-up set: ${when}. Could not add it to the calendar on this phone.`
                : `Follow-up set: ${when}. It rings at that time.`;
              if (meeting.calendar === "denied" || meeting.calendar === "failed") color = COLORS.correction;
              action = { label: "Undo", onClick: undo, bg: COLORS.ink };
            } else if (past) {
              text = `Time in the note (${when}) has already passed`; color = COLORS.inkSoft;
            } else if (!contact) {
              text = `Meeting heard: ${when}. Pick who you met to add it.`; color = COLORS.inkSoft;
            } else {
              text = meetingUndone ? `Removed. Meeting heard: ${when}` : `Meeting heard: ${when}`;
              action = { label: isNative() ? "Add to calendar" : "Add follow-up", onClick: addFollowup, bg: COLORS.ledgerGreen };
            }
            return (
              <div role="status" style={{ display: "flex", alignItems: "center", gap: "8px", minHeight: "44px", padding: "4px 4px 4px 10px", borderRadius: "10px", background: "#E8F0EC" }}>
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke={COLORS.ledgerGreen} strokeWidth="2" aria-hidden="true" style={{ flex: "none" }}><rect x="3" y="5" width="18" height="16" rx="2" /><path d="M3 10h18M8 3v4M16 3v4" /></svg>
                <span style={{ flex: 1, fontSize: "13px", fontWeight: 600, lineHeight: 1.35, color }}>{text}</span>
                {action && (
                  <button type="button" onClick={action.onClick} style={{ flex: "none", height: "36px", padding: "0 12px", borderRadius: "8px", border: "none", background: action.bg, color: COLORS.textOnAccent, font: "600 13px Inter, sans-serif", cursor: "pointer" }}>{action.label}</button>
                )}
              </div>
            );
          })()}
        </section>
      )}

      {earlier && (
        <section role="status" style={{ display: "flex", gap: "10px", alignItems: "flex-start", padding: "10px 12px", borderRadius: "10px", background: "#FFF7E6", border: "1px solid #E2CDA4" }}>
          <span aria-hidden="true" style={{ flex: "none", width: "26px", height: "26px", borderRadius: "13px", background: "#7F5410", color: COLORS.textOnAccent, display: "flex", alignItems: "center", justifyContent: "center", fontSize: "13px" }}>⏱</span>
          <span style={{ fontSize: "13px", lineHeight: 1.45 }}><b>No location needed.</b> You're not at the shop now, so this visit is saved as <b>"Entered later"</b> for your owner.</span>
        </section>
      )}

      {!earlier && (loc.state === "denied" || loc.state === "unavailable") && (
        <section role="alert" style={{ background: "#FFF7E6", border: `1.5px solid ${COLORS.brass}`, borderRadius: "12px", padding: "12px 14px", display: "flex", flexDirection: "column", gap: "8px" }}>
          <div style={{ display: "flex", alignItems: "center", gap: "8px", fontSize: "15px", fontWeight: 700 }}>
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke={COLORS.ink} strokeWidth="2" aria-hidden="true"><path d="M12 21s-7-6.2-7-11a7 7 0 0114 0c0 4.8-7 11-7 11z" /><circle cx="12" cy="10" r="2.5" /></svg>
            {lw.title}
          </div>
          <div style={{ fontSize: "14px", lineHeight: 1.5 }}>{loc.state === "denied" ? lw.denied : lw.unavailable}</div>
          <button type="button" onClick={loc.retry} style={{ height: "48px", borderRadius: "10px", border: "none", background: COLORS.ledgerGreen, color: COLORS.textOnAccent, font: "700 15px Inter, 'Noto Sans Tamil', sans-serif", cursor: "pointer" }}>
            {loc.state === "denied" ? lw.button : lw.retry}
          </button>
          {loc.state === "denied" && <div style={{ fontSize: "12px", color: COLORS.inkSoft, lineHeight: 1.4 }}>{lw.settings}</div>}
        </section>
      )}

      <button type="button" onClick={save} disabled={!!missing}
        style={{ height: "56px", borderRadius: "14px", border: "none", background: missing ? COLORS.border : COLORS.ledgerGreen, color: missing ? COLORS.ink : COLORS.textOnAccent, font: "700 17px Inter, sans-serif", cursor: missing ? "not-allowed" : "pointer" }}>
        {missing || (earlier ? `Save visit for ${dayLabel(when.daysAgo)}` : "Save visit")}
      </button>
      {message && <div role="status" style={{ fontSize: "13px", color: COLORS.ledgerGreen, fontWeight: 600 }}>{message}</div>}

      <section style={{ display: "flex", flexDirection: "column", gap: "6px" }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline" }}>
          <div style={label}>Today · {today.length} visit{today.length === 1 ? "" : "s"}</div>
          <div style={{ fontSize: "12px", color: COLORS.inkSoft }}>✓ on phone · ✓✓ sent</div>
        </div>
        {latest && (
          <div style={{ display: "flex", alignItems: "center", gap: "10px", height: "44px", padding: "0 12px", borderRadius: "10px", background: COLORS.cardBg, border: `1px solid ${COLORS.border}` }}>
            <span style={{ font: "500 13px 'IBM Plex Mono', monospace", color: COLORS.inkSoft, width: "44px" }}>
              {new Date(latest.created_at).toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit", hour12: false })}
            </span>
            <span style={{ flex: 1, fontSize: "14px", fontWeight: 600, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{latest.label}</span>
            <span style={{ fontSize: "13px", fontWeight: 700, color: latest.status === "sent" ? COLORS.ledgerGreen : COLORS.inkSoft }}
              aria-label={latest.status === "sent" ? "Sent to office" : "Saved on phone, sends when signal returns"}>
              {latest.status === "sent" ? "✓✓" : "✓"}
            </span>
          </div>
        )}
      </section>
    </div>
  );
}
