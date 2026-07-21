import mongoose from "mongoose";

// Optional persistence of generated reports (for history / async generation).
// Reports are generated on-demand today; this collection lets us cache or audit
// what was exported and by whom.
const reportSchema = new mongoose.Schema(
  {
    generatedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", index: true },
    scope: { type: String, enum: ["employee", "company"], required: true },
    period: { type: String, enum: ["day", "week", "month", "custom"], required: true },
    userId: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
    from: { type: Date, required: true },
    to: { type: Date, required: true },
    format: { type: String, enum: ["json", "csv", "xlsx", "pdf"], default: "json" },
    summary: { type: mongoose.Schema.Types.Mixed, default: {} },
  },
  { timestamps: true }
);

export const Report = mongoose.model("Report", reportSchema);
