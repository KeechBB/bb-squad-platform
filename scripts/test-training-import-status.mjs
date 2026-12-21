import test from "node:test";
import assert from "node:assert/strict";
import { trainingRoundsForWindow } from "../src/lib/trainingImportStatus.ts";

const start = new Date("2026-12-21T18:00:00Z");
const end = new Date("2026-12-21T22:00:00Z");
const round = { server: "TR1", start: "2026-12-21T20:41:00Z", end: "2026-12-21T21:59:59Z" };
const ready = { since: "2026-12-20T11:00:00Z", through: end.toISOString(), matches: [] };

test("holds bets until the whole wager window and every round are imported", () => {
  assert.equal(trainingRoundsForWindow(undefined, start, end), null);
  assert.equal(trainingRoundsForWindow({ ...ready, through: round.end }, start, end), null);
  assert.equal(trainingRoundsForWindow({ ...ready, matches: [round] }, start, end), null);
  assert.equal(trainingRoundsForWindow({ ...ready, matches: [null] }, start, end), null);
  const rows = trainingRoundsForWindow({ ...ready, matches: [{ ...round, legacyId: "21-sumari" }] }, start, end);
  assert.equal(rows?.[0].legacyId, "21-sumari");
  assert.equal(rows?.[0].end.toISOString(), "2026-12-21T21:59:59.000Z");
});

test("a certified empty window is different from missing data", () => {
  assert.deepEqual(trainingRoundsForWindow(ready, start, end), []);
  const metadata = { ...ready, matches: [{ ...round, excluded: true }, { ...round, end: end.toISOString() }] };
  assert.deepEqual(trainingRoundsForWindow(metadata, start, end), []);
});
