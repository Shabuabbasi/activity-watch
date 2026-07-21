import { Router } from "express";
import { z } from "zod";
import { User } from "../models/User.js";
import { Session } from "../models/Session.js";
import { recordAudit } from "../models/AuditLog.js";
import { verifyPassword, hashPassword } from "../utils/password.js";
import { signAccessToken, verifyAccessToken, newSessionId } from "../utils/jwt.js";
import { validate } from "../middleware/validate.js";
import { requireAuth } from "../middleware/auth.js";
import { authLimiter } from "../middleware/rateLimit.js";
import { ApiError } from "../middleware/error.js";

export const authRouter = Router();

const loginSchema = z.object({
  email: z.string().email(),
  password: z.string().min(1),
});

authRouter.post("/login", authLimiter, validate(loginSchema), async (req, res, next) => {
  try {
    const { email, password } = req.body;
    const user = await User.findOne({ email: email.toLowerCase() });

    // Same response for unknown user and wrong password to avoid user enumeration.
    if (!user || user.status !== "active" || !(await verifyPassword(password, user.passwordHash))) {
      recordAudit({ userId: user?._id, action: "auth.login.failed", req, meta: { email } });
      throw new ApiError(401, "Invalid email or password");
    }

    const sessionId = newSessionId();
    const token = signAccessToken({ userId: user._id, role: user.role, sessionId });
    const { exp } = verifyAccessToken(token);

    await Session.create({
      _id: sessionId,
      userId: user._id,
      userAgent: req.headers["user-agent"],
      ip: req.ip,
      expiresAt: new Date(exp * 1000),
    });

    user.lastLoginAt = new Date();
    await user.save();
    recordAudit({ userId: user._id, action: "auth.login.success", req });

    res.json({ token, user: user.toSafeJSON() });
  } catch (error) {
    next(error);
  }
});

authRouter.post("/logout", requireAuth, async (req, res, next) => {
  try {
    await Session.deleteOne({ _id: req.auth.sessionId });
    recordAudit({ userId: req.auth.id, action: "auth.logout", req });
    res.json({ ok: true });
  } catch (error) {
    next(error);
  }
});

authRouter.get("/me", requireAuth, (req, res) => {
  res.json({ user: req.auth.user.toSafeJSON() });
});

const changePasswordSchema = z.object({
  currentPassword: z.string().min(1),
  newPassword: z.string().min(8),
});

// Self-service password change. Revokes all other sessions for safety.
authRouter.post("/change-password", requireAuth, validate(changePasswordSchema), async (req, res, next) => {
  try {
    const user = req.auth.user;
    const { currentPassword, newPassword } = req.body;
    if (!(await verifyPassword(currentPassword, user.passwordHash))) {
      throw new ApiError(400, "Current password is incorrect");
    }
    user.passwordHash = await hashPassword(newPassword);
    await user.save();
    await Session.deleteMany({ userId: user._id, _id: { $ne: req.auth.sessionId } });
    recordAudit({ userId: user._id, action: "auth.password.change", req });
    res.json({ ok: true });
  } catch (error) {
    next(error);
  }
});
