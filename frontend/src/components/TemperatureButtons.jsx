import { COLORS, TEMPERATURE_STYLE } from "../constants/theme.js";
import TempMark from "./TempMark.jsx";

// One of exactly three buttons, no typing: the salesperson is standing in
// a shop doorway. Each shows a symbol and a word, not colour alone.
export default function TemperatureButtons({ value, onChange }) {
  return (
    <div style={{ display: "grid", gridTemplateColumns: "repeat(3, minmax(0, 1fr))", gap: "8px" }} role="group" aria-label="How interested">
      {["cold", "warm", "hot"].map((k) => {
        const t = TEMPERATURE_STYLE[k];
        const on = value === k;
        return (
          <button
            key={k}
            type="button"
            aria-pressed={on}
            onClick={() => onChange(k)}
            style={{
              height: "64px", borderRadius: "12px", cursor: "pointer",
              border: on ? `2px solid ${COLORS.ink}` : `1.5px solid ${COLORS.border}`,
              background: on ? t.onBg : COLORS.cardBg, color: on ? t.onFg : t.fg,
              display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", gap: "2px",
              font: "700 15px Inter, sans-serif",
            }}
          >
            <TempMark kind={k} size={18} />{t.label}
          </button>
        );
      })}
    </div>
  );
}
