import { NavLink, useNavigate } from "react-router-dom";
import { useAuth } from "../lib/AuthContext.jsx";
import { useViewportTier } from "../lib/useViewportTier.js";
import { COLORS, TYPE, SPACE, FONTS } from "../constants/theme.js";
import { api } from "../lib/api.js";
import { useEffect, useState } from "react";
import { disconnectSocket, getSocket } from "../lib/socket.js";

const Icon = ({ d, children }) => (
  <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    {d ? <path d={d} /> : children}
  </svg>
);
const ICONS = {
  capture: <Icon d="M12 5v14M5 12h14" />,
  board: <Icon><rect x="3" y="4" width="5" height="16" rx="1" /><rect x="10" y="4" width="5" height="11" rx="1" /><rect x="17" y="4" width="4" height="7" rx="1" /></Icon>,
  inbox: <Icon d="M4 13h4l2 3h4l2-3h4M4 13l2-8h12l2 8v6H4z" />,
  team: <Icon><circle cx="9" cy="8" r="3.5" /><path d="M2.5 20c1-3.5 3.5-5.5 6.5-5.5s5.5 2 6.5 5.5M16 4.5a3.5 3.5 0 010 7M18 14.5c2 .8 3.2 2.6 3.7 5.5" /></Icon>,
  me: <Icon><circle cx="12" cy="8" r="4" /><path d="M4 21c1.5-4 4.5-6 8-6s6.5 2 8 6" /></Icon>,
};

const NAV_ITEMS = [
  { to: "/capture", label: "Log visit", icon: ICONS.capture },
  { to: "/board", label: "Pipeline", icon: ICONS.board },
  { to: "/inbox", label: "Inbox", icon: ICONS.inbox },
];

const ADMIN_NAV_ITEMS = [
  { to: "/owner", label: "Owner view", icon: <Icon><path d="M12 21s-7-6.2-7-11a7 7 0 0114 0c0 4.8-7 11-7 11z" /><circle cx="12" cy="10" r="2.5" /></Icon> },
  { to: "/team", label: "Team", icon: ICONS.team },
];

// On a phone the fourth tab is "Me": name, sync state, availability,
// Team (admins) and Log out - the things the desktop sidebar footer holds.
const PHONE_NAV_ITEMS = [...NAV_ITEMS, { to: "/me", label: "Me", icon: ICONS.me }];

export default function Layout({ children }) {
  const { user, organization, logout, updateAvailable } = useAuth();
  const { isPhone } = useViewportTier();
  const navigate = useNavigate();
  const [unread, setUnread] = useState(0);

  useEffect(() => {
    function refresh() {
      api.getUnreadCount().then((r) => setUnread(r.count)).catch(() => {});
    }
    refresh();
    const socket = getSocket();
    socket?.on("inbox:new", refresh);
    socket?.on("inbox:assigned", refresh);
    return () => {
      socket?.off("inbox:new", refresh);
      socket?.off("inbox:assigned", refresh);
    };
  }, []);

  function handleLogout() {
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
    <div style={{ display: "flex", flexDirection: isPhone ? "column" : "row", height: "100vh", boxSizing: "border-box", paddingTop: "var(--safe-top)", background: COLORS.parchment }}>
      {!isPhone && (
        <div style={{ width: "220px", flexShrink: 0, borderRight: `1.5px solid ${COLORS.border}`, padding: SPACE.lg, display: "flex", flexDirection: "column" }}>
          <div style={{ fontFamily: FONTS.display, fontWeight: 600, fontSize: "18px", color: COLORS.ledgerGreen, marginBottom: SPACE.xl }}>
            {organization?.display_name || "SoulvAI Sales"}
          </div>
          <nav style={{ display: "flex", flexDirection: "column", gap: SPACE.xs, flex: 1 }}>
            {NAV_ITEMS.map((item) => (
              <NavLink key={item.to} to={item.to} style={({ isActive }) => navStyle(isActive)}>
                <span>{item.icon}</span> {item.label}
                {item.to === "/inbox" && unread > 0 && <Badge count={unread} />}
              </NavLink>
            ))}
            {(user?.role === "admin" ? ADMIN_NAV_ITEMS : [{ ...ADMIN_NAV_ITEMS[0], label: "My numbers" }]).map((item) => (
              <NavLink key={item.to} to={item.to} style={({ isActive }) => navStyle(isActive)}>
                <span>{item.icon}</span> {item.label}
              </NavLink>
            ))}
          </nav>
          <UserFooter user={user} onToggleAvailable={toggleAvailable} onLogout={handleLogout} />
        </div>
      )}

      <div style={{ flex: 1, overflowY: "auto", padding: isPhone ? SPACE.md : SPACE.xl, paddingBottom: isPhone ? "calc(80px + var(--safe-bottom))" : SPACE.xl }}>
        {children}
      </div>

      {isPhone && (
        <div style={{ position: "fixed", bottom: 0, left: 0, right: 0, display: "flex", background: COLORS.cardBg, borderTop: `1.5px solid ${COLORS.border}` }}>
          {PHONE_NAV_ITEMS.map((item) => (
            <NavLink key={item.to} to={item.to} style={({ isActive }) => bottomNavStyle(isActive)}>
              <div style={{ position: "relative", height: "24px" }}>
                {item.icon}
                {item.to === "/inbox" && unread > 0 && <Badge count={unread} corner />}
              </div>
              <div style={{ font: "600 12px Inter, sans-serif" }}>{item.label}</div>
            </NavLink>
          ))}
        </div>
      )}
    </div>
  );
}

function Badge({ count, corner }) {
  return (
    <span
      style={{
        ...(corner
          ? { position: "absolute", top: "-4px", right: "-8px" }
          : { marginLeft: "auto" }),
        background: COLORS.correction,
        color: COLORS.textOnAccent,
        borderRadius: "999px",
        fontSize: "10px",
        fontWeight: 700,
        minWidth: "16px",
        height: "16px",
        display: "inline-flex",
        alignItems: "center",
        justifyContent: "center",
        padding: "0 4px",
      }}
    >
      {count > 9 ? "9+" : count}
    </span>
  );
}

function UserFooter({ user, onToggleAvailable, onLogout }) {
  return (
    <div style={{ borderTop: `1px solid ${COLORS.border}`, paddingTop: SPACE.md, marginTop: SPACE.md }}>
      <div style={{ ...TYPE.body, fontWeight: 600, fontSize: "13px" }}>{user?.name}</div>
      <div style={{ ...TYPE.body, fontSize: "11.5px", color: COLORS.inkSoft, textTransform: "capitalize", marginBottom: SPACE.sm }}>{user?.role}</div>
      {user?.role === "cce" && (
        <label style={{ display: "flex", alignItems: "center", gap: SPACE.xs, ...TYPE.body, fontSize: "12.5px", cursor: "pointer", marginBottom: SPACE.sm }}>
          <input type="checkbox" checked={user.available} onChange={onToggleAvailable} />
          Available for round robin
        </label>
      )}
      <button onClick={onLogout} style={{ ...TYPE.body, fontSize: "12.5px", background: "none", border: "none", color: COLORS.brass, cursor: "pointer", padding: 0 }}>
        Log out
      </button>
    </div>
  );
}

function navStyle(isActive) {
  return {
    display: "flex",
    alignItems: "center",
    gap: SPACE.sm,
    padding: "10px 12px",
    borderRadius: "8px",
    textDecoration: "none",
    color: isActive ? COLORS.textOnAccent : COLORS.ink,
    background: isActive ? COLORS.ledgerGreen : "transparent",
    fontFamily: FONTS.body,
    fontSize: "14px",
    fontWeight: 600,
  };
}

function bottomNavStyle(isActive) {
  return {
    flex: 1,
    display: "flex",
    flexDirection: "column",
    alignItems: "center",
    justifyContent: "center",
    gap: "4px",
    minHeight: "64px",
    paddingBottom: "var(--safe-bottom)",
    boxSizing: "content-box",
    textDecoration: "none",
    color: isActive ? COLORS.ledgerGreen : COLORS.inkSoft,
  };
}
