import assert from "node:assert/strict";
import test from "node:test";
import { ApiError, errorHandler } from "../src/middleware/error.js";
import {
  USER_ALREADY_LOGGED_IN,
  USER_ALREADY_LOGGED_IN_MESSAGE,
  DEVICE_SESSION_ACTIVE,
  DEVICE_SESSION_ACTIVE_MESSAGE,
} from "../src/services/agentSessionService.js";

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

test("USER_ALREADY_LOGGED_IN serializes with code in details", () => {
  const res = fakeRes();
  errorHandler(
    new ApiError(409, USER_ALREADY_LOGGED_IN_MESSAGE, { code: USER_ALREADY_LOGGED_IN }),
    {},
    res,
    () => {}
  );
  assert.equal(res.statusCode, 409);
  assert.equal(res.body.error, USER_ALREADY_LOGGED_IN_MESSAGE);
  assert.deepEqual(res.body.details, { code: USER_ALREADY_LOGGED_IN });
});

test("DEVICE_SESSION_ACTIVE serializes with code in details", () => {
  const res = fakeRes();
  errorHandler(
    new ApiError(409, DEVICE_SESSION_ACTIVE_MESSAGE, { code: DEVICE_SESSION_ACTIVE }),
    {},
    res,
    () => {}
  );
  assert.equal(res.statusCode, 409);
  assert.equal(res.body.error, DEVICE_SESSION_ACTIVE_MESSAGE);
  assert.deepEqual(res.body.details, { code: DEVICE_SESSION_ACTIVE });
});
