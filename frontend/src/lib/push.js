// Owner alerts on this phone or computer (Web Push). On an iPhone, Safari
// only allows this for the site opened from the Home Screen (iOS 16.4+).
import { api } from "./api.js";
import { isNative } from "./native.js";

const BASE = import.meta.env.BASE_URL || "/";
export const isIOS = () => /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
export const isStandalone = () => window.matchMedia?.("(display-mode: standalone)").matches || navigator.standalone === true;
export const pushSupported = () => !isNative() && "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;

// What the settings sheet should say about phone alerts on this device.
export function pushStatus() {
  if (isNative()) return "android-app";
  if (isIOS() && !isStandalone()) return "ios-add-to-home";
  if (!pushSupported()) return "unsupported";
  if (Notification.permission === "denied") return "blocked";
  return Notification.permission === "granted" ? "granted" : "ask";
}

function urlB64ToUint8Array(b64) {
  const pad = "=".repeat((4 - (b64.length % 4)) % 4);
  const raw = atob((b64 + pad).replace(/-/g, "+").replace(/_/g, "/"));
  return Uint8Array.from([...raw].map((c) => c.charCodeAt(0)));
}

export async function registerWorker() {
  if (!pushSupported()) return null;
  return navigator.serviceWorker.register(`${BASE}sw.js`, { scope: BASE });
}

// Asks permission (must follow a tap), subscribes, tells the server.
export async function enablePush() {
  const reg = await registerWorker();
  if (!reg) throw new Error("This browser can't show alerts.");
  const perm = await Notification.requestPermission();
  if (perm !== "granted") throw new Error(perm === "denied" ? "Alerts are blocked for this site. Allow them in Settings → Notifications." : "Alerts were not allowed.");
  const { key } = await api.alertsVapidKey();
  const sub = (await reg.pushManager.getSubscription()) || (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: urlB64ToUint8Array(key) }));
  await api.subscribePush(sub.toJSON());
  return true;
}

export async function disablePush() {
  const reg = await navigator.serviceWorker?.getRegistration(BASE);
  const sub = await reg?.pushManager.getSubscription();
  if (sub) { await api.unsubscribePush(sub.endpoint).catch(() => {}); await sub.unsubscribe(); }
}
