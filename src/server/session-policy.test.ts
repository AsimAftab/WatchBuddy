import assert from "node:assert/strict";
import test from "node:test";
import { isSessionExpired, SESSION_TTL_MS } from "./session-policy.js";

test("server-side session expiry matches the cookie lifetime", () => {
  const createdAt = 10_000;
  assert.equal(isSessionExpired(createdAt, createdAt + SESSION_TTL_MS - 1), false);
  assert.equal(isSessionExpired(createdAt, createdAt + SESSION_TTL_MS), true);
  assert.equal(isSessionExpired(createdAt, createdAt + SESSION_TTL_MS + 1), true);
});
