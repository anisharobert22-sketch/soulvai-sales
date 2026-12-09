import { useEffect, useRef, useState } from "react";
import { api } from "../lib/api.js";
import { COLORS, STAGE_LABELS, TEMPERATURE_STYLE } from "../constants/theme.js";
import TempMark from "./TempMark.jsx";
import { PhotoStrip, dmLine } from "./VisitExtras.jsx";

// What opens when a number is tapped: the list of records behind it, and
// from any record the full visit plus the shop's whole history.
// Laptop: a panel from the right (the numbers stay visible behind it).
// Phone: full screen with Back.

const mono = "'IBM Plex Mono', monospace";
const dayHm = (iso) => (iso ? new Date(iso).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", hour12: false }) : "—");
const rupees = (n) => `₹${Number(n || 0).toLocaleString("en-IN")}`;
const tempLabel = (t) => (t ? TEMPERATURE_STYLE[t]?.label : "");

function downloadCsv(name, rows) {
  const esc = (x) => `"${String(x ?? "").replace(/"/g, '""')}"`;
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob(["﻿" + rows.map((r) => r.map(esc).join(",")).join("\r\n")], { type: "text/csv;charset=utf-8" }));
  a.download = name; a.click(); URL.revokeObjectURL(a.href);
}

// "⏱ Entered later · 2 days after": a visit typed in on a later day.
export function laterText(v) {
  if (!v.entered_later) return null;
  const visitDay = new Date(v.captured_at); visitDay.setHours(0, 0, 0, 0);
  const enteredDay = new Date(v.created_at || Date.now()); enteredDay.setHours(0, 0, 0, 0);
  const n = Math.max(1, Math.round((enteredDay - visitDay) / 86400000));
  return `⏱ Entered later · ${n} day${n === 1 ? "" : "s"} after`;
}

function locationLine(v) {
  if (v.entered_later) return { text: `${laterText(v)} · no location (not at the shop when entered)`, color: "#7F5410" };
  if (v.location === "far") return { text: `! Location is ${v.far_km} km from this shop's earlier visits — worth a call`, color: COLORS.correction };
  if (v.location === "ok") return { text: "✓ Location matches this shop's earlier visits", color: COLORS.ledgerGreen };
  if (v.location === "first") return { text: "First located visit to this shop", color: COLORS.inkSoft };
  if (v.location === "none" || v.geo_lat == null) return { text: "No location on this visit", color: COLORS.inkSoft };
  return null;
}

function rowView(type, r) {
  if (type === "visits") return {
    when: dayHm(r.captured_at), shop: r.contact_name, who: r.user_name,
    extra: [tempLabel(r.temperature), r.first_visit ? "first visit" : null, laterText(r), r.dm_met === false ? `! decision maker not met${r.dm_name || r.dm_role ? ` (${[r.dm_name, r.dm_role].filter(Boolean).join(", ")})` : ""}` : null,
      r.photos?.length ? `${r.photos.length} photo${r.photos.length > 1 ? "s" : ""}` : null, r.location === "far" ? `! ${r.far_km} km from earlier visits` : null, r.location === "none" ? "no location" : null].filter(Boolean).join(" · "),
  };
  if (type === "followups") return {
    when: dayHm(r.completed_at || r.snoozed_until || r.due_at), shop: r.contact_name || "No shop linked", who: r.user_name,
    extra: [r.completed_at ? "done" : Date.parse(r.due_at) < Date.now() ? "late" : "due", r.note].filter(Boolean).join(" · "),
  };
  return {
    when: r.stage === "closed_won" || r.stage === "closed_lost" ? dayHm(r.updated_at) : `${r.idle_days ?? 0} d idle`,
    shop: r.contact_name, who: r.user_name || "Nobody assigned",
    extra: [STAGE_LABELS[r.stage], tempLabel(r.temperature), r.value ? rupees(r.value) : null, r.objection_reason ? `"${r.objection_reason}"` : null].filter(Boolean).join(" · "),
  };
}

const WHEN_TITLE = { visits: "When", followups: "Due / done", leads: "Idle / closed" };

export default function DetailPanel({ request, range, isPhone, onClose }) {
  const [list, setList] = useState(null); // { type, rows }
  const [error, setError] = useState("");
  const [open, setOpen] = useState(null); // a row
  const [history, setHistory] = useState(null);
  const heading = useRef(null);

  useEffect(() => {
    setList(null); setOpen(null); setError("");
    api.getReportDetails({ kind: request.kind, stage: request.stage, reason: request.reason, user_id: request.user_id, from: range.from, to: range.to })
      .then(setList).catch((e) => setError(e.message));
  }, [request, range]);

  useEffect(() => {
    setHistory(null);
    if (open?.contact_id) api.getShopHistory(open.contact_id).then(setHistory).catch(() => setHistory({ error: true }));
  }, [open]);

  useEffect(() => { heading.current?.focus(); }, [open, list]);
  useEffect(() => {
    const onKey = (e) => { if (e.key === "Escape") (open ? setOpen(null) : onClose()); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  function download() {
    const head = list.type === "visits"
      ? ["When", "Shop", "Contact person", "Phone", "Email", "Salesperson", "Decision maker met", "Decision maker", "Meet them at", "Photos", "Interest", "Products", "Notes", "Transcript (English)", "Latitude", "Longitude", "Location check"]
      : list.type === "followups" ? ["Due", "Done", "Shop", "Phone", "Salesperson", "Note"]
      : ["Shop", "Phone", "Salesperson", "Stage", "Interest", "Value", "Days idle", "Last change", "Lost reason"];
    const body = list.rows.map((r) => list.type === "visits"
      ? [dayHm(r.captured_at), r.contact_name, r.contact_person, r.contact_phone, r.contact_email, r.user_name,
        r.dm_met === true ? "Yes" : r.dm_met === false ? "No" : "", [r.dm_name, r.dm_role, r.dm_phone].filter(Boolean).join(", "), r.dm_meet_at ? dayHm(r.dm_meet_at) : "",
        (r.photos || []).map((ph) => `${api.API_BASE}${ph.url}`).join(" "), tempLabel(r.temperature), (r.products || []).join("; "), r.note, r.transcript_en || r.transcript, r.geo_lat, r.geo_lng, locationLine(r)?.text]
      : list.type === "followups" ? [dayHm(r.due_at), r.completed_at ? dayHm(r.completed_at) : "", r.contact_name, r.contact_phone, r.user_name, r.note]
      : [r.contact_name, r.contact_phone, r.user_name, STAGE_LABELS[r.stage], tempLabel(r.temperature), r.value, r.idle_days, dayHm(r.updated_at), r.objection_reason]);
    downloadCsv(`soulvai-sales-${request.title.toLowerCase().replace(/[^a-z0-9]+/g, "-")}.csv`, [head, ...body]);
  }

  const shell = isPhone
    ? { position: "fixed", inset: 0, zIndex: 1000, background: COLORS.parchment, paddingTop: "var(--safe-top)", paddingBottom: "var(--safe-bottom)" }
    : { position: "fixed", top: 0, right: 0, bottom: 0, width: "min(600px, 100vw)", zIndex: 1000, background: COLORS.cardBg, borderLeft: `1px solid ${COLORS.border}`, boxShadow: "-8px 0 24px rgba(42,36,28,.18)" };
  const btn = { height: "44px", padding: "0 14px", borderRadius: "10px", font: "600 14px Inter, sans-serif", cursor: "pointer" };
  const title = open ? (open.contact_name || "Details") : request.title;
  const sub = open ? `Opened from ${request.title}` : list ? `${list.rows.length} · ${request.periodLabel}` : error ? "" : "Loading…";
  const visit = open && list?.type === "visits" ? open : null;

  return (
    <>
      {!isPhone && <div aria-hidden="true" onClick={onClose} style={{ position: "fixed", inset: 0, zIndex: 999, background: "rgba(42,36,28,.25)" }} />}
      <div role="dialog" aria-modal="true" aria-label={title} style={{ ...shell, display: "flex", flexDirection: "column", fontFamily: "Inter, sans-serif", color: COLORS.ink }}>
        <div style={{ padding: "14px 16px 12px", borderBottom: `1px solid ${COLORS.border}`, display: "flex", alignItems: "center", gap: "10px" }}>
          {(open || isPhone) && (
            <button type="button" onClick={() => (open ? setOpen(null) : onClose())} style={{ ...btn, border: `1.5px solid ${COLORS.border}`, background: COLORS.parchment, color: COLORS.ink }}>‹ Back</button>
          )}
          <div style={{ flex: 1, minWidth: 0, display: "flex", flexDirection: "column" }}>
            <h2 ref={heading} tabIndex={-1} style={{ margin: 0, font: "600 20px Fraunces, Georgia, serif", outline: "none", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{title}</h2>
            <span style={{ fontSize: "13px", color: COLORS.inkSoft }}>{sub}</span>
          </div>
          {!open && list?.rows.length > 0 && !isPhone && (
            <button type="button" onClick={download} style={{ ...btn, border: `1.5px solid ${COLORS.ledgerGreen}`, background: COLORS.cardBg, color: COLORS.ledgerGreen }}>Download for Excel</button>
          )}
          {!isPhone && <button type="button" onClick={onClose} aria-label="Close details" style={{ ...btn, width: "44px", padding: 0, border: "none", background: COLORS.ink, color: COLORS.textOnAccent, fontSize: "18px" }}>×</button>}
        </div>

        {error && <div role="alert" style={{ padding: "16px", color: COLORS.correction, fontWeight: 600 }}>Could not load these details: {error}</div>}

        {!open && list && (
          <div style={{ flex: 1, overflow: "auto" }}>
            {list.rows.length === 0 && <div style={{ padding: "16px", fontSize: "14px", color: COLORS.inkSoft }}>Nothing here for {request.periodLabel.toLowerCase()}.</div>}
            {list.rows.length > 0 && (isPhone ? (
              <div style={{ padding: "12px 16px", display: "flex", flexDirection: "column", gap: "8px" }}>
                {list.rows.map((r) => { const v = rowView(list.type, r); return (
                  <button key={r.id} type="button" onClick={() => setOpen(r)} style={{ textAlign: "left", minHeight: "64px", background: COLORS.cardBg, border: `1px solid ${COLORS.border}`, borderRadius: "12px", padding: "10px 12px", display: "flex", alignItems: "center", gap: "10px", font: "inherit", color: COLORS.ink, cursor: "pointer" }}>
                    <span style={{ display: "flex", flexDirection: "column", flex: 1, minWidth: 0 }}>
                      <b style={{ fontSize: "15px" }}>{v.shop}</b>
                      <span style={{ fontSize: "12px", color: COLORS.inkSoft }}>{v.when} · {v.who}</span>
                      {v.extra && <span style={{ fontSize: "12px", color: COLORS.inkSoft }}>{v.extra}</span>}
                    </span>
                    <span aria-hidden="true" style={{ fontSize: "18px", color: COLORS.inkSoft }}>›</span>
                  </button>
                ); })}
              </div>
            ) : (
              <table style={{ width: "100%", borderCollapse: "collapse", fontSize: "14px" }}>
                <thead><tr>
                  {[WHEN_TITLE[list.type], "Shop", "Salesperson"].map((h) => (
                    <th key={h} scope="col" style={{ position: "sticky", top: 0, background: COLORS.parchmentDeep, textAlign: "left", padding: "10px 14px", font: "600 12px Inter, sans-serif", textTransform: "uppercase", letterSpacing: ".04em" }}>{h}</th>
                  ))}
                </tr></thead>
                <tbody>
                  {list.rows.map((r) => { const v = rowView(list.type, r); return (
                    <tr key={r.id} onClick={() => setOpen(r)} style={{ borderBottom: `1px solid ${COLORS.border}`, cursor: "pointer" }}>
                      <td style={{ padding: "10px 14px", font: `500 13px ${mono}`, color: COLORS.inkSoft, whiteSpace: "nowrap", verticalAlign: "top" }}>{v.when}</td>
                      <td style={{ padding: "10px 14px", verticalAlign: "top" }}>
                        <button type="button" onClick={(e) => { e.stopPropagation(); setOpen(r); }} style={{ border: "none", background: "transparent", padding: 0, font: "700 14px Inter, sans-serif", color: COLORS.ink, cursor: "pointer", textAlign: "left" }}>{v.shop}</button>
                        {v.extra && <div style={{ fontSize: "12px", color: COLORS.inkSoft }}>{v.extra}</div>}
                      </td>
                      <td style={{ padding: "10px 14px", verticalAlign: "top" }}>{v.who}</td>
                    </tr>
                  ); })}
                </tbody>
              </table>
            ))}
          </div>
        )}

        {open && (
          <div style={{ flex: 1, overflow: "auto", padding: "14px 16px", display: "flex", flexDirection: "column", gap: "10px" }}>
            {visit && (
              <>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: "8px" }}>
                  <span style={{ fontSize: "13px", color: COLORS.inkSoft }}>{visit.user_name} · {dayHm(visit.captured_at)}{visit.first_visit ? " · first visit" : ""}{visit.contact_phone ? ` · ${visit.contact_phone}` : ""}</span>
                  {visit.temperature && (
                    <span style={{ flex: "none", height: "28px", padding: "0 10px", borderRadius: "14px", background: TEMPERATURE_STYLE[visit.temperature].bg, color: TEMPERATURE_STYLE[visit.temperature].fg, fontSize: "12px", fontWeight: 700, display: "flex", alignItems: "center", gap: "4px" }}>
                      <TempMark kind={visit.temperature} size={12} />{tempLabel(visit.temperature)}
                    </span>
                  )}
                </div>
                {(visit.contact_person || visit.contact_email) && (
                  <div style={{ fontSize: "13px" }}><b>Contact:</b> {[visit.contact_person, visit.contact_email].filter(Boolean).join(" · ")}</div>
                )}
                {dmLine(visit) && (
                  <div style={{ display: "flex", alignItems: "center", gap: "10px", padding: "10px 12px", borderRadius: "10px", background: dmLine(visit).tone === "warn" ? "#F6EAD3" : "#E8F0EC", border: `1px solid ${dmLine(visit).tone === "warn" ? "#E2CDA4" : "#C9DDD2"}`, fontSize: "14px", lineHeight: 1.4 }}>
                    {dmLine(visit).tone === "warn" && <span aria-hidden="true" style={{ flex: "none", width: "28px", height: "28px", borderRadius: "14px", background: "#7F5410", color: COLORS.textOnAccent, display: "flex", alignItems: "center", justifyContent: "center", fontWeight: 700 }}>!</span>}
                    <span style={{ fontWeight: 600 }}>{dmLine(visit).text}</span>
                  </div>
                )}
                <div style={{ fontSize: "13px" }}><b>Interested in:</b> {visit.products?.length ? visit.products.join(", ") : "nothing picked"}</div>
                {visit.voice_note_url && <audio controls src={`${api.API_BASE}${visit.voice_note_url}`} aria-label="Voice note" style={{ width: "100%", height: "40px" }} />}
                <p style={{ margin: 0, fontSize: "14px", lineHeight: 1.5, background: "#FFFDF8", border: `1px solid ${COLORS.border}`, borderRadius: "8px", padding: "10px 12px", whiteSpace: "pre-wrap" }}>
                  {visit.note || visit.transcript_en || visit.transcript || (visit.voice_note_url ? "Voice note without a transcript." : "No notes on this visit.")}
                </p>
                <PhotoStrip photos={visit.photos} />
                {locationLine(visit) && <div style={{ fontSize: "13px", fontWeight: 600, color: locationLine(visit).color }}>{locationLine(visit).text}</div>}
              </>
            )}
            {!visit && (
              <div style={{ background: COLORS.cardBg, border: `1px solid ${COLORS.border}`, borderRadius: "12px", padding: "12px 14px", fontSize: "14px", lineHeight: 1.5 }}>
                {list.type === "followups" ? <>Follow-up for <b>{open.user_name}</b> · due {dayHm(open.due_at)}{open.completed_at ? ` · done ${dayHm(open.completed_at)}` : ""}<div>{open.note}</div></>
                  : <>Lead with <b>{open.user_name || "nobody assigned"}</b> · {STAGE_LABELS[open.stage]}{open.value ? ` · ${rupees(open.value)}` : ""}{open.objection_reason ? <div>Lost because: "{open.objection_reason}"</div> : null}</>}
              </div>
            )}
            <div style={{ display: "grid", gridTemplateColumns: "repeat(2, minmax(0, 1fr))", gap: "8px" }}>
              <button type="button" disabled={!visit || visit.geo_lat == null} onClick={() => window.open(`https://www.google.com/maps?q=${visit.geo_lat},${visit.geo_lng}`, "_blank", "noopener")}
                style={{ ...btn, border: `1.5px solid ${COLORS.border}`, background: COLORS.parchment, color: COLORS.ink, opacity: !visit || visit.geo_lat == null ? 0.6 : 1, cursor: !visit || visit.geo_lat == null ? "not-allowed" : "pointer" }}>
                {!visit ? "Map: open a visit" : visit.geo_lat == null ? "No location" : "Open in Google Maps"}
              </button>
              <button type="button" disabled={!open.contact_phone} onClick={() => { window.location.href = `tel:${open.contact_phone}`; }}
                style={{ ...btn, border: "none", background: open.contact_phone ? COLORS.ledgerGreen : COLORS.border, color: open.contact_phone ? COLORS.textOnAccent : COLORS.ink, cursor: open.contact_phone ? "pointer" : "not-allowed" }}>
                {open.contact_phone ? "Call the shop" : "No phone number"}
              </button>
            </div>

            <h3 style={{ margin: "8px 0 0", fontSize: "15px" }}>This shop's history</h3>
            {!open.contact_id && <div style={{ fontSize: "13px", color: COLORS.inkSoft }}>This follow-up isn't linked to a shop.</div>}
            {open.contact_id && !history && <div style={{ fontSize: "13px", color: COLORS.inkSoft }}>Loading…</div>}
            {history?.error && <div style={{ fontSize: "13px", color: COLORS.correction }}>Could not load the history.</div>}
            {history?.visits?.length === 0 && <div style={{ fontSize: "13px", color: COLORS.inkSoft }}>No visits yet.</div>}
            {history?.visits?.map((h) => (
              <div key={h.id} style={{ display: "grid", gridTemplateColumns: "112px 1fr", gap: "10px", padding: "8px 0", borderBottom: `1px solid ${COLORS.border}`, fontSize: "13px", lineHeight: 1.4, background: visit && h.id === visit.id ? "#E8F0EC" : "transparent" }}>
                <span style={{ font: `500 12px ${mono}`, color: COLORS.inkSoft }}>{dayHm(h.captured_at)}</span>
                <span><b>{h.user_name}</b> · {tempLabel(h.temperature)}{h.dm_met === false ? " · ! decision maker not met" : ""}{h.photos?.length ? ` · ${h.photos.length} photo${h.photos.length > 1 ? "s" : ""}` : ""}{h.note || h.transcript_en ? ` · ${(h.note || h.transcript_en).slice(0, 160)}` : ""}</span>
              </div>
            ))}
            {history?.leads?.length > 0 && (
              <div style={{ fontSize: "12px", color: COLORS.inkSoft }}>
                Lead{history.leads.length > 1 ? "s" : ""}: {history.leads.map((l) => `${STAGE_LABELS[l.stage]}${l.user_name ? ` (${l.user_name})` : ""}`).join(", ")}
              </div>
            )}
          </div>
        )}
      </div>
    </>
  );
}
