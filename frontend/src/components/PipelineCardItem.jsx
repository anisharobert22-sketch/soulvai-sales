import { COLORS, TYPE, SPACE, TEMPERATURE_STYLE, STAGES, STAGE_LABELS } from "../constants/theme.js";
import Card from "./ui/Card.jsx";
import TempMark from "./TempMark.jsx";

// "Number as the button: Call, WhatsApp, Copy sheet" - one tap dials or
// opens WhatsApp directly via tel:/wa.me links (no in-app dialer to
// build or maintain), and Copy sheet puts a plain-text summary on the
// clipboard for pasting into whatever the salesperson already uses.
function buildSheetText(card) {
  const lines = [
    `${card.contact_name}${card.contact_phone ? ` (${card.contact_phone})` : ""}`,
    `Stage: ${STAGE_LABELS[card.stage]}`,
    card.value > 0 ? `Value: ₹${Number(card.value).toLocaleString("en-IN")}` : null,
    card.products?.length ? `Interested in: ${card.products.join(", ")}` : null,
    card.temperature ? `Temperature: ${card.temperature}` : null,
  ].filter(Boolean);
  return lines.join("\n");
}

export default function PipelineCardItem({ card, draggable, onDragStart, onMoveStage, onCopyFeedback }) {
  const rottingStyle = card.rotting ? { borderColor: COLORS.amber, borderWidth: "2px" } : {};

  async function handleCopy() {
    await navigator.clipboard.writeText(buildSheetText(card));
    onCopyFeedback?.();
  }

  const t = card.temperature ? TEMPERATURE_STYLE[card.temperature] : null;
  const idx = STAGES.indexOf(card.stage);
  const next = idx >= 0 && idx < STAGES.indexOf("closed_won") ? STAGES[idx + 1] : null;
  const idleDays = card.last_activity_at ? Math.floor((Date.now() - Date.parse(card.last_activity_at)) / 864e5) : null;
  const iconBtn = { width: "44px", height: "44px", borderRadius: "10px", border: `1.5px solid ${COLORS.border}`, background: COLORS.parchment, display: "flex", alignItems: "center", justifyContent: "center", textDecoration: "none", cursor: "pointer", flex: "none" };

  return (
    <Card
      draggable={draggable}
      onDragStart={(e) => onDragStart?.(e, card)}
      style={{ padding: "12px 14px", marginBottom: SPACE.sm, cursor: draggable ? "grab" : "default", display: "flex", flexDirection: "column", gap: "8px" }}
    >
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: "8px" }}>
        <div style={{ display: "flex", flexDirection: "column", gap: "2px", minWidth: 0 }}>
          <span style={{ fontSize: "15px", fontWeight: 700 }}>{card.contact_name}</span>
          <span style={{ fontSize: "12px", color: COLORS.inkSoft }}>
            {[card.products?.join(", "), card.value > 0 ? `₹${Number(card.value).toLocaleString("en-IN")}` : null].filter(Boolean).join(" · ") || STAGE_LABELS[card.stage]}
          </span>
        </div>
        {t && (
          <span style={{ flex: "none", height: "26px", padding: "0 10px", borderRadius: "13px", background: t.bg, color: t.fg, fontSize: "12px", fontWeight: 700, display: "flex", alignItems: "center", gap: "4px" }}>
            <TempMark kind={card.temperature} size={12} />{t.label}
          </span>
        )}
      </div>
      {card.rotting && (
        <div style={{ display: "flex", alignItems: "center", gap: "6px", fontSize: "12px", fontWeight: 600, color: COLORS.correction }}>
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><circle cx="12" cy="12" r="9" /><path d="M12 7v5l3 2" /></svg>
          {idleDays ? `No activity for ${idleDays} days` : "No activity in a while"}
        </div>
      )}
      {card.stage === "closed_lost" && card.objection_reason && (
        <div style={{ ...TYPE.body, fontSize: "12.5px", color: COLORS.correction, fontStyle: "italic" }}>Lost: "{card.objection_reason}"</div>
      )}

      <div style={{ display: "flex", gap: "8px" }}>
        {card.contact_phone && (
          <>
            <a href={`tel:${card.contact_phone}`} aria-label={`Call ${card.contact_name}`} style={iconBtn}>
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke={COLORS.ledgerGreen} strokeWidth="2" aria-hidden="true"><path d="M5 4h4l2 5-2.5 1.5a11 11 0 005 5L15 13l5 2v4a2 2 0 01-2 2A16 16 0 013 6a2 2 0 012-2" /></svg>
            </a>
            <a href={`https://wa.me/${card.contact_phone.replace(/[^0-9]/g, "")}`} target="_blank" rel="noreferrer" aria-label={`WhatsApp ${card.contact_name}`} style={iconBtn}>
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke={COLORS.ledgerGreen} strokeWidth="2" aria-hidden="true"><path d="M4 20l1.3-4A8 8 0 1112 20a8 8 0 01-4-1z" /></svg>
            </a>
          </>
        )}
        <button type="button" onClick={handleCopy} aria-label="Copy summary" style={iconBtn}>
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke={COLORS.ink} strokeWidth="2" aria-hidden="true"><rect x="8" y="8" width="12" height="12" rx="2" /><path d="M16 8V5a1 1 0 00-1-1H5a1 1 0 00-1 1v10a1 1 0 001 1h3" /></svg>
        </button>
        {onMoveStage && next && (
          <button type="button" onClick={() => onMoveStage(card, next)} style={{ flex: 1, height: "44px", borderRadius: "10px", border: "none", background: COLORS.ledgerGreen, color: COLORS.textOnAccent, font: "600 14px Inter, sans-serif", cursor: "pointer" }}>
            Move to {STAGE_LABELS[next]}
          </button>
        )}
      </div>
      {onMoveStage && (
        <label style={{ display: "flex", alignItems: "center", gap: "8px", fontSize: "12px", color: COLORS.inkSoft }}>
          Or move to
          <select value={card.stage} onChange={(e) => onMoveStage(card, e.target.value)}
            style={{ flex: 1, height: "40px", padding: "0 8px", borderRadius: "8px", border: `1px solid ${COLORS.border}`, background: COLORS.cardBg, font: "500 14px Inter, sans-serif" }}>
            {STAGES.map((s) => (<option key={s} value={s}>{STAGE_LABELS[s]}</option>))}
          </select>
        </label>
      )}
    </Card>
  );
}
