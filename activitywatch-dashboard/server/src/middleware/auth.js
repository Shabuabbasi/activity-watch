import { verifyAccessToken } from "../utils/jwt.js";
import { Session } from "../models/Session.js";
import { User } from "../models/User.js";
import { ApiError } from "./error.js";

// Verifies the Bearer token, confirms the session still exists (not revoked),
// and attaches { id, role, sessionId, user } to req.auth.
export async function requireAuth(req, _res, next) {
  try {
    const header = req.headers.authorization || "";
    const token = header.startsWith("Bearer ") ? header.slice(7) : null;
    if (!token) throw new ApiError(401, "Authentication required");

    let payload;
    try {
      payload = verifyAccessToken(token);
    } catch {
      throw new ApiError(401, "Invalid or expired token");
    }

    const session = await Session.findById(payload.jti);
    if (!session) throw new ApiError(401, "Session revoked or expired");

    const user = await User.findById(payload.sub);
    if (!user || user.status !== "active") throw new ApiError(401, "Account unavailable");

    // Best-effort last-used tracking.
    Session.updateOne({ _id: session._id }, { lastUsedAt: new Date() }).catch(() => {});

    req.auth = {
      id: String(user._id),
      role: user.role,
      sessionId: session._id,
      user,
      deviceId: session.deviceId || null,
      kind: session.kind,
    };
    next();
  } catch (error) {
    next(error);
  }
}
