// Voice note -> calendar. When a visit's transcript names a meeting time
// ("he asked to meet tomorrow 11 am"), the app adds it by itself:
//   - to the phone's own calendar (Android app only; it lands in whatever
//     calendar the phone syncs, usually the salesperson's Google Calendar),
//     one hour long, with an alert 30 minutes before, and
//   - as a follow-up in SoulvAI Sales, which rings at the meeting time and
//     shows on the owner view.
// Both can be undone with one tap.
import { api } from "./api.js";
import { isNative, notifyNow } from "./native.js";
import { allItems, newId, queueReminder, removeItem } from "./outbox.js";

let Cal = null;
async function calendar() {
  if (!isNative()) return null;
  if (!Cal) Cal = (await import("@ebarooni/capacitor-calendar")).CapacitorCalendar;
  return Cal;
}

// "granted" | "denied" | "web"
export async function calendarAccess() {
  const c = await calendar();
  if (!c) return "web";
  try {
    const { result } = await c.requestFullCalendarAccess();
    return result === "granted" ? "granted" : "denied";
  } catch { return "denied"; }
}

export function fmtMeeting(iso) {
  const d = new Date(iso);
  return `${d.toLocaleDateString("en-IN", { weekday: "short", day: "numeric", month: "short" })} ${d.toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit", hour12: false })}`;
}

// Returns a handle for undoMeeting, and what happened: { calendar: "added" | "denied" | "web" | "failed" }.
export async function addMeeting({ contact, whenIso, note, geo, title: givenTitle }) {
  const start = Date.parse(whenIso);
  const title = givenTitle || `Meeting with ${contact.name}`;
  const reminderId = newId();
  await queueReminder({ client_id: reminderId, contact_id: contact.id, due_at: whenIso, note: `${title}${note ? ` — ${note.slice(0, 140)}` : ""}` }, contact.name);

  let eventId = null;
  let cal = "web";
  const c = await calendar();
  if (c) {
    cal = await calendarAccess();
    if (cal === "granted") {
      try {
        const r = await c.createEvent({
          title,
          startDate: start,
          endDate: start + 3600_000,
          location: geo ? `${geo.lat.toFixed(6)},${geo.lng.toFixed(6)}` : undefined,
          description: [contact.phone ? `Phone: ${contact.phone}` : null, note ? `From the visit note: ${note}` : null, "Added by SoulvAI Sales"].filter(Boolean).join("\n"),
          alerts: [-30],
        });
        eventId = r.id;
        cal = eventId ? "added" : "failed";
      } catch { cal = "failed"; }
    }
  }
  return { handle: { eventId, reminderId }, calendar: cal };
}

export async function undoMeeting({ eventId, reminderId }) {
  const c = await calendar();
  if (c && eventId) { try { await c.deleteEvent({ id: eventId }); } catch { /* already removed by hand */ } }
  const item = (await allItems()).find((i) => i.client_id === reminderId);
  if (item && item.status !== "sent") await removeItem(reminderId);
  else if (item?.server_id) { try { await api.deleteReminder(item.server_id); } catch { /* offline: leave it; they can mark it Done */ } }
}

// A visit recorded with no signal gets its transcript only after it sends.
// If that transcript names a meeting time, add it now and tell the salesperson.
export async function onCaptureSent(item, res) {
  const p = item.payload;
  if (!isNative() || p.followup_handled || !res?.followup || Date.parse(res.followup) <= Date.now()) return;
  const contact = { id: res.contact_id, name: item.label, phone: p.contact_phone };
  const { calendar: cal } = await addMeeting({ contact, whenIso: res.followup, note: res.transcript_en || res.transcript, geo: p.geo });
  await notifyNow(
    cal === "added" ? "Added to your calendar" : "Follow-up added",
    `Meeting with ${item.label}, ${fmtMeeting(res.followup)}. Open Inbox to change or remove it.`
  );
}
