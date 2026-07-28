import { recordAudit } from "../models/AuditLog.js";
import * as configService from "../services/configService.js";
import { DEFAULT_IDLE_CONFIG } from "../utils/idleDefaults.js";

// Organisation scope is nullable today: admins edit the global policy. Once real
// organisations exist the same endpoints resolve per-org without a contract change.
function organizationFor(req) {
  return req.auth?.user?.organizationId || null;
}

export async function getConfig(req, res, next) {
  try {
    const config = await configService.resolveConfig(organizationFor(req));
    res.json({ config, defaults: DEFAULT_IDLE_CONFIG });
  } catch (error) {
    next(error);
  }
}

export async function updateConfig(req, res, next) {
  try {
    const config = await configService.updateConfig({
      organizationId: organizationFor(req),
      patch: req.body,
      updatedBy: req.auth.id,
    });
    recordAudit({
      userId: req.auth.id,
      action: "idle.config.update",
      req,
      meta: { fields: Object.keys(req.body) },
    });
    res.json({ config, defaults: DEFAULT_IDLE_CONFIG });
  } catch (error) {
    next(error);
  }
}
