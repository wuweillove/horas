import assert from "node:assert/strict";
import test from "node:test";
import { addManual, combineLocal, durableMerge, emptyStore, newVaultId, stampStore, updateEntry } from "./model.ts";
import { applyRemote, makeSyncLink, newSyncKey, openStore, readSyncLink, reconcileSynced, sameContent, sealStore } from "./sync.ts";

test("a sync link round-trips and a sealed desk opens only with its key", async () => {
  const desk = newVaultId();
  const key = newSyncKey();
  const link = makeSyncLink("https://horas.example/desk/", desk, key);
  assert.deepEqual(readSyncLink(link), { desk, key });
  assert.deepEqual(readSyncLink(`${desk}.${key}`), { desk, key });
  assert.equal(readSyncLink("not a link"), null);

  const store = stampStore({ ...emptyStore(), vaultId: desk });
  const sealed = await sealStore(store, key);
  const opened = await openStore(sealed, key);
  assert.equal(opened?.vaultId, desk);
  assert.equal(await openStore(sealed, newSyncKey()), null);
});

test("two devices keep both sets of hours on one desk", () => {
  const phoneId = newVaultId();
  const computerId = newVaultId();
  const phoneJob = emptyStore().jobs[0];
  const computerJob = emptyStore().jobs[0];
  const phoneHours = addManual([], {
    clockIn: combineLocal("2026-09-22", "09:00"),
    clockOut: combineLocal("2026-09-22", "12:00"),
    comment: "Phone",
    jobId: phoneJob.id,
  });
  const computerHours = addManual([], {
    clockIn: combineLocal("2026-09-22", "13:00"),
    clockOut: combineLocal("2026-09-22", "15:00"),
    comment: "Computer",
    jobId: computerJob.id,
  });
  assert.equal(phoneHours.ok && computerHours.ok, true);
  if (!phoneHours.ok || !computerHours.ok) return;
  const phone = stampStore({ ...emptyStore(), jobs: [phoneJob], activeJobId: phoneJob.id, entries: phoneHours.entries, vaultId: phoneId }, 1_000);
  const computer = stampStore(
    { ...emptyStore(), jobs: [computerJob], activeJobId: computerJob.id, entries: computerHours.entries, vaultId: computerId },
    2_000,
  );
  const merged = applyRemote(computer, phone, phoneId);
  assert.equal(merged.vaultId, phoneId);
  assert.deepEqual(
    merged.entries.map((entry) => entry.comment).sort(),
    ["Computer", "Phone"],
  );
  assert.equal(sameContent(merged, { ...merged, savedAt: merged.savedAt + 5 }), true);
});

test("a save that was in flight does not overwrite edits made meanwhile", () => {
  const now = 1_800_000_000_000;
  const item = {
    id: "e1",
    clockIn: now - 3_600_000,
    clockOut: now - 60_000,
    comment: "typed at t0",
    origin: "manual" as const,
    jobId: "j1",
    billable: true,
    updatedAt: 2_000,
  };
  const snapshot = { ...emptyStore(), entries: [item], savedAt: 2_000 };
  const remote = { ...emptyStore(), entries: [{ ...item, comment: "server copy", updatedAt: 1_000 }], savedAt: 1_000 };
  const inFlight = stampStore(durableMerge(snapshot, remote), 2_000);
  const edited = updateEntry(snapshot.entries, "e1", { comment: "typed at t0 + more" }, 3_000);
  assert.equal(edited.ok, true);
  if (!edited.ok) return;
  const current = stampStore({ ...snapshot, entries: edited.entries }, 3_000);
  const next = reconcileSynced(current, inFlight);
  assert.equal(next.entries[0].comment, "typed at t0 + more");
});
