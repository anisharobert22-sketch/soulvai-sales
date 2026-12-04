import { useEffect, useRef, useState } from "react";
import { api } from "../lib/api.js";
import { COLORS } from "../constants/theme.js";
import { isEmail, isMobile, normalizeMobile, shrinkPhoto } from "../lib/photos.js";

// The parts of "Log a visit" added in Dec 2026: the shop's contact details
// (mobile required, email optional), whether the decision maker was met,
// and photos of the name board and the software the shop uses today.
// Also the photo strip + full-size viewer used by the owner view.

const mono = "'IBM Plex Mono', monospace";
const field = { height: "44px", border: `1.5px solid ${COLORS.border}`, borderRadius: "10px", background: "#FFFDF8", padding: "0 12px", font: "500 15px Inter, sans-serif", color: COLORS.ink, width: "100%", boxSizing: "border-box" };
const lab = { display: "flex", flexDirection: "column", gap: "4px", fontSize: "13px", fontWeight: 600 };
const hint = { fontWeight: 400, color: COLORS.inkSoft };
const boxStyle = { background: COLORS.cardBg, border: `1px solid ${COLORS.border}`, borderRadius: "12px", padding: "12px", display: "flex", flexDirection: "column", gap: "10px" };
const chip = (on) => ({ minHeight: "40px", padding: "0 14px", borderRadius: "20px", border: `1.5px solid ${on ? COLORS.ledgerGreen : COLORS.border}`, background: on ? COLORS.ledgerGreen : COLORS.cardBg, color: on ? COLORS.textOnAccent : COLORS.ink, font: "600 14px Inter, sans-serif", cursor: "pointer" });

export function mobileMessage(d) {
  if (isMobile(d)) return { text: "✓ Mobile number looks right", color: COLORS.ledgerGreen };
  if (!d) return { text: "Needed to save the visit. +91 and spaces are added for you.", color: COLORS.inkSoft };
  if (d.length < 10) return { text: `! ${10 - d.length} more digit${10 - d.length === 1 ? "" : "s"} needed`, color: COLORS.correction };
  return { text: "! Indian mobile numbers start with 6, 7, 8 or 9", color: COLORS.correction };
}

// value: { person, mobile, email }
export function ContactDetails({ value, onChange }) {
  const m = mobileMessage(value.mobile);
  const mailBad = !!value.email && !isEmail(value.email);
  const set = (k) => (e) => onChange({ ...value, [k]: k === "mobile" ? normalizeMobile(e.target.value) : e.target.value });
  return (
    <div style={boxStyle}>
      <label style={lab}>Contact person
        <input value={value.person} onChange={set("person")} autoComplete="name" placeholder="Who you spoke to" style={field} />
      </label>
      <div style={lab}>
        <label htmlFor="visit-mobile">Mobile number <span style={{ color: COLORS.correction }}>*</span> <span style={hint}>10 digits</span></label>
        <div style={{ display: "flex", alignItems: "center", height: "44px", border: `1.5px solid ${isMobile(value.mobile) ? COLORS.ledgerGreen : value.mobile ? COLORS.correction : COLORS.border}`, borderRadius: "10px", background: "#FFFDF8", overflow: "hidden" }}>
          <span aria-hidden="true" style={{ padding: "0 10px", height: "100%", display: "flex", alignItems: "center", background: COLORS.parchment, font: `500 15px ${mono}`, color: COLORS.inkSoft }}>+91</span>
          <input id="visit-mobile" type="tel" inputMode="numeric" autoComplete="tel-national" value={value.mobile} onChange={set("mobile")}
            aria-invalid={!!value.mobile && !isMobile(value.mobile)} aria-describedby="visit-mobile-help"
            style={{ flex: 1, minWidth: 0, height: "100%", border: "none", background: "transparent", padding: "0 10px", font: `500 16px ${mono}`, letterSpacing: ".04em", outline: "none", color: COLORS.ink }} />
          <span style={{ padding: "0 10px", font: `500 12px ${mono}`, color: COLORS.inkSoft }}>{value.mobile.length}/10</span>
        </div>
        <span id="visit-mobile-help" role="status" style={{ fontSize: "12px", fontWeight: 600, color: m.color }}>{m.text}</span>
      </div>
      <div style={lab}>
        <label htmlFor="visit-email">Email <span style={hint}>(optional)</span></label>
        <input id="visit-email" type="email" inputMode="email" autoComplete="email" value={value.email} onChange={set("email")} placeholder="name@shop.com"
          aria-invalid={mailBad} style={{ ...field, borderColor: mailBad ? COLORS.correction : COLORS.border }} />
        {mailBad && <span style={{ fontSize: "12px", fontWeight: 600, color: COLORS.correction }}>! This email looks incomplete — check it, or leave it empty.</span>}
      </div>
    </div>
  );
}

const ROLES = ["Owner", "Partner", "Manager", "Accountant"];
function at(daysAhead, h, m = 0) { const d = new Date(); d.setDate(d.getDate() + daysAhead); d.setHours(h, m, 0, 0); return d; }
function localInput(d) { const p = (n) => String(n).padStart(2, "0"); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`; }

// value: { met: null | true | false, name, role, phone, when: null | "evening" | "tomorrow" | "pick", pickAt }
export function dmMeetAt(v) {
  if (v.met !== false) return null;
  if (v.when === "evening") return at(0, 18).toISOString();
  if (v.when === "tomorrow") return at(1, 11).toISOString();
  if (v.when === "pick" && v.pickAt && !Number.isNaN(Date.parse(v.pickAt))) return new Date(v.pickAt).toISOString();
  return null;
}
export const dmPhoneBad = (v) => v.met === false && !!v.phone && !isMobile(v.phone);

export function DecisionMaker({ value, onChange, followup }) {
  const set = (patch) => onChange({ ...value, ...patch });
  const eveningOk = new Date().getHours() < 17;
  const opt = (on, yes) => ({ minHeight: "56px", padding: "6px 10px", borderRadius: "12px", border: on ? `2px solid ${COLORS.ink}` : `1.5px solid ${COLORS.border}`, background: on ? (yes ? COLORS.ledgerGreen : "#7F5410") : COLORS.cardBg, color: on ? COLORS.textOnAccent : COLORS.ink, font: "700 14px Inter, sans-serif", cursor: "pointer", display: "flex", alignItems: "center", justifyContent: "center", gap: "6px", textAlign: "center" });
  const times = [eveningOk && ["evening", "Today evening"], ["tomorrow", "Tomorrow 11 am"], ["pick", "Pick date & time"]].filter(Boolean);
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "8px" }}>
      <div role="group" aria-label="Did you meet the person who decides?" style={{ display: "grid", gridTemplateColumns: "repeat(2, minmax(0, 1fr))", gap: "8px" }}>
        <button type="button" aria-pressed={value.met === true} onClick={() => set({ met: true })} style={opt(value.met === true, true)}><span aria-hidden="true">✓</span>Met the decision maker</button>
        <button type="button" aria-pressed={value.met === false} onClick={() => set({ met: false })} style={opt(value.met === false, false)}><span aria-hidden="true">!</span>Decision maker not available</button>
      </div>
      {value.met === false && (
        <div style={{ ...boxStyle, border: `1.5px solid ${COLORS.brass}` }}>
          <div style={{ fontSize: "13px", color: COLORS.inkSoft, lineHeight: 1.4 }}>Who decides here? We'll remind you to meet them.</div>
          <label style={lab}>Their name
            <input value={value.name} onChange={(e) => set({ name: e.target.value })} style={field} />
          </label>
          <div style={lab}>
            <label htmlFor="dm-mobile">Their mobile <span style={hint}>(optional · 10 digits if given)</span></label>
            <input id="dm-mobile" type="tel" inputMode="numeric" value={value.phone} onChange={(e) => set({ phone: normalizeMobile(e.target.value) })} placeholder="10-digit mobile"
              aria-invalid={dmPhoneBad(value)} style={{ ...field, fontFamily: mono, borderColor: dmPhoneBad(value) ? COLORS.correction : COLORS.border }} />
            {dmPhoneBad(value) && <span style={{ fontSize: "12px", fontWeight: 600, color: COLORS.correction }}>{mobileMessage(value.phone).text}</span>}
          </div>
          <div style={lab}>
            <span>Who they are</span>
            <div role="group" aria-label="Who they are" style={{ display: "flex", flexWrap: "wrap", gap: "6px" }}>
              {ROLES.map((r) => <button key={r} type="button" aria-pressed={value.role === r} onClick={() => set({ role: value.role === r ? null : r })} style={chip(value.role === r)}>{value.role === r ? "✓ " : ""}{r}</button>)}
            </div>
          </div>
          <div style={lab}>
            <span>Best time to meet</span>
            <div role="group" aria-label="Best time to meet" style={{ display: "flex", flexWrap: "wrap", gap: "6px" }}>
              {times.map(([id, l]) => <button key={id} type="button" aria-pressed={value.when === id} onClick={() => set({ when: value.when === id ? null : id })} style={{ ...chip(value.when === id), borderRadius: "10px" }}>{value.when === id ? "✓ " : ""}{l}</button>)}
            </div>
            {value.when === "pick" && (
              <input type="datetime-local" aria-label="Date and time to meet" min={localInput(new Date())} value={value.pickAt || ""} onChange={(e) => set({ pickAt: e.target.value })} style={{ ...field, marginTop: "4px" }} />
            )}
          </div>
          {followup}
        </div>
      )}
    </div>
  );
}

// value: { board: [{ blob, url }], software: [...] }
const KINDS = [["board", "Shop name board"], ["software", "Their current software"]];
const VIEW_KINDS = [["card", "Business card"], ...KINDS];
export function PhotoGroups({ value, onChange }) {
  const [sheet, setSheet] = useState(null);
  const [error, setError] = useState("");
  const cam = useRef(null);
  const gal = useRef(null);

  async function take(e) {
    const files = [...(e.target.files || [])];
    e.target.value = "";
    const kind = sheet;
    setSheet(null);
    if (!files.length || !kind) return;
    setError("");
    const room = 3 - value[kind].length;
    try {
      const shots = [];
      for (const f of files.slice(0, room)) { const blob = await shrinkPhoto(f); shots.push({ blob, url: URL.createObjectURL(blob) }); }
      onChange({ ...value, [kind]: [...value[kind], ...shots] });
      if (files.length > room) setError(`Only 3 photos of each kind — ${files.length - room} left out.`);
    } catch (err) { setError(err.message || "Could not read this photo"); }
  }
  function remove(kind, i) {
    URL.revokeObjectURL(value[kind][i].url);
    onChange({ ...value, [kind]: value[kind].filter((_, j) => j !== i) });
  }

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "10px" }}>
      {KINDS.map(([kind, title]) => (
        <div key={kind} style={{ display: "flex", flexDirection: "column", gap: "6px" }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline" }}>
            <span style={{ fontSize: "14px", fontWeight: 700 }}>{title}</span>
            <span style={{ font: `500 12px ${mono}`, color: COLORS.inkSoft }}>{value[kind].length}/3</span>
          </div>
          <div style={{ display: "flex", gap: "8px", flexWrap: "wrap" }}>
            {value[kind].map((p, i) => (
              <div key={p.url} style={{ position: "relative", width: "80px", height: "80px", borderRadius: "10px", overflow: "hidden", border: `1px solid ${COLORS.border}` }}>
                <img src={p.url} alt={`${title} photo ${i + 1}`} style={{ width: "100%", height: "100%", objectFit: "cover" }} />
                <button type="button" onClick={() => remove(kind, i)} aria-label={`Remove ${title.toLowerCase()} photo ${i + 1}`}
                  style={{ position: "absolute", top: 0, right: 0, width: "32px", height: "32px", border: "none", borderRadius: "0 0 0 8px", background: "rgba(42,36,28,.8)", color: COLORS.textOnAccent, fontSize: "16px", cursor: "pointer" }}>×</button>
              </div>
            ))}
            {value[kind].length < 3 && (
              <button type="button" onClick={() => setSheet(kind)} aria-label={`Add ${title.toLowerCase()} photo`}
                style={{ width: "80px", height: "80px", borderRadius: "10px", border: `1.5px dashed ${COLORS.brass}`, background: COLORS.cardBg, display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", gap: "4px", font: "600 12px Inter, sans-serif", color: COLORS.ink, cursor: "pointer" }}>
                <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke={COLORS.ink} strokeWidth="2" strokeLinejoin="round" aria-hidden="true"><path d="M4 8h3l2-3h6l2 3h3v11H4z" /><circle cx="12" cy="13" r="3.5" /></svg>
                Add photo
              </button>
            )}
          </div>
        </div>
      ))}
      {error && <div role="alert" style={{ fontSize: "12px", fontWeight: 600, color: COLORS.correction }}>{error}</div>}
      <div style={{ fontSize: "12px", color: COLORS.inkSoft }}>Photos are saved on the phone and sent with the visit, even without signal.</div>
      <input ref={cam} type="file" accept="image/*" capture="environment" onChange={take} hidden />
      <input ref={gal} type="file" accept="image/*" multiple onChange={take} hidden />
      {sheet && (
        <div role="dialog" aria-modal="true" aria-label={KINDS.find((k) => k[0] === sheet)[1] + " photo"} onClick={() => setSheet(null)}
          style={{ position: "fixed", inset: 0, zIndex: 1000, background: "rgba(42,36,28,.4)", display: "flex", alignItems: "flex-end" }}>
          <div onClick={(e) => e.stopPropagation()} style={{ width: "100%", maxWidth: "480px", margin: "0 auto", background: COLORS.cardBg, borderRadius: "16px 16px 0 0", padding: "16px 20px calc(20px + var(--safe-bottom, 0px))", display: "flex", flexDirection: "column", gap: "10px", boxSizing: "border-box" }}>
            <div style={{ font: "600 18px Fraunces, Georgia, serif" }}>{KINDS.find((k) => k[0] === sheet)[1]} photo</div>
            <button type="button" onClick={() => cam.current.click()} style={{ height: "52px", borderRadius: "12px", border: "none", background: COLORS.ledgerGreen, color: COLORS.textOnAccent, font: "700 15px Inter, sans-serif", cursor: "pointer" }}>Take a photo</button>
            <button type="button" onClick={() => gal.current.click()} style={{ height: "52px", borderRadius: "12px", border: `1.5px solid ${COLORS.border}`, background: COLORS.parchment, color: COLORS.ink, font: "700 15px Inter, sans-serif", cursor: "pointer" }}>Choose from gallery</button>
            <button type="button" onClick={() => setSheet(null)} style={{ height: "44px", border: "none", background: "transparent", color: COLORS.inkSoft, font: "600 14px Inter, sans-serif", cursor: "pointer" }}>Cancel</button>
          </div>
        </div>
      )}
    </div>
  );
}

// Owner view: a visit's photos by kind; tap one for full size.
export function PhotoStrip({ photos }) {
  const [big, setBig] = useState(null);
  useEffect(() => {
    if (!big) return;
    const onKey = (e) => { if (e.key === "Escape") { e.stopImmediatePropagation(); setBig(null); } };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [big]);
  if (!photos?.length) return null;
  const src = (p) => `${api.API_BASE}${p.url}`;
  return (
    <>
      {VIEW_KINDS.map(([kind, title]) => {
        const list = photos.filter((p) => p.kind === kind);
        if (!list.length) return null;
        return (
          <div key={kind} style={{ display: "flex", flexDirection: "column", gap: "6px" }}>
            <span style={{ fontSize: "13px", fontWeight: 700 }}>{title} · {list.length}</span>
            <div style={{ display: "flex", gap: "8px", flexWrap: "wrap" }}>
              {list.map((p, i) => (
                <button key={p.url} type="button" className="drill" onClick={() => setBig({ ...p, title, i })} aria-label={`${title} photo ${i + 1}, open large`}
                  style={{ width: "120px", height: "90px", padding: 0, borderRadius: "10px", border: `1.5px solid ${COLORS.border}`, overflow: "hidden", background: COLORS.parchment }}>
                  <img src={src(p)} alt="" loading="lazy" style={{ width: "100%", height: "100%", objectFit: "cover", display: "block" }} />
                </button>
              ))}
            </div>
          </div>
        );
      })}
      {big && (
        <div role="dialog" aria-modal="true" aria-label={`${big.title} photo ${big.i + 1}`} onClick={() => setBig(null)}
          style={{ position: "fixed", inset: 0, zIndex: 2000, background: "rgba(20,17,13,.9)", display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", gap: "12px", padding: "16px", boxSizing: "border-box" }}>
          <img src={src(big)} alt={`${big.title} photo ${big.i + 1}`} onClick={(e) => e.stopPropagation()} style={{ maxWidth: "100%", maxHeight: "calc(100% - 72px)", objectFit: "contain", borderRadius: "8px" }} />
          <div style={{ display: "flex", gap: "10px" }} onClick={(e) => e.stopPropagation()}>
            <a href={src(big)} download target="_blank" rel="noopener" style={{ height: "44px", padding: "0 16px", borderRadius: "10px", border: `1.5px solid ${COLORS.textOnAccent}`, color: COLORS.textOnAccent, font: "600 14px Inter, sans-serif", display: "flex", alignItems: "center", textDecoration: "none" }}>Download photo</a>
            <button type="button" autoFocus onClick={() => setBig(null)} style={{ height: "44px", padding: "0 16px", borderRadius: "10px", border: "none", background: COLORS.textOnAccent, color: COLORS.ink, font: "600 14px Inter, sans-serif", cursor: "pointer" }}>Close</button>
          </div>
        </div>
      )}
    </>
  );
}

export function dmLine(v) {
  if (v.dm_met === true) return { text: "✓ Met the decision maker", tone: "ok" };
  if (v.dm_met !== false) return null;
  const who = v.dm_name ? `${v.dm_name}${v.dm_role ? ` (${v.dm_role})` : ""}` : v.dm_role || "Not named";
  const when = v.dm_meet_at ? new Date(v.dm_meet_at).toLocaleString("en-IN", { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", hour12: false }) : null;
  return { text: `Decision maker not available. ${who} decides${v.dm_phone ? ` · ${v.dm_phone}` : ""}${when ? ` · meet ${when}` : ""}`, tone: "warn" };
}
