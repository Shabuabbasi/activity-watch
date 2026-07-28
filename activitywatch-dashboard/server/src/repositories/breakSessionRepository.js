import { BreakSession } from "../models/BreakSession.js";
import { createSessionStore } from "./sessionStore.js";

// Owns all Mongoose access to the breaksessions collection. A break only ends when the
// employee resumes, or at an offline boundary — never because input resumed.
export const { openSession, closeSession, listSessions, sumClippedSeconds } =
  createSessionStore(BreakSession);
