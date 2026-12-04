import { useState } from "react";
import { COLORS } from "../constants/theme.js";
import { useAuth } from "../lib/AuthContext.jsx";

// Fallback only for a cached session from before organizations.product_list
// existed (see migration 003) - normal operation always has a real list
// from the org. Each org now edits its own list from the Team page, so a
// vendor reselling their own hardware sees their own products here, not
// SoulvAI/Accura's.
const FALLBACK_PRODUCTS = ["Accura Lite", "Accura Pro", "POS Terminal", "GST Filing Add-on", "Tally Migration"];

export default function ProductChips({ selected, onChange }) {
  const { organization } = useAuth();
  const [customInput, setCustomInput] = useState("");
  const [showOther, setShowOther] = useState(false);
  const orgProducts = organization?.product_list?.length ? organization.product_list : FALLBACK_PRODUCTS;
  const allOptions = Array.from(new Set([...orgProducts, ...selected]));

  function toggle(product) {
    if (selected.includes(product)) onChange(selected.filter((p) => p !== product));
    else onChange([...selected, product]);
  }

  function addCustom() {
    const trimmed = customInput.trim();
    if (!trimmed) return;
    if (!selected.includes(trimmed)) onChange([...selected, trimmed]);
    setCustomInput("");
  }

  return (
    <div style={{ display: "flex", flexWrap: "wrap", gap: "8px" }}>
      {allOptions.map((product) => {
        const active = selected.includes(product);
        return (
          <button
            key={product}
            type="button"
            aria-pressed={active}
            onClick={() => toggle(product)}
            style={{
              height: "40px", padding: "0 14px", borderRadius: "20px", cursor: "pointer",
              border: `1.5px solid ${active ? COLORS.ledgerGreen : COLORS.border}`,
              background: active ? COLORS.ledgerGreen : COLORS.cardBg,
              color: active ? COLORS.textOnAccent : COLORS.ink,
              font: "600 14px Inter, sans-serif",
            }}
          >
            {active ? "✓ " : ""}{product}
          </button>
        );
      })}
      {showOther ? (
        <div style={{ display: "flex", gap: "8px", width: "100%" }}>
          <input
            value={customInput}
            onChange={(e) => setCustomInput(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && addCustom()}
            placeholder="Other product"
            aria-label="Other product"
            autoFocus
            style={{ flex: 1, height: "44px", padding: "0 12px", borderRadius: "10px", border: `1.5px solid ${COLORS.border}`, background: COLORS.cardBg, font: "500 15px Inter, sans-serif" }}
          />
          <button type="button" onClick={() => { addCustom(); setShowOther(false); }} style={{ height: "44px", padding: "0 16px", borderRadius: "10px", border: "none", background: COLORS.ledgerGreen, color: COLORS.textOnAccent, font: "600 14px Inter, sans-serif", cursor: "pointer" }}>
            Add
          </button>
        </div>
      ) : (
        <button type="button" onClick={() => setShowOther(true)} style={{ height: "40px", padding: "0 14px", borderRadius: "20px", border: `1.5px dashed ${COLORS.border}`, background: "transparent", color: COLORS.ink, font: "600 14px Inter, sans-serif", cursor: "pointer" }}>
          + Other
        </button>
      )}
    </div>
  );
}
