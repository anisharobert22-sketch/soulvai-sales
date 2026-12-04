import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useAuth } from "../lib/AuthContext.jsx";
import { api } from "../lib/api.js";
import { disconnectSocket } from "../lib/socket.js";
import { allItems, onChange, syncNow } from "../lib/outbox.js";
import { COLORS } from "../constants/theme.js";

const btn = { height: "52px", borderRadius: "12px", font: "600 15px Inter, sans-serif", cursor: "pointer", width: "100%" };

export default function MePage() {
  const { user, organization, logout, updateAvailable } = useAuth();
  const navigate = useNavigate();
  const [waiting, setWaiting] = useState([]);

  useEffect(() => {
    const load = async () => setWaiting((await allItems()).filter((i) => i.status !== "sent"));
    load();
    return onChange(load);
  }, []);

  async function doLogout() {
    // Logging out with unsent visits would strand them on the phone.
    if (waiting.length) return;
    disconnectSocket();
    logout();
    navigate("/login");
  }

  async function toggleAvailable() {
    const next = !user.available;
    await api.setAvailable(next);
    updateAvailable(next);
  }

  return (
    <div style={{ maxWidth: "480px", margin: "0 auto", display: "flex", flexDirection: "column", gap: "14px", fontFamily: "Inter, sans-serif", color: COLORS.ink }}>
      <h1 style={{ margin: 0, font: "600 24px Fraunces, Georgia, serif" }}>Me</h1>
      <div style={{ background: COLORS.cardBg, border: `1px solid ${COLORS.border}`, borderRadius: "12px", padding: "14px" }}>
        <div style={{ fontSize: "17px", fontWeight: 700 }}>{user?.name}</div>
        <div style={{ fontSize: "13px", color: COLORS.inkSoft, textTransform: "capitalize" }}>{user?.role} · {organization?.display_name || organization?.name}</div>
      </div>

      <div style={{ background: COLORS.cardBg, border: `1px solid ${COLORS.border}`, borderRadius: "12px", padding: "14px", display: "flex", flexDirection: "column", gap: "10px" }}>
        <div style={{ fontSize: "15px", fontWeight: 700 }}>
          {waiting.length ? `${waiting.length} item${waiting.length === 1 ? "" : "s"} waiting to send ✓` : "Everything is sent ✓✓"}
        </div>
        {waiting.length > 0 && (
          <>
            <div style={{ fontSize: "13px", color: COLORS.inkSoft, lineHeight: 1.45 }}>
              They send by themselves when there is signal.{waiting[0].error ? ` Last try: ${waiting[0].error}.` : ""}
            </div>
            <button type="button" onClick={() => syncNow()} style={{ ...btn, border: "none", background: COLORS.ledgerGreen, color: COLORS.textOnAccent }}>Send now</button>
          </>
        )}
      </div>

      {user?.role === "cce" && (
        <button type="button" onClick={toggleAvailable} aria-pressed={!!user.available}
          style={{ ...btn, border: `1.5px solid ${COLORS.border}`, background: COLORS.cardBg, color: COLORS.ink }}>
          {user.available ? "✓ Available for new leads" : "Not taking new leads · tap to turn on"}
        </button>
      )}
      {user?.role === "admin" && (
        <button type="button" onClick={() => navigate("/owner")} style={{ ...btn, border: "none", background: COLORS.ink, color: COLORS.textOnAccent }}>Owner view · live map and reports</button>
      )}
      {user?.role === "admin" && (
        <button type="button" onClick={() => navigate("/team")} style={{ ...btn, border: `1.5px solid ${COLORS.border}`, background: COLORS.cardBg, color: COLORS.ink }}>Team and products</button>
      )}

      <button type="button" onClick={doLogout} disabled={waiting.length > 0}
        style={{ ...btn, border: `1.5px solid ${COLORS.correction}`, background: "transparent", color: COLORS.correction, opacity: waiting.length ? 0.6 : 1, cursor: waiting.length ? "not-allowed" : "pointer" }}>
        Log out
      </button>
      {waiting.length > 0 && <div style={{ fontSize: "13px", color: COLORS.inkSoft }}>Log out is off until everything is sent, so no visit is lost.</div>}
    </div>
  );
}
