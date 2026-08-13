import assert from "node:assert/strict";
import test from "node:test";
import { ApiError, errorHandler } from "../src/middleware/error.js";

function fakeRes() {
  const res = {
    statusCode: null,
    body: null,
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(payload) {
      this.body = payload;
      return this;
    },
  };
  return res;
}

test("ApiError responses pass through status/message/details unchanged", () => {
  const res = fakeRes();
  errorHandler(new ApiError(404, "User not found"), {}, res, () => {});
  assert.equal(res.statusCode, 404);
  assert.deepEqual(res.body, { error: "User not found", details: undefined });
});

test("a Mongo duplicate-key error reports which field conflicted, not the value", () => {
  const res = fakeRes();
  const mongoError = Object.assign(new Error("E11000 duplicate key error"), {
    code: 11000,
    keyValue: { email: "someone@company.com" },
  });
  errorHandler(mongoError, {}, res, () => {});
  assert.equal(res.statusCode, 409);
  assert.deepEqual(res.body, { error: "Resource already exists", details: { fields: ["email"] } });
  assert.equal(JSON.stringify(res.body).includes("someone@company.com"), false);
});

test("a duplicate-key error with a compound key reports every conflicting field", () => {
  const res = fakeRes();
  const mongoError = Object.assign(new Error("E11000 duplicate key error"), {
    code: 11000,
    keyValue: { kind: "app", match: "slack" },
  });
  errorHandler(mongoError, {}, res, () => {});
  assert.deepEqual(res.body.details, { fields: ["kind", "match"] });
});

test("an unexpected error falls back to a generic 500 with no internal detail leaked", () => {
  const res = fakeRes();
  const originalError = console.error;
  console.error = () => {};
  try {
    errorHandler(new Error("some internal failure with a stack trace"), {}, res, () => {});
  } finally {
    console.error = originalError;
  }
  assert.equal(res.statusCode, 500);
  assert.deepEqual(res.body, { error: "Internal server error" });
});
