import assert from "node:assert/strict";
import test from "node:test";
import {
  addManual,
  clockIn,
  clockOut,
  resolveStart,
  setOpenStart,
  combineLocal,
  durationMs,
  entriesInRange,
  intervalsOverlap,
  mergeEntries,
  parseBackup,
  placementError,
  rangeBounds,
  formatOutLabel,
  toCsv,
  totalMs,
  trackedMs,
  addJob,
  breakMs,
  deleteClient,
  deleteJob,
  durableMerge,
  emptyStore,
  ensureVault,
  entriesForJob,
  formatVaultId,
  isBlankStore,
  jobSlug,
  mergeStores,
  normalizeStore,
  isNight,
  onBreak,
  resumeBreak,
  startBreak,
  normalizeVaultId,
  parseDecimal,
  removeEntry,
  renameJob,
  stampChanges,
  stampStore,
  toBackup,
  updateEntry,
  updateSettings,
  type Entry,
  type Store,
} from "./model.ts";

const monday = new Date(2026, 8, 21, 15, 0, 0, 0);

function entry(partial: Partial<Entry> & Pick<Entry, "id" | "clockIn">): Entry {
  return { clockOut: null, comment: "", origin: "clock", ...partial };
}

test("palette, week start, and night hour stay on the desk", () => {
  const next = updateSettings(emptyStore(), { palette: "oxido", weekStart: "sunday", nightHour: 21, businessName: "Ada" });
  const again = normalizeStore(JSON.parse(JSON.stringify(next)));
  assert.equal(again?.settings.palette, "oxido");
  assert.equal(again?.settings.weekStart, "sunday");
  assert.equal(again?.settings.nightHour, 21);
  assert.equal(again?.settings.businessName, "Ada");
  const blank = normalizeStore({ version: 3, jobs: next.jobs, entries: [], settings: { currency: "EUR" } });
  assert.equal(blank?.settings.palette, "salvia");
  assert.equal(blank?.settings.weekStart, "monday");
  assert.equal(blank?.settings.nightHour, 19);
});

test("night follows the local hour", () => {
  assert.equal(isNight(new Date(2026, 8, 23, 6, 59)), true);
  assert.equal(isNight(new Date(2026, 8, 23, 7, 0)), false);
  assert.equal(isNight(new Date(2026, 8, 23, 18, 59)), false);
  assert.equal(isNight(new Date(2026, 8, 23, 19, 0)), true);
  assert.equal(isNight(new Date(2026, 8, 23, 0, 0)), true);
  assert.equal(isNight(new Date(2026, 8, 23, 20, 0), 21), false);
  assert.equal(isNight(new Date(2026, 8, 23, 21, 0), 21), true);
  assert.equal(isNight(new Date(2026, 8, 23, 8, 59), 21), true);
  assert.equal(isNight(new Date(2026, 8, 23, 9, 0), 21), false);
});

test("clock in once and clock out", () => {
  const start = new Date(2026, 8, 21, 9, 0, 0, 0).getTime();
  const started = clockIn([], start);
  assert.equal(started.ok, true);
  if (!started.ok) return;
  assert.equal(started.entries.length, 1);
  assert.equal(clockIn(started.entries, start + 1000).ok, false);
  const ended = clockOut(started.entries, start + 90 * 60 * 1000);
  assert.equal(ended[0].clockOut, start + 90 * 60 * 1000);
  assert.equal(durationMs(ended[0], start + 999999), 90 * 60 * 1000);
});

test("a forgotten start can begin at an earlier hour", () => {
  const now = new Date(2026, 9, 2, 11, 30, 0, 0).getTime();
  const at = resolveStart(now, "09:00");
  assert.equal(at, new Date(2026, 9, 2, 9, 0, 0, 0).getTime());
  const started = clockIn([], now, "job", at);
  assert.equal(started.ok, true);
  if (!started.ok) return;
  assert.equal(started.entries[0].clockIn, at);
  assert.equal(trackedMs(started.entries[0], now), 150 * 60_000);
  const night = new Date(2026, 9, 3, 0, 20, 0, 0).getTime();
  assert.equal(resolveStart(night, "22:00"), new Date(2026, 9, 2, 22, 0, 0, 0).getTime());
  assert.equal(clockIn([], now, "job", now + 60_000).ok, false);

  const moved = setOpenStart(started.entries, started.entries[0].id, resolveStart(now, "10:00"), now);
  assert.equal(moved.ok, true);
  if (!moved.ok) return;
  assert.equal(trackedMs(moved.entries[0], now), 90 * 60_000);
  const paused = startBreak(moved.entries, new Date(2026, 9, 2, 10, 30, 0, 0).getTime(), "job");
  assert.equal(paused.ok, true);
  if (!paused.ok) return;
  const acrossBreak = setOpenStart(paused.entries, started.entries[0].id, new Date(2026, 9, 2, 10, 45, 0, 0).getTime(), now);
  assert.equal(acrossBreak.ok, false);
  if (acrossBreak.ok) return;
  assert.equal(acrossBreak.error, "Start has to be before the break.");
});

test("week starts on Monday and month starts on the first", () => {
  const week = rangeBounds("week", monday);
  assert.equal(new Date(week.start!).getDay(), 1);
  assert.equal(new Date(week.start!).getDate(), 21);
  const month = rangeBounds("month", monday);
  assert.equal(new Date(month.start!).getDate(), 1);
  const sunday = rangeBounds("week", new Date(2026, 8, 23, 12), "sunday");
  assert.equal(new Date(sunday.start!).getDay(), 0);
  assert.equal(new Date(sunday.start!).getDate(), 20);
});

test("range filter keeps spans that overlap the period", () => {
  const today = new Date(2026, 8, 21, 9, 30).getTime();
  const yesterdayClosed = new Date(2026, 8, 20, 18, 0).getTime();
  const overnight = {
    id: "night",
    clockIn: combineLocal("2026-09-20", "22:00"),
    clockOut: combineLocal("2026-09-21", "02:00"),
    comment: "guardia",
    origin: "manual" as const,
  };
  const stillOpen = entry({ id: "open", clockIn: combineLocal("2026-09-20", "23:00") });
  const entries = [
    entry({ id: "a", clockIn: today, comment: "hoy" }),
    entry({ id: "b", clockIn: yesterdayClosed, clockOut: yesterdayClosed + 30 * 60 * 1000, comment: "ayer" }),
    overnight,
    stillOpen,
  ];
  const filtered = entriesInRange(entries, "today", monday);
  assert.deepEqual(
    filtered.map((item) => item.id).sort(),
    ["a", "night", "open"],
  );
});

test("csv escapes comments and adds origin plus a total row", () => {
  const start = new Date(2026, 8, 21, 9, 0).getTime();
  const end = start + 150 * 60 * 1000;
  const csv = toCsv([entry({ id: "a", clockIn: start, clockOut: end, comment: 'dijo "hola"; y siguió', origin: "manual" })], end);
  assert.match(csv, /^\uFEFFDate;Job;Client;In;Out;Duration;Hours;Currency;Rate;Amount;Billable;Comment;Status;Origin/);
  assert.match(csv, /"dijo ""hola""; y siguió"/);
  assert.match(csv, /02:30;2.50/);
  assert.match(csv, /manual/);
  assert.match(csv, /Total;;;;;02:30;2.50/);
  assert.equal(totalMs([entry({ id: "a", clockIn: start, clockOut: end })], end), 150 * 60 * 1000);
});

test("reported minutes follow the clocks, not the leftover seconds", () => {
  const start = new Date(2026, 8, 21, 21, 30, 50).getTime();
  const end = new Date(2026, 8, 21, 21, 31, 10).getTime();
  const item = entry({ id: "a", clockIn: start, clockOut: end, comment: "cruce" });
  assert.ok(durationMs(item, end) < 60_000);
  assert.equal(trackedMs(item, end), 60_000);
  assert.match(toCsv([item], end), /00:01;0.02/);
});

test("backup merge replaces the same id and keeps the rest", () => {
  const current = [entry({ id: "a", clockIn: 2, comment: "viejo" }), entry({ id: "b", clockIn: 1, comment: "se queda" })];
  const incoming = parseBackup(JSON.stringify({ version: 1, entries: [entry({ id: "a", clockIn: 3, comment: "nuevo" })] }));
  const merged = mergeEntries(current, incoming.entries);
  assert.deepEqual(
    merged.map((item) => item.comment),
    ["nuevo", "se queda"],
  );
  assert.throws(() => parseBackup("{"), /Horas backup/);
});

test("manual entry is closed, tagged, and rejects overlap or a zero minute span", () => {
  const morning = addManual([], {
    clockIn: combineLocal("2026-09-21", "09:00"),
    clockOut: combineLocal("2026-09-21", "13:00"),
    comment: "Taller",
  });
  assert.equal(morning.ok, true);
  if (!morning.ok) return;
  assert.equal(morning.entries[0].origin, "manual");
  assert.equal(morning.entries[0].comment, "Taller");

  const overlap = addManual(morning.entries, {
    clockIn: combineLocal("2026-09-21", "12:00"),
    clockOut: combineLocal("2026-09-21", "14:00"),
    comment: "cruce",
  });
  assert.equal(overlap.ok, false);

  const tooShort = addManual([], {
    clockIn: combineLocal("2026-09-21", "09:00"),
    clockOut: combineLocal("2026-09-21", "09:00"),
    comment: "nada",
  });
  assert.equal(tooShort.ok, false);

  const edited = updateEntry(morning.entries, morning.entries[0].id, {
    clockIn: combineLocal("2026-09-21", "12:00"),
    clockOut: combineLocal("2026-09-21", "12:00"),
  });
  assert.equal(edited.ok, false);
  if (edited.ok) return;
  assert.match(edited.error, /at least a minute/);
  assert.equal(morning.entries[0].clockOut, combineLocal("2026-09-21", "13:00"));
  const reopened = updateEntry(morning.entries, morning.entries[0].id, { clockOut: null });
  assert.equal(reopened.ok, true);

  const afternoon = addManual(morning.entries, {
    clockIn: combineLocal("2026-09-21", "14:00"),
    clockOut: combineLocal("2026-09-21", "18:00"),
    comment: "Informes",
  });
  assert.equal(afternoon.ok, true);
  if (!afternoon.ok) return;
  assert.equal(afternoon.entries.length, 2);
  assert.equal(totalMs(afternoon.entries, combineLocal("2026-09-21", "18:00")), 8 * 60 * 60 * 1000);

  const night = addManual([], {
    clockIn: combineLocal("2026-09-21", "22:00"),
    clockOut: combineLocal("2026-09-22", "02:00"),
    comment: "Guardia",
  });
  assert.equal(night.ok, true);
  if (!night.ok) return;
  assert.equal(trackedMs(night.entries[0], night.entries[0].clockOut ?? 0), 4 * 60 * 60 * 1000);
  assert.match(toCsv(night.entries, night.entries[0].clockOut ?? 0), /02:00 \+1/);
});

test("overnight clock-out is labeled with the extra day", () => {
  assert.equal(formatOutLabel(combineLocal("2026-09-21", "09:00"), combineLocal("2026-09-21", "18:00")), "18:00");
  assert.equal(formatOutLabel(combineLocal("2026-09-21", "22:00"), combineLocal("2026-09-22", "02:00")), "02:00 +1");
  assert.equal(formatOutLabel(combineLocal("2026-09-21", "09:00"), null), "now");
});

test("placement blocks a second open interval and detects overlap", () => {
  const open = entry({ id: "open", clockIn: combineLocal("2026-09-21", "09:00") });
  const closed = entry({
    id: "closed",
    clockIn: combineLocal("2026-09-21", "14:00"),
    clockOut: combineLocal("2026-09-21", "16:00"),
  });
  assert.ok(intervalsOverlap(open, { id: "x", clockIn: combineLocal("2026-09-21", "10:00"), clockOut: combineLocal("2026-09-21", "11:00") }, combineLocal("2026-09-21", "12:00")));
  assert.equal(
    placementError([open], { clockIn: combineLocal("2026-09-21", "15:00"), clockOut: null }),
    "A timer is already running. Stop it before leaving this one open.",
  );
  assert.match(
    placementError([closed], {
      clockIn: combineLocal("2026-09-21", "15:00"),
      clockOut: combineLocal("2026-09-21", "17:00"),
    }) ?? "",
    /Overlaps/,
  );
});

test("hours of different jobs stay apart and may overlap", () => {
  const morning = addManual([], {
    clockIn: combineLocal("2026-09-21", "09:00"),
    clockOut: combineLocal("2026-09-21", "13:00"),
    comment: "Bar",
    jobId: "bar",
  });
  assert.equal(morning.ok, true);
  if (!morning.ok) return;
  const clinic = addManual(morning.entries, {
    clockIn: combineLocal("2026-09-21", "09:00"),
    clockOut: combineLocal("2026-09-21", "13:00"),
    comment: "Clínica",
    jobId: "clinic",
  });
  assert.equal(clinic.ok, true);
  if (!clinic.ok) return;
  assert.equal(entriesForJob(clinic.entries, "bar").length, 1);
  assert.equal(entriesForJob(clinic.entries, "clinic").length, 1);
  const clash = addManual(clinic.entries, {
    clockIn: combineLocal("2026-09-21", "12:00"),
    clockOut: combineLocal("2026-09-21", "14:00"),
    comment: "cruce",
    jobId: "bar",
  });
  assert.equal(clash.ok, false);
  const started = clockIn(clinic.entries, combineLocal("2026-09-21", "18:00"), "bar");
  assert.equal(started.ok, true);
  if (!started.ok) return;
  assert.equal(clockIn(started.entries, combineLocal("2026-09-21", "18:01"), "clinic").ok, false);
  const csv = toCsv(entriesForJob(clinic.entries, "clinic"), combineLocal("2026-09-21", "13:00"), [
    { id: "clinic", name: "Clínica" },
  ]);
  assert.match(csv, /Clínica/);
});

test("old hours become the first job and jobs can be renamed or removed", () => {
  const migrated = normalizeStore([entry({ id: "a", clockIn: 1, clockOut: 2, comment: "viejo" })]);
  assert.ok(migrated);
  assert.equal(migrated.jobs.length, 1);
  assert.equal(migrated.jobs[0].name, "Job 1");
  assert.equal(migrated.version, 3);
  assert.deepEqual(migrated.clients, []);
  assert.equal(migrated.entries[0].jobId, migrated.jobs[0].id);
  const added = addJob(migrated, "  Bar  ");
  assert.ok(!("ok" in added));
  assert.equal(added.jobs.length, 2);
  assert.equal(added.activeJobId, added.jobs[1].id);
  assert.equal(added.jobs[1].name, "Bar");
  const renamed = renameJob(added, added.jobs[1].id, "El bar");
  assert.ok(!("ok" in renamed));
  assert.equal(renamed.jobs[1].name, "El bar");
  const withHours = {
    ...renamed,
    entries: [
      entry({ id: "keep", clockIn: 1, clockOut: 2, jobId: renamed.jobs[0].id }),
      entry({ id: "gone", clockIn: 3, clockOut: 4, jobId: renamed.jobs[1].id }),
    ],
  };
  const removed = deleteJob(withHours, renamed.jobs[1].id);
  assert.ok(!("ok" in removed));
  assert.equal(removed.jobs.length, 1);
  assert.deepEqual(
    removed.entries.map((item) => item.id),
    ["keep"],
  );
  const last = deleteJob(migrated, migrated.jobs[0].id);
  assert.equal("ok" in last, true);
  assert.equal(jobSlug("El Bar"), "el-bar");
  assert.equal(jobSlug("Clínica 2"), "clinica-2");
  const parsed = parseBackup(toBackup(renamed));
  assert.equal(parsed.jobs[1].name, "El bar");
  const incoming = normalizeStore({
    version: 2,
    jobs: [{ id: "taller", name: "Taller" }],
    activeJobId: "taller",
    entries: [entry({ id: "t1", clockIn: 9, clockOut: 10, jobId: "taller" })],
  });
  assert.ok(incoming);
  const merged = mergeStores(renamed, incoming);
  assert.equal(merged.jobs.length, 3);
  assert.equal(merged.entries.some((item) => item.jobId === "taller"), true);
  assert.ok(removed.deletedIds.includes(renamed.jobs[1].id));
  assert.ok(removed.deletedIds.includes("gone"));
});

test("vault codes normalize and a blank copy does not steal hours", () => {
  const raw = "A1B2-C3D4-E5F6-7890-ABCD";
  assert.equal(normalizeVaultId(raw), "a1b2c3d4e5f67890abcd");
  assert.equal(formatVaultId("a1b2c3d4e5f67890abcd"), "a1b2-c3d4-e5f6-7890-abcd");
  assert.equal(normalizeVaultId("corto"), null);
  const hours = stampStore({
    version: 2,
    jobs: [{ id: "bar", name: "Bar" }],
    activeJobId: "bar",
    entries: [entry({ id: "e1", clockIn: 1, clockOut: 2, jobId: "bar" })],
    vaultId: "a1b2c3d4e5f67890abcd",
    savedAt: 50,
    deletedIds: [],
  });
  const blank = emptyStore();
  const merged = durableMerge(blank, hours);
  assert.equal(merged.vaultId, "a1b2c3d4e5f67890abcd");
  assert.equal(merged.entries[0].id, "e1");
  const stampedEmpty = stampStore(ensureVault(emptyStore()), 999);
  const recovered = durableMerge(stampedEmpty, hours);
  assert.equal(recovered.entries[0].id, "e1");
  assert.equal(recovered.jobs.length, 1);
  assert.equal(recovered.jobs[0].id, "bar");
  assert.equal(recovered.activeJobId, "bar");
  const generated = ensureVault(emptyStore());
  assert.equal(generated.vaultId.length, 20);
});

test("deletes stay deleted unless a newer copy brings the hours back", () => {
  const base: Store = {
    version: 2,
    jobs: [
      { id: "bar", name: "Bar" },
      { id: "clinic", name: "Clínica" },
    ],
    activeJobId: "bar",
    entries: [
      entry({ id: "keep", clockIn: 1, clockOut: 2, jobId: "bar" }),
      entry({ id: "gone", clockIn: 3, clockOut: 4, jobId: "bar" }),
    ],
    vaultId: "a1b2c3d4e5f67890abcd",
    savedAt: 10,
    deletedIds: [],
  };
  const deleted = stampStore(removeEntry(base, "gone"), 20);
  assert.equal(deleted.entries.some((item) => item.id === "gone"), false);
  assert.ok(deleted.deletedIds.includes("gone"));
  const stale = { ...base, savedAt: 5 };
  const synced = durableMerge(stale, deleted);
  assert.equal(synced.entries.some((item) => item.id === "gone"), false);
  const undone = stampStore({ ...base, deletedIds: [] }, 30);
  const restored = durableMerge(deleted, undone);
  assert.equal(restored.entries.some((item) => item.id === "gone"), true);
  assert.equal(restored.deletedIds.includes("gone"), false);
});

test("a break on one job lets another job clock in", () => {
  const start = combineLocal("2026-09-21", "09:00");
  const bar = clockIn([], start, "bar");
  assert.equal(bar.ok, true);
  if (!bar.ok) return;
  const paused = startBreak(bar.entries, start + 60 * 60 * 1000, "bar");
  assert.equal(paused.ok, true);
  if (!paused.ok) return;
  assert.equal(clockIn(paused.entries, start + 70 * 60 * 1000, "bar").ok, false);
  const clinic = clockIn(paused.entries, start + 70 * 60 * 1000, "clinic");
  assert.equal(clinic.ok, true);
  if (!clinic.ok) return;
  assert.equal(clinic.entries.filter((entry) => entry.clockOut === null).length, 2);
  assert.equal(clockIn(clinic.entries, start + 80 * 60 * 1000, "studio").ok, false);
  const back = resumeBreak(clinic.entries, start + 100 * 60 * 1000, "bar");
  assert.equal(back.ok, true);
  if (!back.ok) return;
  const barEntry = back.entries.find((entry) => entry.jobId === "bar");
  const clinicEntry = back.entries.find((entry) => entry.jobId === "clinic");
  assert.ok(barEntry && clinicEntry);
  assert.equal(onBreak(barEntry), false);
  assert.equal(onBreak(clinicEntry), true);
  assert.equal(trackedMs(clinicEntry, start + 100 * 60 * 1000), 30 * 60 * 1000);
  assert.equal(trackedMs(barEntry, start + 100 * 60 * 1000), 60 * 60 * 1000);
});

test("a break pauses the clock and stays out of the billed minutes", () => {
  const start = combineLocal("2026-09-21", "09:00");
  const started = clockIn([], start, "studio");
  assert.equal(started.ok, true);
  if (!started.ok) return;
  const paused = startBreak(started.entries, start + 60 * 60 * 1000);
  assert.equal(paused.ok, true);
  if (!paused.ok) return;
  assert.equal(onBreak(paused.entries[0]), true);
  assert.equal(trackedMs(paused.entries[0], start + 90 * 60 * 1000), 60 * 60 * 1000);
  assert.equal(durationMs(paused.entries[0], start + 90 * 60 * 1000), 60 * 60 * 1000);
  const resumed = resumeBreak(paused.entries, start + 90 * 60 * 1000);
  assert.equal(resumed.ok, true);
  if (!resumed.ok) return;
  assert.equal(onBreak(resumed.entries[0]), false);
  const ended = clockOut(resumed.entries, start + 3 * 60 * 60 * 1000);
  assert.equal(trackedMs(ended[0]), 150 * 60 * 1000);
  assert.equal(breakMs(ended[0]), 30 * 60 * 1000);
  const stoppedMidBreak = clockOut(paused.entries, start + 105 * 60 * 1000);
  assert.equal(onBreak(stoppedMidBreak[0]), false);
  assert.equal(trackedMs(stoppedMidBreak[0]), 60 * 60 * 1000);
});

test("each item keeps its own clock through a merge and deleted items stay gone", () => {
  const now = 1_800_000_000_000;
  const item = (id: string, comment: string, updatedAt: number): Entry => ({
    id,
    clockIn: now - 7_200_000,
    clockOut: now - 3_600_000,
    comment,
    origin: "manual",
    jobId: "j1",
    billable: true,
    updatedAt,
  });
  const base = emptyStore();
  const laptop = {
    ...base,
    entries: [item("x", "shared x", 100), item("y", "laptop edit y", 1_000)],
    savedAt: 1_000,
    deletedIds: [],
  };
  const phone = {
    ...base,
    entries: [item("x", "phone edit x", 2_000), item("y", "shared y", 100)],
    savedAt: 2_000,
    deletedIds: [],
  };
  const merged = durableMerge(phone, laptop);
  assert.equal(merged.entries.find((entry) => entry.id === "x")?.comment, "phone edit x");
  assert.equal(merged.entries.find((entry) => entry.id === "y")?.comment, "laptop edit y");

  const laptopDeleted = {
    ...base,
    entries: [item("x", "shared x", 100)],
    savedAt: 1_500,
    deletedIds: ["y"],
    deletedAt: { y: 1_500 },
  };
  const zombie = durableMerge(phone, laptopDeleted);
  assert.equal(zombie.entries.some((entry) => entry.id === "y"), false);
  assert.ok(zombie.deletedIds.includes("y"));
  assert.equal(zombie.entries.find((entry) => entry.id === "x")?.comment, "phone edit x");

  const revived = {
    ...base,
    entries: [item("x", "phone edit x", 2_000), item("y", "edited after delete", 3_000)],
    savedAt: 3_000,
    deletedIds: [],
  };
  const back = durableMerge(revived, laptopDeleted);
  assert.equal(back.entries.find((entry) => entry.id === "y")?.comment, "edited after delete");
  assert.equal(back.deletedIds.includes("y"), false);
});

test("settings from the desk survive a fresh phone with default settings", () => {
  const base = emptyStore();
  const job = { id: "j1", name: "Job 1", updatedAt: 5_000 };
  const remote = {
    ...base,
    jobs: [job],
    activeJobId: "j1",
    entries: [
      {
        id: "e1",
        clockIn: combineLocal("2026-12-01", "09:00"),
        clockOut: combineLocal("2026-12-01", "12:00"),
        comment: "desk",
        origin: "manual" as const,
        jobId: "j1",
        billable: true,
        updatedAt: 4_000,
      },
    ],
    settings: {
      businessName: "Estudio Propio",
      email: "yo@ejemplo.com",
      address: "Calle 1",
      currency: "EUR",
      taxPercent: 21,
      nextNumber: 7,
      palette: "oxido" as const,
      weekStart: "sunday" as const,
      nightHour: 20,
    },
    savedAt: 5_000,
    vaultId: "0123456789abcdef0123",
  };
  const phoneEntry = addManual(
    [],
    {
      clockIn: combineLocal("2026-12-31", "10:00"),
      clockOut: combineLocal("2026-12-31", "11:00"),
      comment: "pixel",
      jobId: "j1",
    },
    9_000,
  );
  assert.equal(phoneEntry.ok, true);
  if (!phoneEntry.ok) return;
  const local = { ...base, jobs: [job], activeJobId: "j1", entries: phoneEntry.entries, savedAt: 9_000 };
  const merged = durableMerge(local, remote);
  assert.equal(merged.settings.businessName, "Estudio Propio");
  assert.equal(merged.settings.currency, "EUR");
  assert.equal(merged.settings.taxPercent, 21);
  assert.equal(merged.settings.palette, "oxido");
  assert.equal(merged.settings.weekStart, "sunday");
  assert.equal(merged.settings.nightHour, 20);
  assert.equal(merged.settings.nextNumber, 7);
  assert.equal(merged.entries.length, 2);
  assert.equal(isBlankStore(emptyStore()), true);
  assert.equal(isBlankStore({ ...emptyStore(), settings: { ...emptyStore().settings, currency: "EUR" } }), false);
});

test("removing a client keeps its rate on the jobs and their hours", () => {
  const now = 1_800_000_000_000;
  const client = { id: "c1", name: "ACME", email: "", address: "", hourlyRate: 80 };
  const job = { id: "j1", name: "Job 1", clientId: "c1" };
  const entry = {
    id: "e1",
    clockIn: now - 3 * 3_600_000,
    clockOut: now - 3_600_000,
    comment: "2h of work",
    origin: "manual" as const,
    jobId: "j1",
    billable: true,
  };
  const base = stampStore({ ...emptyStore(), jobs: [job], activeJobId: "j1", clients: [client], entries: [entry], savedAt: 1 });
  const removed = deleteClient(base, "c1", 2);
  assert.ok(!("ok" in removed));
  const left = removed.jobs.find((item) => item.id === "j1");
  assert.ok(left);
  assert.equal(left.clientId, undefined);
  assert.equal(left.hourlyRate, 80);
  assert.ok(removed.deletedIds.includes("c1"));

  const live = {
    ...base,
    entries: [{ ...entry, updatedAt: 100 }],
    savedAt: 100,
  };
  const untangled = {
    ...base,
    jobs: [{ ...job, clientId: undefined, hourlyRate: 80, updatedAt: 200 }],
    clients: [],
    entries: [{ ...entry, jobId: "j1", updatedAt: 100 }],
    deletedIds: ["c1"],
    deletedAt: { c1: 200 },
    savedAt: 200,
  };
  const synced = durableMerge(live, untangled);
  assert.equal(synced.clients.length, 0);
  assert.ok(synced.deletedIds.includes("c1"));
  const restored = stampChanges(synced, { ...synced, clients: [client], jobs: [job], deletedIds: [], deletedAt: undefined }, 300);
  const afterUndo = durableMerge(restored, untangled);
  assert.equal(afterUndo.clients.some((item) => item.id === "c1"), true);
});

test("restoring a deleted item wins against the old tombstone", () => {
  const base = stampStore(
    {
      ...emptyStore(),
      jobs: [{ id: "j1", name: "Job 1" }],
      activeJobId: "j1",
      entries: [
        {
          id: "e1",
          clockIn: 1,
          clockOut: 2,
          comment: "old",
          origin: "manual" as const,
          jobId: "j1",
          billable: true,
        },
      ],
      savedAt: 100,
    },
    100,
  );
  const deleted = stampStore(removeEntry(base, "e1", 200), 200);
  const stale = { ...base, savedAt: 50 };
  assert.equal(durableMerge(stale, deleted).entries.length, 0);
  const undo = stampChanges(deleted, base, 300);
  const merged = durableMerge(undo, deleted);
  assert.equal(merged.entries.length, 1);
  assert.equal(merged.deletedIds.includes("e1"), false);
});

test("comma decimals parse as numbers", () => {
  assert.equal(parseDecimal("12,5"), 12.5);
  assert.equal(parseDecimal(" 0,25 "), 0.25);
  assert.equal(parseDecimal("12.5"), 12.5);
  assert.equal(Number.isNaN(parseDecimal("")), true);
  assert.equal(Number.isNaN(parseDecimal("abc")), true);
});
