import assert from "node:assert/strict";
import test from "node:test";
import { ingestLastSeenUpdate, latestAliveAt } from "../src/utils/presence.js";

test("ingest lastSeen uses contact time and never the historical event timestamp", () => {
  const contactedAt = new Date("2026-08-19T12:00:00.000Z");
  const eventStart = new Date("2026-08-19T10:00:00.000Z");
  const update = ingestLastSeenUpdate(contactedAt, eventStart);

  assert.equal(update.$max.lastSeen.getTime(), contactedAt.getTime());
  assert.equal(update.$min.firstSeen.getTime(), eventStart.getTime());
  assert.equal(update.$set, undefined);
});

test("a queued old event cannot rewind lastSeen below a later contact", () => {
  const laterContact = new Date("2026-08-19T12:00:00.000Z");
  const earlierContact = new Date("2026-08-19T11:00:00.000Z");
  const oldEvent = new Date("2026-08-19T08:00:00.000Z");

  const first = ingestLastSeenUpdate(laterContact, oldEvent);
  const second = ingestLastSeenUpdate(earlierContact, oldEvent);
  const lastSeen = latestAliveAt(first.$max.lastSeen, second.$max.lastSeen);

  assert.equal(lastSeen.getTime(), laterContact.getTime());
  assert.ok(lastSeen.getTime() > oldEvent.getTime());
});
