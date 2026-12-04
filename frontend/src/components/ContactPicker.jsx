import { useState, useEffect, useRef } from "react";
import { api } from "../lib/api.js";
import { COLORS } from "../constants/theme.js";
import { newId, queueContact, searchContactsOffline } from "../lib/outbox.js";

// Search-and-pick, with "New contact" right here because many visits are
// to someone not in the book yet. With no signal it searches the copy of
// the contact book kept on the phone, and a new contact is saved on the
// phone and sent before the visit that uses it.
export default function ContactPicker({ selected, onSelect }) {
  const [query, setQuery] = useState("");
  const [results, setResults] = useState([]);
  const [adding, setAdding] = useState(false);
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const timer = useRef(null);

  useEffect(() => {
    if (selected) return;
    clearTimeout(timer.current);
    if (!query.trim()) { setResults([]); return; }
    timer.current = setTimeout(async () => {
      try {
        if (!navigator.onLine) throw new Error("offline");
        setResults(await api.searchContacts(query));
      } catch {
        setResults(await searchContactsOffline(query));
      }
    }, 250);
    return () => clearTimeout(timer.current);
  }, [query, selected]);

  async function create() {
    if (!name.trim()) return;
    const client_id = newId();
    await queueContact({ client_id, name: name.trim(), phone: phone.trim() || undefined });
    onSelect({ id: "local:" + client_id, name: name.trim(), phone: phone.trim(), pending: true });
    setAdding(false); setName(""); setPhone(""); setQuery("");
  }

  const field = { height: "52px", border: `1.5px solid ${COLORS.border}`, borderRadius: "12px", background: COLORS.cardBg, padding: "0 12px", font: "500 16px Inter, sans-serif", color: COLORS.ink, width: "100%", boxSizing: "border-box" };
  const smallBtn = { height: "44px", padding: "0 12px", border: "none", background: "transparent", font: "600 14px Inter, sans-serif", color: COLORS.ledgerGreen, cursor: "pointer" };

  if (selected) {
    return (
      <div style={{ display: "flex", alignItems: "center", gap: "10px", minHeight: "52px", border: `1.5px solid ${COLORS.ledgerGreen}`, borderRadius: "12px", background: COLORS.cardBg, padding: "0 4px 0 12px" }}>
        <div style={{ flex: 1, display: "flex", flexDirection: "column", minWidth: 0 }}>
          <span style={{ fontSize: "15px", fontWeight: 600 }}>{selected.name}</span>
          <span style={{ fontSize: "12px", color: COLORS.inkSoft }}>{[selected.phone, selected.pending ? "new · sends with the visit" : null].filter(Boolean).join(" · ") || "No phone number"}</span>
        </div>
        <button type="button" onClick={() => onSelect(null)} style={smallBtn}>Change</button>
      </div>
    );
  }

  if (adding) {
    return (
      <div style={{ display: "flex", flexDirection: "column", gap: "8px" }}>
        <label style={{ display: "flex", flexDirection: "column", gap: "4px", fontSize: "13px", fontWeight: 600 }}>Shop or person name
          <input value={name} onChange={(e) => setName(e.target.value)} autoFocus style={field} />
        </label>
        <label style={{ display: "flex", flexDirection: "column", gap: "4px", fontSize: "13px", fontWeight: 600 }}>Mobile number (optional)
          <input type="tel" inputMode="numeric" value={phone} onChange={(e) => setPhone(e.target.value)} style={field} />
        </label>
        <div style={{ display: "grid", gridTemplateColumns: "1fr 2fr", gap: "8px" }}>
          <button type="button" onClick={() => setAdding(false)} style={{ height: "48px", borderRadius: "10px", border: `1.5px solid ${COLORS.border}`, background: COLORS.parchment, font: "600 14px Inter, sans-serif", cursor: "pointer" }}>Cancel</button>
          <button type="button" onClick={create} disabled={!name.trim()} style={{ height: "48px", borderRadius: "10px", border: "none", background: name.trim() ? COLORS.ledgerGreen : COLORS.border, color: name.trim() ? COLORS.textOnAccent : COLORS.ink, font: "600 14px Inter, sans-serif", cursor: "pointer" }}>
            {name.trim() ? "Add and pick" : "Type a name first"}
          </button>
        </div>
      </div>
    );
  }

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "6px" }}>
      <div style={{ display: "flex", gap: "8px" }}>
        <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search name or mobile" aria-label="Search contacts" style={{ ...field, flex: 1 }} />
        <button type="button" onClick={() => { setAdding(true); setName(query); }} style={{ height: "52px", padding: "0 14px", borderRadius: "12px", border: `1.5px solid ${COLORS.ledgerGreen}`, background: COLORS.cardBg, color: COLORS.ledgerGreen, font: "600 14px Inter, sans-serif", cursor: "pointer", whiteSpace: "nowrap" }}>+ New</button>
      </div>
      {results.length > 0 && (
        <div style={{ border: `1.5px solid ${COLORS.border}`, borderRadius: "12px", overflow: "hidden", maxHeight: "176px", overflowY: "auto" }}>
          {results.map((c) => (
            <button key={c.id} type="button" onClick={() => onSelect(c)}
              style={{ display: "flex", flexDirection: "column", alignItems: "flex-start", justifyContent: "center", width: "100%", minHeight: "44px", padding: "4px 12px", background: COLORS.cardBg, border: "none", borderBottom: `1px solid ${COLORS.border}`, cursor: "pointer", textAlign: "left" }}>
              <span style={{ font: "600 15px Inter, sans-serif", color: COLORS.ink }}>{c.name}</span>
              {(c.phone || c.pending) && <span style={{ font: "400 12px Inter, sans-serif", color: COLORS.inkSoft }}>{[c.phone, c.pending ? "new, not sent yet" : null].filter(Boolean).join(" · ")}</span>}
            </button>
          ))}
        </div>
      )}
      {query.trim() && results.length === 0 && (
        <div style={{ fontSize: "13px", color: COLORS.inkSoft }}>No one found{navigator.onLine ? "" : " in the contacts saved on this phone"}. Tap + New to add them.</div>
      )}
    </div>
  );
}
