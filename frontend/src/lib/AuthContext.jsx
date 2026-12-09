import { createContext, useContext, useState, useCallback, useEffect } from "react";
import { api } from "./api.js";
import { LEDGER_VARS } from "../constants/theme.js";

const AuthContext = createContext(null);

function loadSession() {
  try {
    const raw = localStorage.getItem("ss_session");
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

// A vendor org's own branding overrides the accent color the moment its
// admin logs in - see theme.js's --color-orgAccent fallback chain. This
// is applied here, once, rather than by every page re-checking
// organization.primary_color.
function applyOrgBranding(organization) {
  const root = document.documentElement;
  Object.entries(LEDGER_VARS).forEach(([key, value]) => root.style.setProperty(key, value));
  if (organization?.primary_color) {
    root.style.setProperty("--color-orgAccent", organization.primary_color);
  } else {
    root.style.removeProperty("--color-orgAccent");
  }
}

export function AuthProvider({ children }) {
  const [session, setSession] = useState(loadSession);

  useEffect(() => {
    if (session?.organization) applyOrgBranding(session.organization);
  }, [session]);

  // The login ended (see api.js): show the login page. Unsent visits stay
  // on the phone and send after logging in again.
  useEffect(() => {
    const ended = () => setSession(null);
    window.addEventListener("ss:session-ended", ended);
    return () => window.removeEventListener("ss:session-ended", ended);
  }, []);

  const login = useCallback(async (phone, password) => {
    const { refresh_token, ...result } = await api.login(phone, password);
    localStorage.setItem("ss_token", result.token);
    localStorage.setItem("ss_refresh", refresh_token);
    localStorage.setItem("ss_session", JSON.stringify(result));
    sessionStorage.removeItem("ss_ended");
    setSession(result);
    return result;
  }, []);

  const logout = useCallback(() => {
    const refresh = localStorage.getItem("ss_refresh");
    if (refresh) api.logout(refresh).catch(() => {}); // ends it on the server too; offline is fine
    localStorage.removeItem("ss_refresh");
    localStorage.removeItem("ss_token");
    localStorage.removeItem("ss_session");
    setSession(null);
  }, []);

  const updateAvailable = useCallback((available) => {
    setSession((prev) => {
      if (!prev) return prev;
      const next = { ...prev, user: { ...prev.user, available } };
      localStorage.setItem("ss_session", JSON.stringify(next));
      return next;
    });
  }, []);

  // Applied after an admin edits the product list so the change shows up
  // immediately, without forcing a logout/login just to refresh the
  // cached session's organization data.
  const updateOrganization = useCallback((patch) => {
    setSession((prev) => {
      if (!prev) return prev;
      const next = { ...prev, organization: { ...prev.organization, ...patch } };
      localStorage.setItem("ss_session", JSON.stringify(next));
      return next;
    });
  }, []);

  return (
    <AuthContext.Provider value={{ session, user: session?.user, organization: session?.organization, login, logout, updateAvailable, updateOrganization }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used within AuthProvider");
  return ctx;
}
