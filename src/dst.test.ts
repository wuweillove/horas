import assert from "node:assert/strict";
import test from "node:test";

process.env.TZ = "America/New_York";

const { combineSpan, trackedMs } = await import("./model.ts");

test("an overnight block across the spring change keeps the clock time", () => {
  const span = combineSpan("2025-03-08", "22:00", "06:00");
  assert.equal(trackedMs(span), 7 * 60 * 60 * 1000);
});

test("an overnight block across the fall change keeps the clock time", () => {
  const span = combineSpan("2025-11-01", "22:00", "06:00");
  assert.equal(trackedMs(span), 9 * 60 * 60 * 1000);
});

test("a same-day block does not move to the next day", () => {
  const span = combineSpan("2025-03-08", "09:00", "17:00");
  assert.equal(trackedMs(span), 8 * 60 * 60 * 1000);
});
