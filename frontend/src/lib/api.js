const API_BASE = import.meta.env.VITE_API_BASE || "http://localhost:4100";

function getToken() {
  return localStorage.getItem("ss_token");
}

// A phone stays logged in for 60 days: when the 1-hour login runs out, the
// refresh token renews it quietly. Only one renewal runs at a time.
let renewing = null;
export function endSession() {
  localStorage.removeItem("ss_token");
  localStorage.removeItem("ss_refresh");
  localStorage.removeItem("ss_session");
  sessionStorage.setItem("ss_ended", "1");
  window.dispatchEvent(new Event("ss:session-ended"));
}
// true: renewed. false: the login has ended (removed, password reset, 60
// days unused). Throws when there is no signal - the login is kept.
export function renewLogin() {
  if (!renewing) {
    renewing = (async () => {
      const before = localStorage.getItem("ss_token");
      const refresh_token = localStorage.getItem("ss_refresh");
      if (!refresh_token) return false;
      for (let attempt = 0; attempt < 2; attempt++) {
        const res = await fetch(`${API_BASE}/auth/refresh`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ refresh_token }) });
        if (res.ok) {
          const r = await res.json();
          localStorage.setItem("ss_token", r.token);
          localStorage.setItem("ss_refresh", r.refresh_token);
          return true;
        }
        if (res.status === 409) { // renewed at the same moment elsewhere
          await new Promise((ok) => setTimeout(ok, 800));
          if (localStorage.getItem("ss_token") !== before) return true;
          continue;
        }
        return false;
      }
      return false;
    })().finally(() => { renewing = null; });
  }
  return renewing;
}

async function request(path, opts = {}, retried = false) {
  const { method = "GET", body, isMultipart = false } = opts;
  const headers = {};
  const token = getToken();
  if (token) headers.Authorization = `Bearer ${token}`;
  if (!isMultipart) headers["Content-Type"] = "application/json";

  const res = await fetch(`${API_BASE}${path}`, {
    method,
    headers,
    body: body ? (isMultipart ? body : JSON.stringify(body)) : undefined,
  });

  if (res.status === 401 && token && !retried && !path.startsWith("/auth/login")) {
    if (await renewLogin()) return request(path, opts, true);
    endSession();
    const err = new Error("Your login has ended. Please log in again.");
    err.status = 401;
    throw err;
  }
  if (!res.ok) {
    let message = `Request failed (${res.status})`;
    try {
      const data = await res.json();
      message = data.error || message;
    } catch { /* body wasn't JSON */ }
    const err = new Error(message);
    err.status = res.status;
    throw err;
  }
  if (res.status === 204) return null;
  return res.json();
}

export const api = {
  API_BASE,
  login: (phone, password) => request("/auth/login", { method: "POST", body: { phone, password } }),
  logout: (refresh_token) => request("/auth/logout", { method: "POST", body: { refresh_token } }),
  listUsers: () => request("/auth/users"),
  createUser: (payload) => request("/auth/users", { method: "POST", body: payload }),
  updateUser: (id, payload) => request(`/auth/users/${id}`, { method: "PATCH", body: payload }),
  resetUserPassword: (id, password) => request(`/auth/users/${id}/reset-password`, { method: "POST", body: { password } }),
  setAvailable: (available) => request("/auth/users/me/available", { method: "PATCH", body: { available } }),
  updateOrgProductList: (product_list) => request("/auth/organization", { method: "PATCH", body: { product_list } }),

  searchContacts: (q, limit) => request(`/contacts?${new URLSearchParams({ ...(q ? { q } : {}), ...(limit ? { limit } : {}) })}`),
  createContact: (payload) => request("/contacts", { method: "POST", body: payload }),

  getBoard: () => request("/pipeline/board"),
  createCard: (payload) => request("/pipeline", { method: "POST", body: payload }),
  moveCardStage: (id, stage, objection_reason) =>
    request(`/pipeline/${id}/stage`, { method: "PATCH", body: { stage, objection_reason } }),
  assignCard: (id, assigned_to) => request(`/pipeline/${id}/assign`, { method: "PATCH", body: { assigned_to } }),
  assignRoundRobin: (id, role) => request(`/pipeline/${id}/assign-round-robin`, { method: "POST", body: { role } }),

  submitFieldCapture: (formData) => request("/field-captures", { method: "POST", body: formData, isMultipart: true }),

  getInbox: (assignedToMe = false) => request(`/inbox${assignedToMe ? "?assigned_to_me=true" : ""}`),
  getUnreadCount: () => request("/inbox/unread-count"),
  markInboxRead: () => request("/inbox/mark-read", { method: "POST" }),

  getMyReminders: (includeSnoozed = false) => request(`/reminders/mine${includeSnoozed ? "?include_snoozed=1" : ""}`),
  createReminder: (payload) => request("/reminders", { method: "POST", body: payload }),
  snoozeReminder: (id, snoozed_until) => request(`/reminders/${id}/snooze`, { method: "PATCH", body: { snoozed_until } }),
  deleteReminder: (id) => request(`/reminders/${id}`, { method: "DELETE" }),
  completeReminder: (id) => request(`/reminders/${id}/complete`, { method: "PATCH" }),
  getOwnerReport: (from, to) => request(`/reports/owner?${new URLSearchParams({ from, to })}`),
  getReportDetails: (params) => request(`/reports/details?${new URLSearchParams(Object.fromEntries(Object.entries(params).filter(([, v]) => v != null && v !== "")))}`),
  getShopHistory: (contactId) => request(`/reports/shop/${contactId}`),
  transcribe: (formData) => request("/voice/transcribe", { method: "POST", body: formData, isMultipart: true }),
  getAlerts: () => request("/alerts"),
  markAlertSeen: (id) => request(`/alerts/${id}/seen`, { method: "POST" }),
  getAlertSettings: () => request("/alerts/settings"),
  saveAlertSettings: (kinds) => request("/alerts/settings", { method: "PUT", body: { kinds } }),
  alertsVapidKey: () => request("/alerts/vapid-public"),
  subscribePush: (subscription) => request("/alerts/subscribe", { method: "POST", body: { subscription } }),
  unsubscribePush: (endpoint) => request("/alerts/unsubscribe", { method: "POST", body: { endpoint } }),
  readCard: (formData) => request("/voice/read-card", { method: "POST", body: formData, isMultipart: true }),
};
