import { Server } from "socket.io";
import { env } from "../config/env.js";
import { verifyAccessToken } from "../utils/jwt.js";
import { Session } from "../models/Session.js";
import { User } from "../models/User.js";
import { sanitizeEvents } from "../services/summaryService.js";
import { evaluateSocketAuthState, adminRoomTransition } from "../services/socketAuthService.js";

let io = null;

// A JWT's `role` claim is a point-in-time snapshot: it does not change if the
// user is later demoted or disabled, and the socket connection can live far
// longer than that one check (until the access token itself expires, e.g. 12h).
// So we re-read the session + user from the DB, both at connect time and on a
// recurring timer per connected socket, instead of trusting the token's claim.
const REVALIDATE_INTERVAL_MS = Number(process.env.SOCKET_REVALIDATE_INTERVAL_MS) || 2 * 60 * 1000;

async function loadFreshAuthState({ sessionId, userId }) {
  const session = await Session.findById(sessionId).select("_id").lean();
  const user = await User.findById(userId).select("role status").lean();
  return evaluateSocketAuthState({ sessionExists: !!session, user });
}

// Tags handshake rejections as auth failures (vs. transport/network errors,
// which socket.io also surfaces as "connect_error" on the client) so the
// client can log the user out precisely on this case instead of guessing
// from the error message string.
function authError(message) {
  const error = new Error(message);
  error.data = { code: "auth" };
  return error;
}

// Authenticated Socket.io server. Each client joins a personal room and, if an
// admin, the shared "admins" room. Activity is fanned out to the owning employee
// and to admins only.
export function initSockets(httpServer) {
  io = new Server(httpServer, { cors: { origin: env.clientOrigin } });

  io.use(async (socket, next) => {
    try {
      const token = socket.handshake.auth?.token;
      if (!token) return next(authError("Authentication required"));
      const payload = verifyAccessToken(token);
      const state = await loadFreshAuthState({ sessionId: payload.jti, userId: payload.sub });
      if (!state.allowed) return next(authError("Session revoked or account unavailable"));
      socket.data.userId = payload.sub;
      socket.data.sessionId = payload.jti;
      socket.data.role = state.role;
      next();
    } catch {
      next(authError("Authentication failed"));
    }
  });

  io.on("connection", (socket) => {
    socket.join(`user:${socket.data.userId}`);
    if (socket.data.role === "admin") socket.join("admins");

    // Belt-and-suspenders re-check: catches a demotion/deactivation/logout that
    // happens while this socket is already connected, which the initial
    // handshake check above cannot see.
    const timer = setInterval(async () => {
      try {
        const state = await loadFreshAuthState({
          sessionId: socket.data.sessionId,
          userId: socket.data.userId,
        });
        if (!state.allowed) {
          socket.emit("force-logout");
          socket.disconnect(true);
          return;
        }
        const { join, leave } = adminRoomTransition(socket.data.role, state.role);
        socket.data.role = state.role;
        if (join) socket.join("admins");
        if (leave) socket.leave("admins");
      } catch {
        // Transient DB hiccup: keep the existing session, try again next tick
        // rather than dropping a possibly-still-valid connection.
      }
    }, REVALIDATE_INTERVAL_MS);

    socket.on("disconnect", () => clearInterval(timer));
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
