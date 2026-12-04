import { useState, useEffect, useCallback } from "react";
import { api } from "../lib/api.js";
import { getSocket } from "../lib/socket.js";
import { COLORS, TYPE, SPACE, RADIUS } from "../constants/theme.js";
import Card from "../components/ui/Card.jsx";
import { scheduleFollowUps } from "../lib/native.js";

// A dot per kind of event (decoration only; the words say what happened).
const KIND_DOTS = {
  field_capture: "#1F5D46",
  card_moved: "#9C7A44",
  reminder_due: "#2A241C",
  assignment: "#6B6255",
  closed_won: "#1F5D46",
};

function timeAgo(iso) {
  const diffMs = Date.now() - new Date(iso).getTime();
  const mins = Math.floor(diffMs / 60000);
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins}m ago`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours}h ago`;
  return `${Math.floor(hours / 24)}d ago`;
}

export default function InboxPage() {
  const [tab, setTab] = useState("reminders"); // reminders | feed | mine
  const [items, setItems] = useState([]);
  const [reminders, setReminders] = useState([]);
  const [error, setError] = useState("");

  const refreshFeed = useCallback(() => {
    api.getInbox(tab === "mine").then(setItems).catch((e) => setError(e.message));
  }, [tab]);

  const refreshReminders = useCallback(() => {
    api.getMyReminders().then((list) => { setReminders(list); scheduleFollowUps(); }).catch((e) => setError(e.message));
  }, []);

  useEffect(() => {
    if (tab === "reminders") refreshReminders();
    else refreshFeed();
  }, [tab, refreshFeed, refreshReminders]);

  useEffect(() => {
    api.markInboxRead().catch(() => {});
    const socket = getSocket();
    const onNew = () => (tab === "reminders" ? refreshReminders() : refreshFeed());
    socket?.on("inbox:new", onNew);
    socket?.on("inbox:assigned", onNew);
    socket?.on("reminder:new", refreshReminders);
    return () => {
      socket?.off("inbox:new", onNew);
      socket?.off("inbox:assigned", onNew);
      socket?.off("reminder:new", refreshReminders);
    };
  }, [tab, refreshFeed, refreshReminders]);

  async function snooze(id, hours) {
    let until = new Date(Date.now() + hours * 3600 * 1000);
    if (hours === "tomorrow") { until = new Date(); until.setDate(until.getDate() + 1); until.setHours(10, 0, 0, 0); }
    until = until.toISOString();
    await api.snoozeReminder(id, until);
    refreshReminders();
  }

  async function complete(id) {
    await api.completeReminder(id);
    refreshReminders();
  }

  return (
    <div style={{ maxWidth: "560px", margin: "0 auto" }}>
      <h1 style={{ ...TYPE.title, marginBottom: SPACE.md }}>Inbox</h1>

      <div style={{ display: "flex", gap: SPACE.xs, marginBottom: SPACE.md }}>
        {[["reminders", `Follow-ups · ${reminders.length}`], ["feed", "Activity"], ["mine", "Assigned to me"]].map(([key, label]) => (
          <button
            key={key}
            onClick={() => setTab(key)}
            style={{
              ...TYPE.body, fontSize: "14px", fontWeight: 600, minHeight: "44px", padding: "0 14px", borderRadius: "999px",
              border: `1.5px solid ${tab === key ? COLORS.ledgerGreen : COLORS.border}`,
              background: tab === key ? COLORS.ledgerGreen : "transparent",
              color: tab === key ? COLORS.textOnAccent : COLORS.ink, cursor: "pointer",
            }}
          >
            {label}
          </button>
        ))}
      </div>

      {error && <div style={{ ...TYPE.body, color: COLORS.correction, marginBottom: SPACE.sm }}>{error}</div>}

      {tab === "reminders" ? (
        reminders.length === 0 ? (
          <EmptyState text="All follow-ups done. Each new one rings your phone at its time, even when the app is closed." />
        ) : (
          reminders.map((r) => {
            const due = new Date(r.due_at);
            const late = due.getTime() < Date.now();
            return (
              <Card key={r.id} style={{ padding: "12px 14px", marginBottom: SPACE.sm, display: "flex", flexDirection: "column", gap: "10px" }}>
                <div style={{ display: "flex", gap: "10px", alignItems: "flex-start" }}>
                  <div style={{ flex: "none", width: "56px", height: "44px", borderRadius: "10px", background: late ? COLORS.correction : COLORS.ink, color: COLORS.textOnAccent, display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", font: "600 13px 'IBM Plex Mono', monospace" }}>
                    {due.toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit", hour12: false })}
                    <span style={{ font: "700 10px Inter, sans-serif", letterSpacing: ".04em" }}>{late ? "LATE" : due.toDateString() === new Date().toDateString() ? "TODAY" : due.toLocaleDateString("en-IN", { day: "numeric", month: "short" }).toUpperCase()}</span>
                  </div>
                  <div style={{ display: "flex", flexDirection: "column", gap: "2px", minWidth: 0 }}>
                    <span style={{ fontSize: "15px", fontWeight: 700 }}>{r.contact_name || "Follow-up"}</span>
                    <span style={{ fontSize: "13px", lineHeight: 1.4, color: COLORS.inkSoft }}>{r.note || "Follow up"}</span>
                  </div>
                </div>
                <div style={{ display: "grid", gridTemplateColumns: "repeat(3, minmax(0, 1fr))", gap: "8px" }}>
                  <button type="button" onClick={() => complete(r.id)} style={{ height: "44px", borderRadius: "10px", border: "none", background: COLORS.ledgerGreen, color: COLORS.textOnAccent, font: "600 14px Inter, sans-serif", cursor: "pointer" }}>✓ Done</button>
                  <button type="button" onClick={() => snooze(r.id, 1)} style={{ height: "44px", borderRadius: "10px", border: `1.5px solid ${COLORS.border}`, background: COLORS.parchment, font: "600 14px Inter, sans-serif", cursor: "pointer" }}>+1 hour</button>
                  <button type="button" onClick={() => snooze(r.id, "tomorrow")} style={{ height: "44px", borderRadius: "10px", border: `1.5px solid ${COLORS.border}`, background: COLORS.parchment, font: "600 14px Inter, sans-serif", cursor: "pointer" }}>Tomorrow</button>
                </div>
              </Card>
            );
          })
        )
      ) : items.length === 0 ? (
        <EmptyState text="Nothing here yet." />
      ) : (
        items.map((item) => (
          <Card key={item.id} style={{ padding: SPACE.md, marginBottom: SPACE.sm, display: "flex", gap: SPACE.sm, alignItems: "flex-start" }}>
            <span aria-hidden="true" style={{ flex: "none", width: "10px", height: "10px", marginTop: "6px", borderRadius: "5px", background: KIND_DOTS[item.kind] || "#6B6255" }} />
            <div style={{ flex: 1 }}>
              <div style={{ ...TYPE.body }}>{item.summary}</div>
              <div style={{ ...TYPE.body, fontSize: "11.5px", color: COLORS.inkSoft }}>{timeAgo(item.created_at)}</div>
            </div>
          </Card>
        ))
      )}
    </div>
  );
}

function EmptyState({ text }) {
  return (
    <div style={{ ...TYPE.body, color: COLORS.inkSoft, textAlign: "center", padding: SPACE.xl, border: `1.5px dashed ${COLORS.border}`, borderRadius: RADIUS }}>
      {text}
    </div>
  );
}
