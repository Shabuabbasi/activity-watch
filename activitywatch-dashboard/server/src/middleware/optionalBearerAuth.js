import { verifyAccessToken } from "../utils/jwt.js";
import { Session } from "../models/Session.js";
import { User } from "../models/User.js";

// Soft auth for ingest: if a Bearer token is present and valid, attach req.auth;
// otherwise continue without failing so legacy forwarders keep working.
export async function optionalBearerAuth(req, _res, next) {
  try {
    const header = req.headers.authorization || "";
    const token = header.startsWith("Bearer ") ? header.slice(7) : null;
    if (!token) return next();

    let payload;
    try {
      payload = verifyAccessToken(token);
    } catch {
      return next();
    }

    const session = await Session.findById(payload.jti);
    if (!session) return next();

    const user = await User.findById(payload.sub);
    if (!user || user.status !== "active") return next();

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
