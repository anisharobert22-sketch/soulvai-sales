require("dotenv").config();
const path = require("path");
const express = require("express");
const cors = require("cors");
const http = require("http");
const { Server } = require("socket.io");

const { verifyToken } = require("./lib/auth");
const { setIo } = require("./realtime/io");
const { migrate } = require("./db/migrate");

const authRoutes = require("./routes/auth");
const contactsRoutes = require("./routes/contacts");
const pipelineRoutes = require("./routes/pipeline");
const fieldCapturesRoutes = require("./routes/fieldCaptures");
const inboxRoutes = require("./routes/inbox");
const remindersRoutes = require("./routes/reminders");
const voiceRoutes = require("./routes/voice");
const reportsRoutes = require("./routes/reports");

const app = express();
// Only SoulvAI's own front ends may call this API from a browser: the
// website, and the Android app (Capacitor serves it from https://localhost).
// Override with ALLOWED_ORIGINS (comma-separated) for local development.
const ALLOWED_ORIGINS = (process.env.ALLOWED_ORIGINS ||
  "https://app.soulvai.ai,https://localhost,capacitor://localhost").split(",").map((s) => s.trim()).filter(Boolean);
const corsOptions = {
  origin: (origin, cb) => cb(null, !origin || ALLOWED_ORIGINS.includes(origin)),
};
app.use(cors(corsOptions));
app.use(express.json());
app.use("/uploads", express.static(path.join(__dirname, "..", "uploads")));

app.get("/health", (req, res) => res.json({ ok: true }));

app.use("/auth", authRoutes);
app.use("/contacts", contactsRoutes);
app.use("/pipeline", pipelineRoutes);
app.use("/field-captures", fieldCapturesRoutes);
app.use("/inbox", inboxRoutes);
app.use("/reminders", remindersRoutes);
app.use("/voice", voiceRoutes);
app.use("/reports", reportsRoutes);
app.use("/alerts", require("./routes/alerts"));

// Centralized so a route's thrown error becomes a clean 500 instead of an
// unhandled-rejection crash - a stray null contact_id etc. shouldn't take
// the whole service down.
app.use((err, req, res, next) => {
  console.error(err);
  res.status(500).json({ error: "Internal server error" });
});

const server = http.createServer(app);
const io = new Server(server, { cors: corsOptions });

// One instance, no Redis adapter - per the plan, Redis only gets added
// the day a second Node instance actually exists.
io.use((socket, next) => {
  try {
    const token = socket.handshake.auth?.token;
    if (!token) return next(new Error("Missing auth token"));
    socket.user = verifyToken(token);
    next();
  } catch (e) {
    next(new Error("Invalid or expired token"));
  }
});

io.on("connection", (socket) => {
  socket.join(`org:${socket.user.org_id}`);
  socket.join(`user:${socket.user.sub}`);
});

setIo(io);

const PORT = process.env.PORT || 4100;

async function start() {
  await migrate();
  server.listen(PORT, () => console.log(`soulvai-sales backend listening on :${PORT}`));
}

if (require.main === module) {
  start().catch((err) => {
    console.error("Failed to start server:", err);
    process.exit(1);
  });
}

module.exports = { app, server, start };
