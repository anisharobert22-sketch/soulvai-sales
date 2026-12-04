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
  const [failed, setFailed] = useState([]);

  useEffect(() => {
    const load = async () => {
      const all = await allItems();
      setWaiting(all.filter((i) => i.status === "saved"));
      setFailed(all.filter((i) => i.status === "failed"));
    };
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

      {failed.length > 0 && (
        <div role="alert" style={{ background: "#F6E1DE", border: `1px solid ${COLORS.correction}`, borderRadius: "12px", padding: "12px 14px", display: "flex", flexDirection: "column", gap: "6px" }}>
          <div style={{ fontSize: "15px", fontWeight: 700, color: COLORS.correction }}>{failed.length} item{failed.length === 1 ? "" : "s"} could not be saved</div>
          {failed.slice(0, 5).map((f) => (
            <div key={f.client_id} style={{ fontSize: "13px", lineHeight: 1.4 }}><b>{f.label}</b> — {f.error}</div>
          ))}
          <div style={{ fontSize: "12px", color: COLORS.inkSoft }}>Everything else kept sending. Tell your admin if this keeps happening.</div>
        </div>
      )}

      {user ? (
        <button type="button" onClick={() => navigate("/owner")} style={{ ...btn, border: "none", background: COLORS.ink, color: COLORS.textOnAccent }}>
          {user?.role === "admin" ? "Owner view · live map and reports" : "My numbers"}
        </button>
      ) : null}

      {user?.role === "cce" && (
        <button type="button" onClick={toggleAvailable} aria-pressed={!!user.available}
          style={{ ...btn, border: `1.5px solid ${COLORS.border}`, background: COLORS.cardBg, color: COLORS.ink }}>
          {user.available ? "✓ Available for new leads" : "Not taking new leads · tap to turn on"}
        </button>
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
