import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "../lib/api.js";
import { COLORS } from "../constants/theme.js";
import { disablePush, enablePush, pushStatus } from "../lib/push.js";

// Owner alerts: the bell on the owner view, the "Needs action" list, and the
// alert settings (which alerts, and phone alerts on this device).
export const ALERT_KINDS = [
  ["missed", "Follow-up missed", "30 min after the time passes", "!", COLORS.correction],
  ["hot_cold", "Hot lead going cold", "No activity for 3 days", "●", COLORS.correction],
  ["idle", "Salesperson idle", "No visit by 1 pm, Mon–Sat", "○", "#3E6289"],
  ["dm_today", "Decision maker to meet today", "8:30 am, one list", "◆", "#7F5410"],
  ["location_flag", "Location flag", "Visit over 1 km from earlier visits", "⚑", "#7F5410"],
];
const META = Object.fromEntries(ALERT_KINDS.map(([k, , , icon, color]) => [k, { icon, color }]));
const ACTION = { missed: "Open follow-ups", stale: "Open leads", visits: "Open visits", dm_not_met: "See them", flags: "Open visit" };
const TITLE = { missed: "Follow-ups missed", stale: "Leads with no activity", visits: "Visits", dm_not_met: "Decision maker not met", flags: "Location flags" };

function ago(iso) {
  const d = new Date(iso), now = new Date();
  const hm = d.toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit", hour12: false });
  return d.toDateString() === now.toDateString() ? hm : `${d.toLocaleDateString("en-IN", { day: "numeric", month: "short" })} ${hm}`;
}

export function useAlerts(enabled) {
  const [state, setState] = useState({ alerts: [], unseen: 0 });
  const load = useCallback(() => { if (enabled) api.getAlerts().then(setState).catch(() => {}); }, [enabled]);
  useEffect(() => {
    load();
    const t = setInterval(load, 60_000);
    const onFocus = () => load();
    window.addEventListener("focus", onFocus);
    return () => { clearInterval(t); window.removeEventListener("focus", onFocus); };
  }, [load]);
  return [state, load];
}

export function BellButton({ unseen, onClick }) {
  return (
    <button type="button" className="drill" onClick={onClick} aria-label={unseen ? `Needs action: ${unseen} new` : "Needs action: nothing new"}
      style={{ position: "relative", width: "44px", height: "44px", borderRadius: "10px", border: `1.5px solid ${COLORS.border}`, background: COLORS.cardBg, display: "flex", alignItems: "center", justifyContent: "center" }}>
      <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke={COLORS.ink} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M6 8a6 6 0 0112 0c0 7 3 8 3 8H3s3-1 3-8" /><path d="M10 20a2 2 0 004 0" /></svg>
      {unseen > 0 && <span aria-hidden="true" style={{ position: "absolute", top: "-6px", right: "-6px", minWidth: "20px", height: "20px", padding: "0 5px", borderRadius: "10px", background: COLORS.correction, color: "#fff", font: "700 12px Inter, sans-serif", display: "flex", alignItems: "center", justifyContent: "center", boxSizing: "border-box" }}>{unseen > 99 ? "99+" : unseen}</span>}
    </button>
  );
}

// A tall switch: knob up = on (Accura's signature control), with the word too.
function TallSwitch({ on, onChange, label }) {
  return (
    <span style={{ display: "flex", alignItems: "center", gap: "8px" }}>
      <button type="button" role="switch" aria-checked={on} aria-label={label} onClick={() => onChange(!on)}
        style={{ width: "34px", height: "54px", borderRadius: "17px", border: `1.5px solid ${on ? COLORS.ledgerGreen : COLORS.brass}`, background: on ? COLORS.ledgerGreen : COLORS.border, position: "relative", padding: 0, cursor: "pointer" }}>
        <span style={{ position: "absolute", left: "2.5px", top: on ? "3px" : "22px", width: "26px", height: "26px", borderRadius: "13px", background: "#fff", boxShadow: "0 1px 2px rgba(0,0,0,.3)", transition: "top .15s" }} />
      </button>
      <span style={{ width: "28px", fontSize: "12px", fontWeight: 700, color: on ? COLORS.ledgerGreen : COLORS.inkSoft }}>{on ? "On" : "Off"}</span>
    </span>
  );
}

const PUSH_WORDS = {
  "android-app": "Phone alerts come to your iPhone Home Screen app or a computer browser. The Android app shows them in this list.",
  "ios-add-to-home": "To get alerts on this iPhone: tap Share in Safari → Add to Home Screen, open SoulvAI Sales from the Home Screen, then come back here.",
  unsupported: "This browser can't show alerts. Use Chrome or Safari, or the iPhone Home Screen app.",
  blocked: "Alerts are blocked for this site. Allow them in Settings → Notifications → SoulvAI Sales, then try again.",
};

function Settings({ onClose, onChanged }) {
  const [s, setS] = useState(null);
  const [status, setStatus] = useState(pushStatus());
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");
  useEffect(() => { api.getAlertSettings().then(setS).catch((e) => setMsg(e.message)); }, []);
  async function flip(kind, v) {
    setS((x) => ({ ...x, kinds: { ...x.kinds, [kind]: v } }));
    await api.saveAlertSettings({ [kind]: v }).catch((e) => setMsg(e.message));
    onChanged();
  }
  async function turnOn() {
    setBusy(true); setMsg("");
    try { await enablePush(); setStatus("granted"); setMsg("✓ Alerts are on for this device."); api.getAlertSettings().then(setS); }
    catch (e) { setMsg(e.message); setStatus(pushStatus()); }
    finally { setBusy(false); }
  }
  async function turnOff() { await disablePush(); setMsg("Alerts are off for this device."); api.getAlertSettings().then(setS); }
  return (
    <div role="dialog" aria-modal="true" aria-label="Alert settings" onClick={onClose} style={{ position: "fixed", inset: 0, zIndex: 1300, background: "rgba(42,36,28,.45)", display: "flex", alignItems: "flex-end", justifyContent: "center" }}>
      <div onClick={(e) => e.stopPropagation()} style={{ width: "100%", maxWidth: "520px", background: COLORS.cardBg, borderRadius: "16px 16px 0 0", padding: "16px 18px calc(20px + var(--safe-bottom, 0px))", boxSizing: "border-box", display: "flex", flexDirection: "column", gap: "4px", maxHeight: "90vh", overflow: "auto" }}>
        <h2 style={{ margin: "0 0 6px", font: "600 18px Fraunces, Georgia, serif" }}>Alert settings</h2>
        {!s ? <div style={{ fontSize: "14px", color: COLORS.inkSoft }}>Loading…</div> : ALERT_KINDS.map(([k, name, when]) => (
          <div key={k} style={{ display: "flex", alignItems: "center", gap: "10px", minHeight: "60px", borderBottom: `1px solid ${COLORS.border}` }}>
            <div style={{ flex: 1, display: "flex", flexDirection: "column" }}><b style={{ fontSize: "14px" }}>{name}</b><span style={{ fontSize: "12px", color: COLORS.inkSoft }}>{when}</span></div>
            <TallSwitch on={s.kinds[k]} onChange={(v) => flip(k, v)} label={name} />
          </div>
        ))}
        <div style={{ fontSize: "12px", color: COLORS.inkSoft, margin: "6px 0 10px" }}>Quiet 9 pm – 8 am (alerts found then come at 8 am). Each alert comes once.</div>
        <div style={{ background: COLORS.parchment, borderRadius: "12px", padding: "12px", display: "flex", flexDirection: "column", gap: "8px" }}>
          <b style={{ fontSize: "14px" }}>Alerts on this device {s?.devices ? <span style={{ fontWeight: 400, color: COLORS.inkSoft }}>· {s.devices} device{s.devices > 1 ? "s" : ""} signed up</span> : null}</b>
          {s && !s.push_ready && <span style={{ fontSize: "13px", color: COLORS.inkSoft }}>Phone alerts are not switched on for the server yet.</span>}
          {PUSH_WORDS[status] && <span style={{ fontSize: "13px", lineHeight: 1.45 }}>{PUSH_WORDS[status]}</span>}
          {(status === "ask" || status === "blocked") && s?.push_ready && (
            <button type="button" disabled={busy} onClick={turnOn} style={{ height: "48px", borderRadius: "12px", border: "none", background: COLORS.ledgerGreen, color: COLORS.textOnAccent, font: "700 15px Inter, sans-serif", cursor: "pointer" }}>{busy ? "Turning on…" : "Turn on alerts on this device"}</button>
          )}
          {status === "granted" && (
            <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
              <span style={{ flex: 1, fontSize: "13px", fontWeight: 600, color: COLORS.ledgerGreen }}>✓ This device gets alerts</span>
              <button type="button" onClick={turnOff} style={{ minHeight: "40px", padding: "0 12px", borderRadius: "10px", border: `1.5px solid ${COLORS.border}`, background: COLORS.cardBg, font: "600 13px Inter, sans-serif", cursor: "pointer" }}>Turn off here</button>
            </div>
          )}
          {msg && <span role="status" style={{ fontSize: "13px", fontWeight: 600 }}>{msg}</span>}
        </div>
        <button type="button" onClick={onClose} style={{ marginTop: "12px", height: "48px", borderRadius: "12px", border: "none", background: COLORS.ink, color: COLORS.textOnAccent, font: "700 15px Inter, sans-serif", cursor: "pointer" }}>Done</button>
      </div>
    </div>
  );
}

export default function AlertsPanel({ data, reload, isPhone, onClose, onOpen, focusId }) {
  const [settings, setSettings] = useState(false);
  const heading = useRef(null);
  useEffect(() => { heading.current?.focus(); }, []);
  useEffect(() => {
    const onKey = (e) => { if (e.key === "Escape" && !settings) onClose(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose, settings]);
  async function seen(a) { await api.markAlertSeen(a.id).catch(() => {}); reload(); }
  const box = isPhone
    ? { position: "fixed", inset: 0, paddingTop: "var(--safe-top, 0px)", paddingBottom: "var(--safe-bottom, 0px)" }
    : { position: "fixed", top: 0, right: 0, bottom: 0, width: "min(480px, 100vw)", boxShadow: "-8px 0 24px rgba(42,36,28,.12)", borderLeft: `1px solid ${COLORS.border}` };
  return (
    <>
      {!isPhone && <div onClick={onClose} style={{ position: "fixed", inset: 0, zIndex: 1100, background: "rgba(42,36,28,.25)" }} />}
      <aside aria-label="Needs action" style={{ ...box, zIndex: 1200, background: COLORS.parchment, display: "flex", flexDirection: "column", boxSizing: "border-box" }}>
        <header style={{ display: "flex", alignItems: "center", gap: "8px", padding: "14px 16px", borderBottom: `1px solid ${COLORS.border}` }}>
          <h2 ref={heading} tabIndex={-1} style={{ margin: 0, flex: 1, font: "600 20px Fraunces, Georgia, serif", outline: "none" }}>Needs action{data.unseen ? ` · ${data.unseen}` : ""}</h2>
          <button type="button" onClick={() => setSettings(true)} style={{ minHeight: "44px", padding: "0 12px", borderRadius: "10px", border: `1.5px solid ${COLORS.border}`, background: COLORS.cardBg, font: "600 13px Inter, sans-serif", cursor: "pointer" }}>Alert settings</button>
          <button type="button" onClick={onClose} aria-label="Close" style={{ width: "44px", height: "44px", borderRadius: "10px", border: "none", background: COLORS.ink, color: COLORS.textOnAccent, fontSize: "18px", cursor: "pointer" }}>×</button>
        </header>
        <div style={{ flex: 1, overflow: "auto", padding: "12px 16px", display: "flex", flexDirection: "column", gap: "8px" }}>
          {data.alerts.length === 0 && <div style={{ padding: "30px 10px", textAlign: "center", fontSize: "14px", color: COLORS.inkSoft }}>✓ Nothing needs action right now.</div>}
          {data.alerts.map((a) => {
            const m = META[a.kind] || { icon: "•", color: COLORS.ink };
            return (
              <div key={a.id} data-alert={a.id} style={{ background: COLORS.cardBg, border: `1.5px solid ${a.id === focusId ? COLORS.ledgerGreen : a.seen ? COLORS.border : m.color}`, borderRadius: "12px", padding: "10px 12px", display: "flex", gap: "10px", alignItems: "flex-start", opacity: a.seen ? 0.7 : 1 }}>
                <span aria-hidden="true" style={{ flex: "none", width: "30px", height: "30px", borderRadius: "15px", background: m.color, color: "#fff", display: "flex", alignItems: "center", justifyContent: "center", fontWeight: 700, fontSize: "13px" }}>{m.icon}</span>
                <div style={{ flex: 1, minWidth: 0, display: "flex", flexDirection: "column", gap: "2px" }}>
                  <div style={{ display: "flex", justifyContent: "space-between", gap: "8px" }}>
                    <b style={{ fontSize: "14px" }}>{a.title}{a.seen ? <span style={{ fontWeight: 400, color: COLORS.inkSoft }}> · seen</span> : ""}</b>
                    <span style={{ font: "500 11px 'IBM Plex Mono', monospace", color: COLORS.inkSoft, whiteSpace: "nowrap" }}>{ago(a.created_at)}</span>
                  </div>
                  <span style={{ fontSize: "13px", lineHeight: 1.4 }}>{a.body}</span>
                  <div style={{ display: "flex", gap: "6px", marginTop: "6px", flexWrap: "wrap" }}>
                    <button type="button" onClick={() => { seen(a); onOpen(a.target.kind, TITLE[a.target.kind] || a.title, a.target.user_id ? { user_id: a.target.user_id } : {}); }}
                      style={{ minHeight: "40px", padding: "0 12px", borderRadius: "8px", border: "none", background: COLORS.ledgerGreen, color: COLORS.textOnAccent, font: "600 13px Inter, sans-serif", cursor: "pointer" }}>{ACTION[a.target.kind] || "Open"}</button>
                    {!a.seen && <button type="button" onClick={() => seen(a)} style={{ minHeight: "40px", padding: "0 12px", borderRadius: "8px", border: `1.5px solid ${COLORS.border}`, background: COLORS.parchment, font: "600 13px Inter, sans-serif", cursor: "pointer" }}>Mark seen</button>}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      </aside>
      {settings && <Settings onClose={() => setSettings(false)} onChanged={reload} />}
    </>
  );
}
