import { COLORS } from "../constants/theme.js";

// "When was the visit?" on Log a visit: Now (the default; location needed)
// or an earlier day up to 7 days back (no location; marked "Entered later").
const DAYS = 7;
const NAMES = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

export const NOW = { mode: "now", daysAgo: 1, time: "" };

export function dayOf(daysAgo) { const d = new Date(); d.setDate(d.getDate() - daysAgo); return d; }
export function dayLabel(daysAgo) { const d = dayOf(daysAgo); return daysAgo === 1 ? "yesterday" : `${NAMES[d.getDay()]} ${d.getDate()} ${MONTHS[d.getMonth()]}`; }
// The visit's time: the chosen day at the chosen time (12:00 if none given).
export function whenIso(w) {
  if (w.mode === "now") return new Date().toISOString();
  const d = dayOf(w.daysAgo);
  const [h, m] = /^\d{1,2}:\d{2}$/.test(w.time) ? w.time.split(":").map(Number) : [12, 0];
  d.setHours(h, m, 0, 0);
  return d.toISOString();
}

export default function WhenPicker({ value, onChange }) {
  const big = (on) => ({ height: "52px", borderRadius: "12px", border: on ? `2px solid ${COLORS.ink}` : `1.5px solid ${COLORS.border}`, background: on ? COLORS.ledgerGreen : COLORS.cardBg, color: on ? COLORS.textOnAccent : COLORS.ink, font: "700 15px Inter, sans-serif", cursor: "pointer" });
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "8px" }}>
      <div role="group" aria-label="When was the visit?" style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "8px" }}>
        <button type="button" aria-pressed={value.mode === "now"} onClick={() => onChange({ ...value, mode: "now" })} style={big(value.mode === "now")}>{value.mode === "now" ? "✓ " : ""}Now</button>
        <button type="button" aria-pressed={value.mode === "earlier"} onClick={() => onChange({ ...value, mode: "earlier" })} style={big(value.mode === "earlier")}>{value.mode === "earlier" ? "✓ " : ""}Earlier day</button>
      </div>
      {value.mode === "earlier" && (
        <div style={{ background: COLORS.cardBg, border: `1.5px solid ${COLORS.brass}`, borderRadius: "12px", padding: "12px", display: "flex", flexDirection: "column", gap: "10px" }}>
          <div role="group" aria-label="Which day?" style={{ display: "flex", flexWrap: "wrap", gap: "6px" }}>
            {Array.from({ length: DAYS }, (_, i) => i + 1).map((n) => {
              const d = dayOf(n), on = value.daysAgo === n;
              return (
                <button key={n} type="button" aria-pressed={on} onClick={() => onChange({ ...value, daysAgo: n })}
                  style={{ minHeight: "44px", minWidth: "60px", padding: "4px 10px", borderRadius: "10px", border: `1.5px solid ${on ? COLORS.ledgerGreen : COLORS.border}`, background: on ? COLORS.ledgerGreen : "#FFFDF8", color: on ? COLORS.textOnAccent : COLORS.ink, display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", cursor: "pointer", fontFamily: "Inter, sans-serif" }}>
                  <b style={{ fontSize: "13px" }}>{n === 1 ? "Yesterday" : NAMES[d.getDay()]}</b>
                  <span style={{ fontSize: "11px" }}>{d.getDate()} {MONTHS[d.getMonth()]}</span>
                </button>
              );
            })}
          </div>
          <label style={{ display: "flex", alignItems: "center", gap: "10px", fontSize: "13px", fontWeight: 600 }}>Time (optional)
            <input type="time" value={value.time} onChange={(e) => onChange({ ...value, time: e.target.value })}
              style={{ height: "44px", width: "130px", border: `1.5px solid ${COLORS.border}`, borderRadius: "10px", background: "#FFFDF8", padding: "0 10px", font: "500 15px 'IBM Plex Mono', monospace", color: COLORS.ink }} />
          </label>
          <div style={{ fontSize: "12px", color: COLORS.inkSoft }}>Up to 7 days back. Older visits: ask your admin.</div>
        </div>
      )}
    </div>
  );
}
