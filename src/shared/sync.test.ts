import assert from "node:assert/strict";
import test from "node:test";
import { correctionFor, targetPosition } from "./sync.js";

test("the synchronized playhead accounts for server time and loops the local sample", () => {
  assert.equal(targetPosition({ position: 4, playing: true, anchorServerTime: 1_000 }, 3_000, 5), 1);
  assert.equal(targetPosition({ position: 4, playing: false, anchorServerTime: 1_000 }, 3_000, 5), 4);
});

test("small drift is rate-corrected and large drift is explicitly sought", () => {
  assert.equal(correctionFor(0.1).seek, false);
  assert.ok(correctionFor(0.1).playbackRate > 1);
  assert.equal(correctionFor(-0.5).playbackRate, 0.98);
  assert.deepEqual(correctionFor(1), { seek: true, playbackRate: 1 });
  assert.deepEqual(correctionFor(Number.NaN), { seek: false, playbackRate: 1 });
});

test("simulated ten-minute playback stays within the 500ms P95 drift target", () => {
  const durations: number[] = [];
  let actualPosition = 0;
  let playbackRate = 1.003;
  let estimatedClockErrorMs = 0;
  const tickMs = 750;
  const duration = 301;

  for (let elapsedMs = 0; elapsedMs <= 10 * 60_000; elapsedMs += tickMs) {
    if (elapsedMs % 15_000 === 0) {
      const sample = Math.floor(elapsedMs / 15_000) % 5;
      estimatedClockErrorMs = [-18, 7, 15, -9, 3][sample]!;
    }

    const target = targetPosition(
      { position: 0, playing: true, anchorServerTime: 0 },
      elapsedMs + estimatedClockErrorMs,
      duration,
    );
    const current = actualPosition % duration;
    const drift = ((target - current + duration / 2) % duration) - duration / 2;
    if (elapsedMs >= 3_000) durations.push(Math.abs(drift));

    const correction = correctionFor(drift);
    if (correction.seek) actualPosition = target;
    playbackRate = correction.playbackRate;
    actualPosition += (tickMs / 1000) * playbackRate * 1.003;
  }

  durations.sort((left, right) => left - right);
  const p95 = durations[Math.floor(durations.length * 0.95)]!;
  assert.ok(p95 <= 0.5, `expected <=500ms P95 drift, received ${Math.round(p95 * 1000)}ms`);
});
