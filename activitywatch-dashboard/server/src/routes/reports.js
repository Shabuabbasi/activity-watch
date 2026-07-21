import { Router } from "express";
import mongoose from "mongoose";
import { z } from "zod";
import { requireAuth } from "../middleware/auth.js";
import { validate } from "../middleware/validate.js";
import { ApiError } from "../middleware/error.js";
import { resolveRange } from "../utils/time.js";
import { recordAudit } from "../models/AuditLog.js";
import { Report } from "../models/Report.js";
import { buildReport, EXPORTERS } from "../services/reportService.js";

export const reportsRouter = Router();

reportsRouter.use(requireAuth);

const reportQuerySchema = z.object({
  scope: z.enum(["employee", "company"]).default("employee"),
  period: z.enum(["day", "week", "month"]).optional(),
  from: z.string().optional(),
  to: z.string().optional(),
  userId: z.string().optional(),
  format: z.enum(["json", "csv", "xlsx", "pdf"]).default("json"),
});

reportsRouter.get("/", validate(reportQuerySchema, "query"), async (req, res, next) => {
  try {
    const { scope, period, from, to, format } = req.validatedQuery;
    let { userId } = req.validatedQuery;

    // Authorisation: employees may only report on themselves; company scope is admin-only.
    if (req.auth.role !== "admin") {
      if (scope === "company") throw new ApiError(403, "Company reports are admin-only");
      userId = req.auth.id;
    } else if (scope === "employee") {
      userId = userId || req.auth.id;
    }
    if (scope === "employee" && !mongoose.isValidObjectId(userId)) {
      throw new ApiError(400, "A valid userId is required for employee reports");
    }

    const range = resolveRange({ period, from, to });
    const report = await buildReport({ scope, userId, from: range.from, to: range.to });

    // Best-effort audit record of the generated report.
    Report.create({
      generatedBy: req.auth.id,
      scope,
      period: period || (from || to ? "custom" : "day"),
      userId: scope === "employee" ? userId : null,
      from: range.from,
      to: range.to,
      format,
      summary: report.summary || {},
    }).catch(() => {});
    recordAudit({ userId: req.auth.id, action: "report.generate", req, meta: { scope, format } });

    if (format === "json") return res.json(report);

    const exporter = EXPORTERS[format];
    const payload = await exporter.fn(report);
    const filename = `report-${scope}-${Date.now()}.${exporter.ext}`;
    res.setHeader("Content-Type", exporter.contentType);
    res.setHeader("Content-Disposition", `attachment; filename="${filename}"`);
    res.send(Buffer.isBuffer(payload) ? payload : Buffer.from(payload));
  } catch (error) {
    next(error);
  }
});
