import { IdleSession } from "../models/IdleSession.js";
import { createSessionStore } from "./sessionStore.js";

// Owns all Mongoose access to the idlesessions collection. Sessions are opened and
// closed idempotently (upsert on the single active session per device) so a retried
// command or a concurrent sweeper can never produce duplicates.
export const { openSession, closeSession, listSessions, sumClippedSeconds } =
  createSessionStore(IdleSession);
