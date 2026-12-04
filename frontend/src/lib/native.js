// Android-only behaviour. On the website every function here does nothing.
//
// Follow-ups ring the phone at their time, app open or closed, using
// Android's own scheduled notifications (no server push needed, so they
// ring with no signal too). An alarm-style channel makes a sound even in
// the pocket, and a follow-up keeps ringing every 2 minutes, five times,
// until the salesperson taps "I'm on it" or "Snooze 15 min".
import { Capacitor } from "@capacitor/core";
import { api } from "./api.js";

export const isNative = () => Capacitor.isNativePlatform();
const REPEATS = 5;
const GAP_MS = 2 * 60_000;

function baseId(uuid) {
  let h = 0;
  for (const ch of uuid) h = (h * 31 + ch.charCodeAt(0)) | 0;
  return Math.abs(h % 100_000_000) * 10; // room for the repeats: id+0..id+4
}

let LN = null;
async function plugin() {
  if (!isNative()) return null;
  if (!LN) {
    LN = (await import("@capacitor/local-notifications")).LocalNotifications;
    await LN.createChannel({ id: "followups", name: "Follow-ups", description: "Rings at each follow-up time", importance: 5, visibility: 1, vibration: true });
    await LN.registerActionTypes({ types: [{ id: "followup", actions: [
      { id: "done", title: "I'm on it" },
      { id: "snooze", title: "Snooze 15 min" },
    ] }] });
    LN.addListener("localNotificationActionPerformed", async ({ actionId, notification }) => {
      const rid = notification.extra?.reminderId;
      if (!rid) return;
      await cancelFor(rid);
      try {
        if (actionId === "snooze") await api.snoozeReminder(rid, new Date(Date.now() + 15 * 60_000).toISOString());
        else await api.completeReminder(rid);
      } catch { /* offline: it rings again next time the list is refreshed */ }
      scheduleFollowUps();
    });
  }
  return LN;
}

// A one-off notification right now (e.g. "Added to your calendar").
export async function notifyNow(title, body) {
  const ln = await plugin();
  if (!ln) return;
  await ln.schedule({ notifications: [{ id: Math.floor(Math.random() * 1e9), channelId: "followups", title, body, schedule: { at: new Date(Date.now() + 1000) } }] });
}

export async function askNotificationPermission() {
  const ln = await plugin();
  if (!ln) return "web";
  const p = await ln.requestPermissions();
  return p.display;
}

async function cancelFor(reminderId) {
  const ln = await plugin();
  if (!ln) return;
  const id = baseId(reminderId);
  await ln.cancel({ notifications: Array.from({ length: REPEATS }, (_, i) => ({ id: id + i })) });
}

// Re-plans every pending follow-up on the phone from the server's list.
// Called at start, after any follow-up changes, and when the app returns
// to the foreground.
export async function scheduleFollowUps(list) {
  const ln = await plugin();
  if (!ln) return;
  let reminders = list;
  if (!reminders) { try { reminders = await api.getMyReminders(true); } catch { return; } }
  const pending = await ln.getPending();
  if (pending.notifications.length) await ln.cancel({ notifications: pending.notifications.map((n) => ({ id: n.id })) });
  const now = Date.now();
  const notifications = [];
  for (const r of reminders) {
    const due = Math.max(Date.parse(r.snoozed_until || r.due_at), now + 5_000);
    for (let i = 0; i < REPEATS; i++) {
      notifications.push({
        id: baseId(r.id) + i,
        channelId: "followups",
        title: r.contact_name || "Follow-up",
        body: r.note || "Follow-up due now",
        schedule: { at: new Date(due + i * GAP_MS), allowWhileIdle: true },
        actionTypeId: "followup",
        extra: { reminderId: r.id },
        ongoing: false,
        autoCancel: true,
      });
    }
  }
  if (notifications.length) await ln.schedule({ notifications: notifications.slice(0, 400) });
}
