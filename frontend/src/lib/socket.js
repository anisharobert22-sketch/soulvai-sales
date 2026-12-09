import { io } from "socket.io-client";
import { api, renewLogin } from "./api.js";

let socket = null;

// One connection per session, opened after login and closed on logout -
// never opened without a token, since the backend's io.use() middleware
// rejects the handshake without one anyway.
export function connectSocket() {
  const token = localStorage.getItem("ss_token");
  if (!token) return null;
  if (socket?.connected) return socket;

  // The login is read at every (re)connect, so a renewed one is used.
  socket = io(api.API_BASE, { auth: (cb) => cb({ token: localStorage.getItem("ss_token") }), transports: ["websocket", "polling"] });
  socket.on("connect_error", async (err) => {
    if (!/expired|Missing auth/i.test(err.message)) return;
    try { if (await renewLogin()) socket?.connect(); } catch { /* no signal; socket.io retries */ }
  });
  return socket;
}

export function getSocket() {
  return socket;
}

export function disconnectSocket() {
  socket?.disconnect();
  socket = null;
}
