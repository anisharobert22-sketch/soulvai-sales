import { BrowserRouter, Routes, Route, Navigate } from "react-router-dom";
import { useEffect } from "react";
import { AuthProvider, useAuth } from "./lib/AuthContext.jsx";
import { connectSocket, disconnectSocket } from "./lib/socket.js";
import Layout from "./components/Layout.jsx";
import LoginPage from "./pages/LoginPage.jsx";
import CapturePage from "./pages/CapturePage.jsx";
import BoardPage from "./pages/BoardPage.jsx";
import InboxPage from "./pages/InboxPage.jsx";
import TeamPage from "./pages/TeamPage.jsx";
import MePage from "./pages/MePage.jsx";
import OwnerPage from "./pages/OwnerPage.jsx";
import { startAutoSync, refreshContactCache } from "./lib/outbox.js";
import { askNotificationPermission, scheduleFollowUps } from "./lib/native.js";
import { setCaptureHook } from "./lib/outbox.js";
import { onCaptureSent } from "./lib/meetings.js";

setCaptureHook(onCaptureSent);

function RequireAuth({ children }) {
  const { session } = useAuth();

  // Reconnect the socket on a hard refresh (session restored from
  // localStorage), not just on the login form submit.
  useEffect(() => {
    if (session) connectSocket();
    return () => { if (!session) disconnectSocket(); };
  }, [session]);

  // Phone-side work for a signed-in salesperson: send anything saved
  // offline, keep the contact book on the phone for offline search, and
  // plan the follow-up rings.
  useEffect(() => {
    if (!session) return;
    const stop = startAutoSync();
    refreshContactCache();
    askNotificationPermission().then(() => scheduleFollowUps());
    const onVisible = () => document.visibilityState === "visible" && scheduleFollowUps();
    document.addEventListener("visibilitychange", onVisible);
    return () => { stop(); document.removeEventListener("visibilitychange", onVisible); };
  }, [session]);

  if (!session) return <Navigate to="/login" replace />;
  return <Layout>{children}</Layout>;
}

export default function App() {
  return (
    <AuthProvider>
      <BrowserRouter basename={import.meta.env.BASE_URL.replace(/\/$/, "") || "/"}>
        <Routes>
          <Route path="/login" element={<LoginPage />} />
          <Route path="/capture" element={<RequireAuth><CapturePage /></RequireAuth>} />
          <Route path="/board" element={<RequireAuth><BoardPage /></RequireAuth>} />
          <Route path="/inbox" element={<RequireAuth><InboxPage /></RequireAuth>} />
          <Route path="/team" element={<RequireAuth><TeamPage /></RequireAuth>} />
          <Route path="/owner" element={<RequireAuth><OwnerPage /></RequireAuth>} />
          <Route path="/me" element={<RequireAuth><MePage /></RequireAuth>} />
          <Route path="*" element={<Navigate to="/capture" replace />} />
        </Routes>
      </BrowserRouter>
    </AuthProvider>
  );
}
