import mongoose from "mongoose";
import { DEFAULT_IDLE_CONFIG } from "../utils/idleDefaults.js";

// Per-organisation idle policy. There is no Organization collection yet, so the
// document with organizationId: null is the global default that every device falls
// back to. The unique index guarantees exactly one document per org (and one global).
const idleConfigSchema = new mongoose.Schema(
  {
    organizationId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Organization",
      default: null,
      unique: true,
    },

    passiveThresholdSeconds: {
      type: Number,
      default: DEFAULT_IDLE_CONFIG.passiveThresholdSeconds,
      min: 30,
      max: 3600,
    },
    idleTimeoutSeconds: {
      type: Number,
      default: DEFAULT_IDLE_CONFIG.idleTimeoutSeconds,
      min: 60,
      max: 7200,
    },
    popupCountdownSeconds: {
      type: Number,
      default: DEFAULT_IDLE_CONFIG.popupCountdownSeconds,
      min: 10,
      max: 600,
    },
    popupEnabled: { type: Boolean, default: DEFAULT_IDLE_CONFIG.popupEnabled },
    allowUserQuit: { type: Boolean, default: DEFAULT_IDLE_CONFIG.allowUserQuit },

    // How much of one uninterrupted inactivity stretch a reading/review context can earn.
    passiveWorkMaxSeconds: {
      type: Number,
      default: DEFAULT_IDLE_CONFIG.passiveWorkMaxSeconds,
      min: 0,
      max: 28800,
    },

    // Presence window used to close open sessions at the offline boundary. Defaults to
    // the same 5 minutes as isOnline() so idle and offline can never overlap.
    offlineThresholdSeconds: {
      type: Number,
      default: DEFAULT_IDLE_CONFIG.offlineThresholdSeconds,
      min: 60,
      max: 3600,
    },
    idleMaxSeconds: {
      type: Number,
      default: DEFAULT_IDLE_CONFIG.idleMaxSeconds,
      min: 60,
      max: 28800,
    },
    breakMaxSeconds: {
      type: Number,
      default: DEFAULT_IDLE_CONFIG.breakMaxSeconds,
      min: 60,
      max: 28800,
    },

    // Substring matchers (case-insensitive). *Apps match the application name,
    // *Titles match the window title or browser URL.
    meetingApps: { type: [String], default: () => [...DEFAULT_IDLE_CONFIG.meetingApps] },
    meetingTitles: { type: [String], default: () => [...DEFAULT_IDLE_CONFIG.meetingTitles] },
    readingApps: { type: [String], default: () => [...DEFAULT_IDLE_CONFIG.readingApps] },
    readingTitles: { type: [String], default: () => [...DEFAULT_IDLE_CONFIG.readingTitles] },

    updatedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
  },
  { timestamps: true }
);

export const IdleConfig = mongoose.model("IdleConfig", idleConfigSchema);
