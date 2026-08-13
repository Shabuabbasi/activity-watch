// Pure decision logic for Socket.IO authorization, kept separate from the I/O
// (Mongo lookups, socket.io Server) in sockets/index.js so it can be unit tested
// without a live database or socket connection.

// A JWT's `role` claim is a snapshot from sign-time; it does not reflect a later
// admin demotion or account deactivation. This decides, from a *fresh* DB read,
// whether the connection/session is still allowed and what its role currently is.
export function evaluateSocketAuthState({ sessionExists, user }) {
  if (!sessionExists) return { allowed: false, reason: "session-revoked" };
  if (!user || user.status !== "active") return { allowed: false, reason: "account-unavailable" };
  return { allowed: true, role: user.role };
}

// Given the room membership implied by a previous role and a freshly-read role,
// decide whether the "admins" room needs to be joined or left. Employee-scoped
// (`user:<id>`) membership never depends on role, so it is untouched here.
export function adminRoomTransition(previousRole, nextRole) {
  const wasAdmin = previousRole === "admin";
  const isAdmin = nextRole === "admin";
  return { join: !wasAdmin && isAdmin, leave: wasAdmin && !isAdmin };
}
