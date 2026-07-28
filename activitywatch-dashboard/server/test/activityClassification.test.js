import test from "node:test";
import assert from "node:assert/strict";
import { isMeeting, detectMeeting } from "../src/services/meetingDetectionService.js";
import { isReading, detectReading } from "../src/services/readingDetectionService.js";
import { DEFAULT_IDLE_CONFIG } from "../src/utils/idleDefaults.js";

const CONFIG = DEFAULT_IDLE_CONFIG;

test("native meeting apps are detected by application name", () => {
  assert.equal(isMeeting({ app: "zoom.us" }, CONFIG), true);
  assert.equal(isMeeting({ app: "Microsoft Teams" }, CONFIG), true);
  assert.equal(isMeeting({ app: "Webex" }, CONFIG), true);
});

test("browser-based calls are detected by title or url", () => {
  assert.equal(
    isMeeting({ app: "Google Chrome", title: "Meet - abc-defg-hij", url: "https://meet.google.com/abc" }, CONFIG),
    true
  );
  assert.equal(detectMeeting({ app: "Google Chrome", url: "https://meet.google.com/x" }, CONFIG).field, "title");
});

test("an editor is not a meeting", () => {
  assert.equal(isMeeting({ app: "Cursor", title: "idleService.js" }, CONFIG), false);
});

test("document and PDF readers count as reading", () => {
  assert.equal(isReading({ app: "Preview", title: "contract.pdf" }, CONFIG), true);
  assert.equal(isReading({ app: "Notion" }, CONFIG), true);
  assert.equal(detectReading({ app: "Skim" }, CONFIG).field, "app");
});

test("docs, wikis and code review pages count as reading", () => {
  assert.equal(isReading({ app: "Safari", url: "https://docs.google.com/document/d/1" }, CONFIG), true);
  assert.equal(isReading({ app: "Firefox", url: "https://github.com/pull/42" }, CONFIG), true);
  assert.equal(isReading({ app: "Chrome", title: "Team Space - Confluence" }, CONFIG), true);
});

test("an empty foreground classifies as neither", () => {
  assert.equal(isMeeting({}, CONFIG), false);
  assert.equal(isReading({}, CONFIG), false);
  assert.equal(isMeeting({ app: null, title: null, url: null }, CONFIG), false);
});

test("classification honours an admin-supplied list instead of the defaults", () => {
  const custom = { meetingApps: ["mycorp-call"], meetingTitles: [], readingApps: [], readingTitles: [] };
  assert.equal(isMeeting({ app: "MyCorp-Call Desktop" }, custom), true);
  assert.equal(isMeeting({ app: "zoom.us" }, custom), false);
  assert.equal(isReading({ app: "Preview" }, custom), false);
});

test("blank matchers are ignored so an empty row cannot match everything", () => {
  const sloppy = { meetingApps: ["", "   "], meetingTitles: [""] };
  assert.equal(isMeeting({ app: "Cursor", title: "anything" }, sloppy), false);
});
