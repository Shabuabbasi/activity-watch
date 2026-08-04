import { Server } from "socket.io";
import { env } from "../config/env.js";
import { verifyAccessToken } from "../utils/jwt.js";
import { Session } from "../models/Session.js";
import { User } from "../models/User.js";
import { sanitizeEvents } from "../services/summaryService.js";

let io = null;

// Authenticated Socket.io server. Each client joins a personal room and, if an
// admin, the shared "admins" room. Activity is fanned out to the owning employee
// and to admins only.
export function initSockets(httpServer) {
  io = new Server(httpServer, { cors: { origin: env.clientOrigin } });

  io.use(async (socket, next) => {
    try {
      const token = socket.handshake.auth?.token;
      if (!token) return next(new Error("Authentication required"));
      const payload = verifyAccessToken(token);
      const session = await Session.findById(payload.jti);
      if (!session) return next(new Error("Session revoked"));
      socket.data.userId = payload.sub;
      socket.data.role = payload.role;
      next();
    } catch {
      next(new Error("Authentication failed"));
    }
  });

  io.on("connection", (socket) => {
    socket.join(`user:${socket.data.userId}`);
    if (socket.data.role === "admin") socket.join("admins");
  });

  return io;
}

// Broadcast an ingested event to its owner and to admins (URLs redacted).
export async function emitActivity(eventDoc) {
  if (!io) return;

  const eventWithName = { ...eventDoc, userId: eventDoc.userId ? String(eventDoc.userId) : null };
  if (eventDoc.userId) {
    const user = await User.findById(eventDoc.userId).select("name").lean();
    eventWithName.userName = user?.name || null;
  }

  const [safe] = sanitizeEvents([eventWithName], false);
  io.to("admins").emit("activity-event", safe);
  if (eventDoc.userId) io.to(`user:${eventDoc.userId}`).emit("activity-event", safe);
}

// Broadcast an activity state change (working / passive / meeting / idle / break) on
// the same rooms as the activity feed.
export function emitActivityState(view) {
  if (!io || !view) return;
  io.to("admins").emit("activity-state", view);
  if (view.userId) io.to(`user:${view.userId}`).emit("activity-state", view);
}
