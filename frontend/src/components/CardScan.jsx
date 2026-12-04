import { useEffect, useRef, useState } from "react";
import { COLORS } from "../constants/theme.js";
import { readCard } from "../lib/cardScan.js";
import { isEmail, isMobile, normalizeMobile } from "../lib/photos.js";

// "Scan business card" on Log a visit. The salesperson photographs the card;
// mobile and email are filled as read (they have a fixed shape), the shop and
// the person's name are a best guess, marked ◆ to check. One tap uses them:
// the shop is matched by mobile number, or added as a new shop.

const mono = "'IBM Plex Mono', monospace";
const field = { height: "44px", borderRadius: "10px", padding: "0 12px", font: "500 15px Inter, sans-serif", color: COLORS.ink, width: "100%", boxSizing: "border-box" };
const SURE = { tag: "✓ from card", color: COLORS.ledgerGreen, border: COLORS.ledgerGreen, bg: "#FFFDF8" };
const CHECK = { tag: "◆ check — best guess", color: "#7F5410", border: COLORS.brass, bg: "#FFF7E6" };
const NONE = { tag: "not on card", color: COLORS.inkSoft, border: COLORS.border, bg: "#FFFDF8" };

export default function CardScan({ onUse, findShopByMobile }) {
  const [state, setState] = useState({ step: "idle" }); // idle | reading | review | failed
  const [vals, setVals] = useState(null);
  const cam = useRef(null);
  const photoUrl = useRef(null);
  useEffect(() => () => photoUrl.current && URL.revokeObjectURL(photoUrl.current), []);

  async function onPhoto(e) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    setState({ step: "reading" });
    try {
      const { fields, photo, via } = await readCard(file);
      if (photoUrl.current) URL.revokeObjectURL(photoUrl.current);
      photoUrl.current = URL.createObjectURL(photo);
      const url = photoUrl.current;
      const v = { company: fields.company || "", person: fields.person || "", mobile: fields.mobile || "", email: fields.email || "" };
      const match = v.mobile ? await findShopByMobile(v.mobile) : null;
      setVals(v);
      setState({ step: "review", fields, photo, url, via, match, from: { ...v } });
    } catch (err) {
      setState({ step: "failed", message: err.message });
    }
  }

  function tagFor(k) {
    const s = state;
    if (!s.from?.[k]) return NONE;
    if (vals[k] !== s.from[k]) return { tag: "edited", color: COLORS.inkSoft, border: COLORS.border, bg: "#FFFDF8" };
    return k === "mobile" || k === "email" ? SURE : CHECK;
  }
  const set = (k) => (e) => setVals({ ...vals, [k]: k === "mobile" ? normalizeMobile(e.target.value) : e.target.value });
  const pickAlt = (a) => setVals({ ...vals, [a.kind === "mobile" ? "mobile" : "email"]: a.value });

  const scanButton = (
    <button type="button" onClick={() => cam.current.click()}
      style={{ minHeight: "64px", borderRadius: "12px", border: `1.5px solid ${COLORS.ledgerGreen}`, background: COLORS.cardBg, display: "flex", alignItems: "center", gap: "12px", padding: "0 14px", textAlign: "left", color: COLORS.ink, cursor: "pointer", width: "100%" }}>
      <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke={COLORS.ledgerGreen} strokeWidth="2" strokeLinejoin="round" aria-hidden="true"><rect x="3" y="6" width="18" height="12" rx="2" /><path d="M7 10h6M7 13h4" /><circle cx="17" cy="12" r="1.5" /></svg>
      <span style={{ display: "flex", flexDirection: "column" }}>
        <b style={{ fontSize: "15px" }}>Scan business card</b>
        <span style={{ fontSize: "12px", color: COLORS.inkSoft }}>Fills shop, person, mobile and email</span>
      </span>
    </button>
  );
  const input = <input ref={cam} type="file" accept="image/*" capture="environment" onChange={onPhoto} hidden />;

  if (state.step === "idle") return <>{scanButton}{input}</>;
  if (state.step === "reading") return (
    <div role="status" style={{ minHeight: "64px", borderRadius: "12px", background: COLORS.ink, color: COLORS.textOnAccent, display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", gap: "2px" }}>
      <b style={{ font: "600 16px Fraunces, Georgia, serif" }}>Reading the card…</b>
      <span style={{ fontSize: "12px", color: "#E8DCC3" }}>Hold on — this takes a few seconds</span>
    </div>
  );
  if (state.step === "failed") return (
    <div role="alert" style={{ background: "#FFF7E6", border: `1.5px solid ${COLORS.brass}`, borderRadius: "12px", padding: "12px 14px", display: "flex", flexDirection: "column", gap: "8px" }}>
      <b style={{ fontSize: "15px" }}>{state.message}</b>
      <span style={{ fontSize: "14px", lineHeight: 1.45 }}>Hold the phone flat over the card, in good light without glare, and try again — or type the details below.</span>
      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "8px" }}>
        <button type="button" onClick={() => cam.current.click()} style={{ height: "44px", borderRadius: "10px", border: "none", background: COLORS.ledgerGreen, color: COLORS.textOnAccent, font: "700 14px Inter, sans-serif", cursor: "pointer" }}>Try again</button>
        <button type="button" onClick={() => setState({ step: "idle" })} style={{ height: "44px", borderRadius: "10px", border: `1.5px solid ${COLORS.border}`, background: COLORS.parchment, color: COLORS.ink, font: "700 14px Inter, sans-serif", cursor: "pointer" }}>Type instead</button>
      </div>
      {input}
    </div>
  );

  // review
  const s = state;
  const mobileOk = isMobile(vals.mobile);
  const mailBad = !!vals.email && !isEmail(vals.email);
  const needsShop = !s.match && !vals.company.trim();
  const blocked = !mobileOk || mailBad || needsShop;
  const rows = [
    ["company", "Shop / company", s.match ? null : "text"],
    ["person", "Contact person", "text"],
    ["mobile", "Mobile number *", "tel"],
    ["email", "Email", "email"],
  ];
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "10px" }}>
      <div role="status" style={{ display: "flex", alignItems: "center", gap: "10px", padding: "10px 12px", borderRadius: "10px", background: "#E8F0EC", border: "1px solid #C9DDD2" }}>
        <img src={s.url} alt="The business card" style={{ width: "64px", height: "40px", objectFit: "cover", borderRadius: "4px", border: `1px solid ${COLORS.border}`, background: "#fff" }} />
        <span style={{ flex: 1, fontSize: "13px", fontWeight: 600, color: COLORS.ledgerGreenDeep, lineHeight: 1.35 }}>
          Read from the card. Please check the fields marked <span style={{ color: "#7F5410" }}>◆</span>.
        </span>
        <button type="button" onClick={() => cam.current.click()} style={{ height: "36px", padding: "0 10px", borderRadius: "8px", border: `1.5px solid ${COLORS.border}`, background: COLORS.cardBg, font: "600 13px Inter, sans-serif", cursor: "pointer" }}>Rescan</button>
      </div>
      <div style={{ background: COLORS.cardBg, border: `1px solid ${COLORS.border}`, borderRadius: "12px", padding: "12px", display: "flex", flexDirection: "column", gap: "10px" }}>
        {s.match && (
          <div style={{ fontSize: "13px", lineHeight: 1.4, padding: "8px 10px", borderRadius: "8px", background: "#E8F0EC", color: COLORS.ledgerGreenDeep, fontWeight: 600 }}>
            ✓ Already in your shops: {s.match.name}. This visit will be for that shop.
          </div>
        )}
        {rows.filter((r) => r[2]).map(([k, label, type]) => {
          const t = tagFor(k);
          const bad = (k === "mobile" && vals.mobile && !mobileOk) || (k === "email" && mailBad);
          return (
            <label key={k} style={{ display: "flex", flexDirection: "column", gap: "4px", fontSize: "13px", fontWeight: 600 }}>
              <span>{label} <span style={{ fontWeight: 400, color: bad ? COLORS.correction : t.color }}>{bad ? (k === "mobile" ? "! needs 10 digits starting 6–9" : "! looks incomplete") : t.tag}</span></span>
              <input type={type} inputMode={k === "mobile" ? "numeric" : undefined} value={vals[k]} onChange={set(k)}
                aria-invalid={!!bad} style={{ ...field, border: `1.5px solid ${bad ? COLORS.correction : t.border}`, background: t.bg, fontFamily: k === "mobile" ? mono : "Inter, sans-serif" }} />
            </label>
          );
        })}
        {s.fields.alternates.length > 0 && (
          <div style={{ display: "flex", flexDirection: "column", gap: "6px" }}>
            <span style={{ fontSize: "12px", color: COLORS.inkSoft }}>Also on the card{s.fields.alternates.some((a) => a.kind === "mobile" || a.kind === "email") ? " — tap to use instead" : ""}:</span>
            <div style={{ display: "flex", flexWrap: "wrap", gap: "6px" }}>
              {s.fields.alternates.map((a) => (a.kind === "mobile" || a.kind === "email")
                ? <button key={a.kind + a.value} type="button" onClick={() => pickAlt(a)} style={{ minHeight: "36px", padding: "0 10px", borderRadius: "8px", border: `1.5px solid ${COLORS.border}`, background: COLORS.parchment, font: `600 13px ${a.kind === "mobile" ? mono : "Inter, sans-serif"}`, cursor: "pointer" }}>{a.value}</button>
                : <span key={a.kind + a.value} style={{ minHeight: "36px", padding: "0 10px", borderRadius: "8px", background: COLORS.parchment, fontSize: "13px", display: "flex", alignItems: "center" }}>{a.value}</span>)}
            </div>
          </div>
        )}
        <button type="button" disabled={blocked}
          onClick={() => onUse({ ...vals, company: vals.company.trim(), person: vals.person.trim(), email: vals.email.trim(), match: s.match, photo: s.photo })}
          style={{ height: "52px", borderRadius: "12px", border: "none", background: blocked ? COLORS.border : COLORS.ledgerGreen, color: blocked ? COLORS.ink : COLORS.textOnAccent, font: "700 15px Inter, sans-serif", cursor: blocked ? "not-allowed" : "pointer" }}>
          {needsShop ? "Add the shop name to continue" : !mobileOk ? "Add a 10-digit mobile number" : mailBad ? "Fix the email or clear it" : "Use these details"}
        </button>
        <button type="button" onClick={() => setState({ step: "idle" })} style={{ height: "40px", border: "none", background: "transparent", color: COLORS.inkSoft, font: "600 13px Inter, sans-serif", cursor: "pointer" }}>Don't use the card</button>
      </div>
      <div style={{ fontSize: "12px", color: COLORS.inkSoft }}>The card photo is kept with this visit.</div>
      {input}
    </div>
  );
}
