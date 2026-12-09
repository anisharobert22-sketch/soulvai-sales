import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import L from "leaflet";
import "leaflet/dist/leaflet.css";
import { api } from "../lib/api.js";
import { getSocket } from "../lib/socket.js";
import { COLORS, STAGE_LABELS, TEMPERATURE_STYLE } from "../constants/theme.js";
import TempMark from "../components/TempMark.jsx";
import DetailPanel from "../components/DetailPanel.jsx";
import AlertsPanel, { BellButton, useAlerts } from "../components/AlertsPanel.jsx";
import { useAuth } from "../lib/AuthContext.jsx";

// The owner's live view of the team: where visits happened, who did what,
// the pipeline, and leads going stale. Admins see the whole team; a
// salesperson sees only their own numbers ("My numbers"). Every number opens
// the records behind it. Refreshes by itself when any salesperson's visit arrives.

const mono = "'IBM Plex Mono', monospace";
const card = { background: COLORS.cardBg, border: `1px solid ${COLORS.border}`, borderRadius: "12px" };
const PERIODS = [["today", "Today"], ["week", "This week"], ["month", "This month"]];
const TABS = [["map", "Live map"], ["team", "Salespeople"], ["pipe", "Pipeline"], ["stale", "Coverage"]];
const LETTER = { hot: "H", warm: "W", cold: "C" };

function range(period) {
  const from = new Date(); from.setHours(0, 0, 0, 0);
  if (period === "week") from.setDate(from.getDate() - ((from.getDay() + 6) % 7)); // Monday
  if (period === "month") from.setDate(1);
  return { from: from.toISOString(), to: new Date(Date.now() + 60_000).toISOString() };
}
const hm = (iso) => (iso ? new Date(iso).toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit", hour12: false }) : "—");
const dayHm = (iso) => new Date(iso).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", hour12: false });
const rupees = (n) => `₹${Number(n || 0).toLocaleString("en-IN")}`;
function ago(iso) {
  const m = Math.floor((Date.now() - Date.parse(iso)) / 60000);
  return m < 1 ? "just now" : m < 60 ? `${m} min ago` : m < 1440 ? `${Math.floor(m / 60)} h ago` : `${Math.floor(m / 1440)} d ago`;
}

function locationLine(v) {
  if (v.location === "far") return { text: `! Location is ${v.far_km} km from this shop's earlier visits — worth a call`, color: COLORS.correction };
  if (v.location === "ok") return { text: "✓ Location matches this shop's earlier visits", color: COLORS.ledgerGreen };
  if (v.location === "first") return { text: "First located visit to this shop", color: COLORS.inkSoft };
  return { text: "No location on this visit (not allowed on the phone, or no GPS)", color: COLORS.inkSoft };
}

function VisitMap({ visits, selectedId, onSelect }) {
  const el = useRef(null);
  const map = useRef(null);
  const layer = useRef(null);
  const fitted = useRef("");

  useEffect(() => {
    map.current = L.map(el.current, { zoomControl: true, attributionControl: true, zoomAnimation: false, fadeAnimation: false, markerZoomAnimation: false }).setView([10.79, 78.9], 9);
    L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", { maxZoom: 19, attribution: "© OpenStreetMap" }).addTo(map.current);
    layer.current = L.layerGroup().addTo(map.current);
    const ro = new ResizeObserver(() => map.current?.invalidateSize());
    ro.observe(el.current);
    return () => { ro.disconnect(); const m = map.current; map.current = null; m.remove(); };
  }, []);

  useEffect(() => {
    layer.current.clearLayers();
    const pts = [];
    // oldest first so the newest pin sits on top
    [...visits].reverse().forEach((v) => {
      if (v.geo_lat == null) return;
      const t = TEMPERATURE_STYLE[v.temperature];
      const on = v.id === selectedId;
      const icon = L.divIcon({
        className: "",
        iconSize: [44, 44], iconAnchor: [22, 22],
        html: `<div style="width:44px;height:44px;display:flex;align-items:center;justify-content:center"><div style="width:30px;height:30px;border-radius:15px;background:${v.temperature === "hot" ? t.onBg : t.bg};color:${v.temperature === "hot" ? t.onFg : t.fg};border:${on ? "3px solid #2A241C" : "2px solid #FBF7EE"};display:flex;align-items:center;justify-content:center;font:700 13px Inter,sans-serif;box-shadow:0 1px 4px rgba(42,36,28,.35)">${LETTER[v.temperature]}${v.location === "far" ? "!" : ""}</div></div>`,
      });
      L.marker([v.geo_lat, v.geo_lng], { icon, keyboard: true, title: `${v.contact_name}, ${t.label}, ${v.user_name} at ${hm(v.captured_at)}`, zIndexOffset: on ? 1000 : 0 })
        .on("click", () => onSelect(v.id)).addTo(layer.current);
      pts.push([v.geo_lat, v.geo_lng]);
    });
    // Re-frame only when the set of pins changes, not on every selection.
    const key = pts.map((p) => p.join(",")).join("|");
    if (pts.length && key !== fitted.current) { map.current.fitBounds(pts, { padding: [40, 40], maxZoom: 14, animate: false }); fitted.current = key; }
  }, [visits, selectedId, onSelect]);

  return <div ref={el} role="application" aria-label="Map of visits" style={{ position: "absolute", inset: 0 }} />;
}

function download(name, rows) {
  const esc = (x) => `"${String(x ?? "").replace(/"/g, '""')}"`;
  const csv = "﻿" + rows.map((r) => r.map(esc).join(",")).join("\r\n");
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
  a.download = name; a.click(); URL.revokeObjectURL(a.href);
}

export default function OwnerPage() {
  const [period, setPeriod] = useState("today");
  const [tab, setTab] = useState("map");
  const [who, setWho] = useState("all");
  const [data, setData] = useState(null);
  const [error, setError] = useState("");
  const [selectedId, setSelectedId] = useState(null);
  const [drill, setDrill] = useState(null);
  const { user } = useAuth();
  const [alerts, reloadAlerts] = useAlerts(user?.role === "admin");
  // An alert tapped on the phone opens the owner view at ?alert=<id>.
  const [bell, setBell] = useState(() => new URLSearchParams(window.location.search).get("alert") || null);
  useEffect(() => {
    if (bell && bell !== "open") api.markAlertSeen(bell).then(reloadAlerts).catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const [isPhone, setIsPhone] = useState(() => window.matchMedia("(max-width: 640px)").matches);
  useEffect(() => {
    const mq = window.matchMedia("(max-width: 640px)");
    const on = () => setIsPhone(mq.matches);
    mq.addEventListener("change", on);
    return () => mq.removeEventListener("change", on);
  }, []);

  const load = useCallback(() => {
    const { from, to } = range(period);
    api.getOwnerReport(from, to).then((d) => { setData(d); setError(""); }).catch((e) => setError(e.message));
  }, [period]);

  useEffect(() => {
    load();
    const socket = getSocket();
    socket?.on("inbox:new", load);
    socket?.on("pipeline:card_moved", load);
    const t = setInterval(load, 60_000);
    return () => { socket?.off("inbox:new", load); socket?.off("pipeline:card_moved", load); clearInterval(t); };
  }, [load]);

  const visits = useMemo(() => (data?.visits || []).filter((v) => who === "all" || v.user_id === who), [data, who]);
  const selected = visits.find((v) => v.id === selectedId) || visits[0] || null;
  const people = useMemo(() => (data?.team || []).filter((t) => t.visits > 0 || t.role !== "admin"), [data]);

  function exportExcel() {
    const label = PERIODS.find((p) => p[0] === period)[1].toLowerCase().replace(/\s+/g, "-");
    download(`soulvai-sales-visits-${label}.csv`, [
      ["When", "Salesperson", "Shop", "Contact person", "Phone", "Email", "Decision maker met", "Decision maker", "Meet them at", "Photos", "Interest", "Products", "Notes", "Transcript (English)", "Latitude", "Longitude", "Location check", "First visit", "Entered later", "Entered on"],
      ...visits.map((v) => [dayHm(v.captured_at), v.user_name, v.contact_name, v.contact_person, v.contact_phone, v.contact_email,
        v.dm_met === true ? "Yes" : v.dm_met === false ? "No" : "", [v.dm_name, v.dm_role, v.dm_phone].filter(Boolean).join(", "), v.dm_meet_at ? dayHm(v.dm_meet_at) : "",
        (v.photos || []).map((p) => `${api.API_BASE}${p.url}`).join(" "), TEMPERATURE_STYLE[v.temperature].label, (v.products || []).join("; "), v.note, v.transcript_en || v.transcript, v.geo_lat, v.geo_lng,
        v.location === "far" ? `${v.far_km} km from earlier visits` : v.location === "ok" ? "Matches" : v.location === "first" ? "First located visit" : v.entered_later ? "Entered later (no location)" : "No location", v.first_visit ? "Yes" : "No",
        v.entered_later ? "Yes" : "No", v.entered_later ? dayHm(v.created_at) : ""]),
      [], ["Salesperson", "Visits", "New shops", "Hot", "Follow-ups done", "Follow-ups missed", "Won", "First visit", "Last visit"],
      ...(data?.team || []).map((t) => [t.name, t.visits, t.new_shops, t.hot, t.followups_done, t.followups_missed, t.won, t.first_visit_at ? dayHm(t.first_visit_at) : "", t.last_visit_at ? dayHm(t.last_visit_at) : ""]),
    ]);
  }

  if (error && !data) return <div role="alert" style={{ color: COLORS.correction, font: "600 15px Inter, sans-serif" }}>Could not load the owner view: {error}</div>;
  if (!data) return <div style={{ font: "500 15px Inter, sans-serif", color: COLORS.inkSoft }}>Loading the owner view…</div>;

  const k = data.kpis;
  const isAdmin = data.scope !== "person";
  const periodLabel = PERIODS.find((p) => p[0] === period)[1];
  const open = (kind, title, extra = {}) => setDrill({ kind, title, periodLabel, ...extra });
  const red = (n) => (n ? COLORS.correction : COLORS.ink);
  const kpis = isAdmin ? [
    ["visits", "Visits", k.visits, `by ${data.team.filter((t) => t.visits).length} salespeople`, COLORS.ink],
    ["new_shops", "New shops", k.new_shops, "first-time visits", COLORS.ink],
    ["hot", "Hot leads", k.hot, "marked Hot", red(k.hot)],
    ["missed", "Follow-ups missed", k.followups_missed, "late and not done", red(k.followups_missed)],
    ["dm_not_met", "! Decision maker not met", k.dm_not_met, "meet them again", k.dm_not_met ? "#7F5410" : COLORS.ink],
    ["entered_later", "⏱ Entered later", k.entered_later, "visits typed in on a later day", k.entered_later ? "#7F5410" : COLORS.ink],
    ["flags", "Location flags", k.location_flags, `over ${data.rules.far_km} km from earlier visits`, red(k.location_flags)],
  ] : [
    ["visits", "Visits", k.visits, "saved by you", COLORS.ink],
    ["new_shops", "New shops", k.new_shops, "first-time visits", COLORS.ink],
    ["hot", "Hot leads", k.hot, "marked Hot", red(k.hot)],
    ["due", "Follow-ups due", k.followups_due, "still to do", COLORS.ink],
    ["missed", "Follow-ups missed", k.followups_missed, "late and not done", red(k.followups_missed)],
    ["won", "Won", k.won, "deals closed", k.won ? COLORS.ledgerGreen : COLORS.ink],
    ["entered_later", "⏱ Entered later", k.entered_later, "typed in on a later day", k.entered_later ? "#7F5410" : COLORS.ink],
  ];
  // A table cell whose number opens the records behind it.
  const cell = (n, kind, title, t, style = {}) => (
    <td style={{ padding: "4px 6px" }}>
      <button type="button" className="drill" onClick={() => open(kind, `${title} · ${t.name}`, { user_id: t.user_id })} aria-label={`${title}, ${t.name}: ${n}. Open details`}
        style={{ ...num, width: "100%", minHeight: "44px", padding: "0 10px", border: "1.5px solid transparent", borderRadius: "8px", background: "transparent", ...style }}>{n}</button>
    </td>
  );
  const maxStage = Math.max(1, ...data.pipeline.stages.map((s) => s.count));
  const stageColor = (s) => (s === "closed_won" ? COLORS.ledgerGreen : s === "closed_lost" ? COLORS.correction : ["new_lead", "contacted"].includes(s) ? COLORS.inkSoft : "#7F5410");
  const pill = (on) => ({ minHeight: "44px", padding: "0 16px", borderRadius: "10px", border: `1.5px solid ${on ? COLORS.ink : COLORS.border}`, background: on ? COLORS.ink : COLORS.cardBg, color: on ? COLORS.textOnAccent : COLORS.ink, font: "600 14px Inter, sans-serif", cursor: "pointer" });
  const th = (align) => ({ position: "sticky", top: 0, background: COLORS.ink, color: COLORS.textOnAccent, textAlign: align, padding: "12px 14px", font: "600 12px Inter, sans-serif", letterSpacing: ".04em", textTransform: "uppercase", whiteSpace: "nowrap" });
  const num = { textAlign: "right", padding: "14px", font: `500 15px ${mono}` };

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "12px", minHeight: "100%", fontFamily: "Inter, sans-serif", color: COLORS.ink }}>
      <header style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: "12px" }}>
        <h1 style={{ margin: 0, font: "600 24px Fraunces, Georgia, serif", flex: "1 1 200px" }}>{isAdmin ? "Owner view" : "My numbers"}</h1>
        {isAdmin && <BellButton unseen={alerts.unseen} onClick={() => setBell("open")} />}
        <div role="status" style={{ display: "flex", alignItems: "center", gap: "6px", fontSize: "13px", fontWeight: 600, color: error ? COLORS.correction : COLORS.ledgerGreen }}>
          <span aria-hidden="true" style={{ width: 8, height: 8, borderRadius: 4, background: "currentColor" }} />
          {error ? "Not updating — check your connection" : data.visits[0] ? `Live · last visit ${ago(data.visits[0].captured_at)}` : "Live · no visits in this period yet"}
        </div>
        <div role="group" aria-label="Period" style={{ display: "flex", gap: "4px", background: COLORS.parchmentDeep, borderRadius: "10px", padding: "4px" }}>
          {PERIODS.map(([id, label]) => (
            <button key={id} type="button" aria-pressed={period === id} onClick={() => setPeriod(id)} style={{ height: "36px", padding: "0 14px", borderRadius: "7px", border: "none", background: period === id ? COLORS.cardBg : "transparent", color: COLORS.ink, font: "600 13px Inter, sans-serif", cursor: "pointer" }}>{label}</button>
          ))}
        </div>
        {isAdmin && !isPhone && <button type="button" onClick={exportExcel} style={{ height: "44px", padding: "0 16px", borderRadius: "10px", border: `1.5px solid ${COLORS.ledgerGreen}`, background: COLORS.cardBg, color: COLORS.ledgerGreen, font: "600 14px Inter, sans-serif", cursor: "pointer" }}>Download for Excel</button>}
      </header>

      <section style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(104px, 1fr))", gap: "8px" }}>
        {kpis.map(([kind, label, value, sub, color]) => (
          <button key={kind} type="button" className="drill" onClick={() => open(kind, label)} aria-label={`${label}: ${value}, ${sub}. Open details`}
            style={{ ...card, padding: "10px 14px", display: "flex", flexDirection: "column", alignItems: "flex-start", gap: "2px", minHeight: "44px" }}>
            <span style={{ fontSize: "12px", fontWeight: 600, letterSpacing: ".04em", textTransform: "uppercase", color: COLORS.inkSoft }}>{label}</span>
            <span style={{ font: `600 26px ${mono}`, color }}>{value}</span>
            <span style={{ fontSize: "12px", color: COLORS.inkSoft }}>{sub}</span>
          </button>
        ))}
      </section>

      {isAdmin && <nav role="tablist" aria-label="Reports" style={{ display: "flex", flexWrap: "wrap", gap: "8px" }}>
        {TABS.map(([id, label]) => (<button key={id} type="button" role="tab" aria-selected={tab === id} onClick={() => setTab(id)} style={pill(tab === id)}>{label}</button>))}
      </nav>}

      {!isAdmin && (
        <div style={{ fontSize: "13px", color: COLORS.inkSoft }}>Tap any number to see the visits, follow-ups or deals behind it.</div>
      )}

      {isAdmin && tab === "map" && (
        <section style={{ flex: 1, display: "flex", flexWrap: "wrap", gap: "12px" }}>
          <div style={{ flex: "999 1 480px", minWidth: 0, display: "flex", flexDirection: "column", gap: "8px" }}>
            <div role="group" aria-label="Salesperson" style={{ display: "flex", flexWrap: "wrap", gap: "6px" }}>
              {[{ user_id: "all", name: "All salespeople" }, ...people].map((p) => (
                <button key={p.user_id} type="button" aria-pressed={who === p.user_id} onClick={() => { setWho(p.user_id); setSelectedId(null); }}
                  style={{ height: "40px", padding: "0 12px", borderRadius: "20px", border: `1.5px solid ${who === p.user_id ? COLORS.ledgerGreen : COLORS.border}`, background: who === p.user_id ? COLORS.ledgerGreen : COLORS.cardBg, color: who === p.user_id ? COLORS.textOnAccent : COLORS.ink, font: "600 13px Inter, sans-serif", cursor: "pointer" }}>{p.name}</button>
              ))}
            </div>
            <div style={{ ...card, position: "relative", flex: 1, minHeight: "340px", overflow: "hidden", isolation: "isolate" }}>
              <VisitMap visits={visits} selectedId={selected?.id} onSelect={setSelectedId} />
            </div>
            <div style={{ display: "flex", flexWrap: "wrap", gap: "12px", fontSize: "12px", fontWeight: 600 }}>
              <span><b style={{ color: "#A13A2F" }}>H</b> Hot</span><span><b style={{ color: "#7F5410" }}>W</b> Warm</span><span><b style={{ color: "#3E6289" }}>C</b> Cold</span><span><b>!</b> far from earlier visits</span>
              <span style={{ color: COLORS.inkSoft, fontWeight: 500 }}>Location is taken when a visit is saved{k.no_location ? ` · ${k.no_location} visit${k.no_location === 1 ? "" : "s"} without location not on the map` : ""}</span>
            </div>
          </div>

          <aside style={{ ...card, flex: "1 1 320px", minWidth: 0, padding: "14px 16px", display: "flex", flexDirection: "column", gap: "10px" }}>
            {!selected ? (
              <div style={{ fontSize: "14px", color: COLORS.inkSoft, lineHeight: 1.5 }}>No visits in this period{who !== "all" ? " for this salesperson" : ""}. They appear here the moment a salesperson saves one.</div>
            ) : (
              <>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: "8px" }}>
                  <div style={{ display: "flex", flexDirection: "column", gap: "2px", minWidth: 0 }}>
                    <span style={{ fontSize: "17px", fontWeight: 700 }}>{selected.contact_name}</span>
                    <span style={{ fontSize: "13px", color: COLORS.inkSoft }}>{selected.user_name} · {dayHm(selected.captured_at)}{selected.first_visit ? " · first visit" : ""}</span>
                  </div>
                  <span style={{ flex: "none", height: "28px", padding: "0 10px", borderRadius: "14px", background: TEMPERATURE_STYLE[selected.temperature].bg, color: TEMPERATURE_STYLE[selected.temperature].fg, fontSize: "12px", fontWeight: 700, display: "flex", alignItems: "center", gap: "4px" }}>
                    <TempMark kind={selected.temperature} size={12} />{TEMPERATURE_STYLE[selected.temperature].label}
                  </span>
                </div>
                <div style={{ fontSize: "13px" }}><b>Interested in:</b> {selected.products?.length ? selected.products.join(", ") : "nothing picked"}</div>
                {selected.voice_note_url && <audio controls src={`${api.API_BASE}${selected.voice_note_url}`} aria-label="Voice note" style={{ width: "100%", height: "40px" }} />}
                <p style={{ margin: 0, fontSize: "14px", lineHeight: 1.5, background: "#FFFDF8", border: `1px solid ${COLORS.border}`, borderRadius: "8px", padding: "10px 12px", whiteSpace: "pre-wrap" }}>
                  {selected.note || selected.transcript_en || selected.transcript || (selected.voice_note_url ? "Voice note without a transcript." : "No notes on this visit.")}
                </p>
                <div style={{ fontSize: "13px", fontWeight: 600, color: locationLine(selected).color }}>{locationLine(selected).text}</div>
                <div style={{ flex: 1 }} />
                <div style={{ display: "grid", gridTemplateColumns: "repeat(2, minmax(0, 1fr))", gap: "8px" }}>
                  <button type="button" disabled={selected.geo_lat == null} onClick={() => window.open(`https://www.google.com/maps?q=${selected.geo_lat},${selected.geo_lng}`, "_blank", "noopener")}
                    style={{ height: "44px", borderRadius: "10px", border: `1.5px solid ${COLORS.border}`, background: COLORS.parchment, color: COLORS.ink, font: "600 14px Inter, sans-serif", cursor: selected.geo_lat == null ? "not-allowed" : "pointer", opacity: selected.geo_lat == null ? 0.6 : 1 }}>
                    {selected.geo_lat == null ? "No location" : "Open in Google Maps"}
                  </button>
                  <button type="button" disabled={!selected.contact_phone} onClick={() => { window.location.href = `tel:${selected.contact_phone}`; }}
                    style={{ height: "44px", borderRadius: "10px", border: "none", background: selected.contact_phone ? COLORS.ledgerGreen : COLORS.border, color: selected.contact_phone ? COLORS.textOnAccent : COLORS.ink, font: "600 14px Inter, sans-serif", cursor: selected.contact_phone ? "pointer" : "not-allowed" }}>
                    {selected.contact_phone ? "Call the shop" : "No phone number"}
                  </button>
                </div>
              </>
            )}
          </aside>
        </section>
      )}

      {isAdmin && tab === "team" && (
        <section style={{ ...card, overflow: "auto", maxHeight: "calc(100vh - 300px)", minHeight: "200px" }}>
          <table style={{ width: "100%", minWidth: "760px", borderCollapse: "collapse", fontSize: "14px" }}>
            <thead><tr>
              <th scope="col" style={th("left")}>Salesperson</th>
              {["Visits", "New shops", "Hot", "Follow-ups done", "Missed", "Won", "⏱ Later", "First – last visit"].map((h) => <th key={h} scope="col" style={th("right")}>{h}</th>)}
            </tr></thead>
            <tbody>
              {data.team.map((t) => (
                <tr key={t.user_id} style={{ borderBottom: `1px solid ${COLORS.border}` }}>
                  <th scope="row" style={{ textAlign: "left", padding: "14px", fontWeight: 700 }}>{t.name}
                    <div style={{ fontSize: "12px", fontWeight: 400, color: COLORS.inkSoft, textTransform: "capitalize" }}>{t.role}{t.last_visit_at ? ` · last visit ${ago(t.last_visit_at)}` : " · no visits in this period"}</div>
                  </th>
                  {cell(t.visits, "visits", "Visits", t, { fontWeight: 600 })}{cell(t.new_shops, "new_shops", "New shops", t)}{cell(t.hot, "hot", "Hot leads", t)}{cell(t.followups_done, "done", "Follow-ups done", t)}
                  {cell(t.followups_missed, "missed", "Follow-ups missed", t, { fontWeight: 600, color: red(t.followups_missed) })}
                  {cell(t.won, "won", "Won", t)}
                  {cell(t.entered_later || 0, "entered_later", "Entered later", t, { fontWeight: (t.entered_later || 0) >= 3 ? 700 : 400, color: (t.entered_later || 0) >= 3 ? "#7F5410" : COLORS.ink })}
                  <td style={{ ...num, fontSize: "14px" }}>{t.first_visit_at ? `${hm(t.first_visit_at)} – ${hm(t.last_visit_at)}` : "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}

      {isAdmin && tab === "pipe" && (
        <section style={{ display: "flex", flexWrap: "wrap", gap: "12px" }}>
          <div style={{ ...card, flex: "999 1 420px", minWidth: 0, padding: "16px", display: "flex", flexDirection: "column", gap: "10px" }}>
            <div style={{ fontSize: "15px", fontWeight: 700 }}>Leads and value by stage (all open and closed leads)</div>
            {data.pipeline.stages.map((s) => (
              <button key={s.stage} type="button" className="drill" onClick={() => open("stage", STAGE_LABELS[s.stage], { stage: s.stage })} aria-label={`${STAGE_LABELS[s.stage]}: ${s.count} leads, ${rupees(s.value)}. Open details`}
                style={{ display: "grid", gridTemplateColumns: "minmax(90px, 120px) 1fr minmax(80px, 110px)", alignItems: "center", gap: "10px", minHeight: "44px", padding: "0 8px", border: "1.5px solid transparent", borderRadius: "8px", background: "transparent" }}>
                <span style={{ fontSize: "13px", fontWeight: 600 }}>{STAGE_LABELS[s.stage]}</span>
                <div style={{ height: "26px", background: COLORS.parchmentDeep, borderRadius: "6px", overflow: "hidden" }}>
                  <div style={{ height: "100%", minWidth: "34px", width: `${(s.count / maxStage) * 100}%`, background: stageColor(s.stage), display: "flex", alignItems: "center", paddingLeft: "8px", boxSizing: "border-box", color: COLORS.textOnAccent, font: `600 13px ${mono}` }}>{s.count}</div>
                </div>
                <span style={{ textAlign: "right", font: `500 13px ${mono}` }}>{rupees(s.value)}</span>
              </button>
            ))}
            <div style={{ fontSize: "13px", color: COLORS.inkSoft }}>
              {data.pipeline.won_rate == null ? "No leads yet." : `Leads won: ${data.pipeline.won_rate}%`}{data.pipeline.avg_days_to_won != null ? ` · average ${data.pipeline.avg_days_to_won} days from first visit to won` : ""}
            </div>
          </div>
          <div style={{ ...card, flex: "1 1 280px", minWidth: 0, padding: "16px", display: "flex", flexDirection: "column", gap: "10px" }}>
            <div style={{ fontSize: "15px", fontWeight: 700 }}>Why deals were lost</div>
            {data.pipeline.lost_reasons.length === 0 && <div style={{ fontSize: "14px", color: COLORS.inkSoft }}>No lost deals yet.</div>}
            {data.pipeline.lost_reasons.map((l) => (
              <button key={l.reason} type="button" className="drill" onClick={() => open("lost", `Lost · ${l.reason}`, { reason: l.reason })} aria-label={`Lost because ${l.reason}: ${l.n}. Open details`}
                style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "10px", fontSize: "14px", minHeight: "44px", padding: "0 8px", border: "1.5px solid transparent", borderBottom: `1px solid ${COLORS.border}`, borderRadius: "8px", background: "transparent" }}><span>{l.reason}</span><span style={{ font: `600 14px ${mono}` }}>{l.n}</span></button>
            ))}
          </div>
        </section>
      )}

      {isAdmin && tab === "stale" && (
        <section style={{ ...card, padding: "16px", display: "flex", flexDirection: "column", gap: "8px" }}>
          <div style={{ fontSize: "15px", fontWeight: 700 }}>Open leads with no activity for {data.rules.stale_days}+ days</div>
          {data.stale_leads.length === 0 && <div style={{ fontSize: "14px", color: COLORS.inkSoft }}>None. Every open lead has been touched in the last {data.rules.stale_days} days.</div>}
          {data.stale_leads.map((s, i) => (
            <button key={i} type="button" className="drill" onClick={() => open("stale", `No activity for ${data.rules.stale_days}+ days`)} aria-label={`${s.contact_name}, ${s.days} days without activity. Open details`}
              style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "10px", minHeight: "44px", padding: "0 8px", border: "1.5px solid transparent", borderBottom: `1px solid ${COLORS.border}`, borderRadius: "8px", background: "transparent", fontSize: "14px" }}>
              <span><b>{s.contact_name}</b> · {s.user_name || "nobody assigned"} · {STAGE_LABELS[s.stage]}</span>
              <span style={{ font: `600 13px ${mono}`, color: COLORS.correction, whiteSpace: "nowrap" }}>{s.days} days</span>
            </button>
          ))}
          <div style={{ fontSize: "13px", color: COLORS.inkSoft }}>Visits by town are waiting on the Google Maps decision (place names need it).</div>
        </section>
      )}

      {bell && isAdmin && (
        <AlertsPanel data={alerts} reload={reloadAlerts} isPhone={isPhone} focusId={bell} onClose={() => { setBell(null); if (window.location.search) window.history.replaceState(null, "", window.location.pathname); }}
          onOpen={(kind, title, extra) => { setBell(null); open(kind, title, extra); }} />
      )}
      {drill && <DetailPanel request={drill} range={range(period)} isPhone={isPhone} onClose={() => setDrill(null)} />}
    </div>
  );
}
