import mongoose from "mongoose";

// Admin-managed overrides for productivity categorisation. Merged over the
// built-in defaults in utils/productivity.js.
const categorySchema = new mongoose.Schema(
  {
    match: { type: String, required: true, lowercase: true, trim: true },
    kind: { type: String, enum: ["app", "domain"], required: true },
    category: {
      type: String,
      enum: ["productive", "neutral", "distracting"],
      required: true,
    },
  },
  { timestamps: true }
);

categorySchema.index({ kind: 1, match: 1 }, { unique: true });

export const Category = mongoose.model("Category", categorySchema);
