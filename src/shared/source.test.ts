import assert from "node:assert/strict";
import test from "node:test";
import { resolveRoomSource, safeExternalHref, SourceValidationError } from "./source.js";

test("netflix and prime companion sources allow only official HTTPS links", () => {
  const netflix = resolveRoomSource({
    kind: "netflix",
    label: "Glass Onion",
    url: "https://www.netflix.com/title/81458416",
    durationMinutes: 139,
  });
  assert.equal(netflix.syncMode, "companion");
  assert.equal(netflix.durationSeconds, 139 * 60);
  assert.equal(safeExternalHref(netflix), "https://www.netflix.com/title/81458416");

  const prime = resolveRoomSource({
    kind: "prime",
    url: "https://www.amazon.in/gp/video/detail/B09X123456",
    durationMinutes: 95,
  });
  assert.equal(prime.syncMode, "companion");
  assert.equal(prime.durationSeconds, 95 * 60);

  assert.throws(
    () => resolveRoomSource({ kind: "netflix", url: "https://netflix.com.attacker.example/watch/1" }),
    SourceValidationError,
  );
  assert.throws(
    () => resolveRoomSource({ kind: "prime", url: "https://www.amazon.com/dp/B08N5WRWNW" }),
    SourceValidationError,
  );
});

test("excluded mirror domains, non-HTTPS protocols, credentials, and private hosts are rejected", () => {
  const validCdn = resolveRoomSource({ kind: "direct", url: "https://fcdn.example.com/movie.mp4" });
  assert.equal(validCdn.kind, "direct");

  for (const blocked of [
    "https://netmirror.gg/watch/123",
    "https://netmirror.gg./watch/123",
    "https://sub.net11.cc/movie.mp4",
    "https://sub.net11.cc./movie.mp4",
    "http://example.com/movie.mp4",
    "javascript:alert(1)",
    "https://user:secret@example.com/movie.mp4",
    "https://localhost./movie.mp4",
    "https://127.0.0.1/movie.mp4",
    "https://169.254.169.254/latest/meta-data",
    "https://192.168.1.20/movie.mp4",
    "https://[::]/movie.mp4",
    "https://[::ffff:127.0.0.1]/movie.mp4",
    "https://[::ffff:169.254.169.254]/movie.mp4",
  ]) {
    assert.throws(() => resolveRoomSource({ kind: "direct", url: blocked }), SourceValidationError, `expected ${blocked} to fail`);
  }

  assert.throws(
    () => resolveRoomSource({ kind: "netflix", url: "https://netmirror.gg/title/1" }),
    /excluded/i,
  );
  assert.throws(
    () => resolveRoomSource({ kind: "netflix", url: "https://www.netflix.com./title/1" }),
    SourceValidationError,
  );
  assert.throws(
    () => resolveRoomSource({ kind: "direct", url: "https://www.netflix.com/watch/80057281" }),
    /companion mode/i,
  );

  assert.equal(
    safeExternalHref({ kind: "netflix", syncMode: "companion", label: "Tampered", url: "https://evil.example/" }),
    null,
  );
});
