import assert from "node:assert/strict";
import test from "node:test";
import { emptyStore, newVaultId, stampStore } from "./model.ts";
import { newSyncKey, openStore, pullDesk, saveDesk, sealStore } from "./sync.ts";
import { DRIVE_SCOPE, loadDriveToken, parseDriveRecord, prepareDrive } from "./drive.ts";

test("a drive file keeps the key beside the sealed desk", async () => {
  const desk = newVaultId();
  const key = newSyncKey();
  const store = stampStore({ ...emptyStore(), vaultId: desk });
  const blob = await sealStore(store, key);
  const parsed = parseDriveRecord({ v: 1, desk, key, rev: 2, blob });
  assert.ok(parsed);
  assert.equal(parsed.key, key);
  assert.equal(parsed.desk, desk);
  assert.equal(parsed.rev, 2);
  const opened = await openStore(parsed.blob, parsed.key);
  assert.equal(opened?.vaultId, desk);
  assert.equal(parseDriveRecord({ v: 1, desk: "nope", key, rev: 1, blob }), null);
  assert.equal(parseDriveRecord({ v: 2, desk, key, rev: 1, blob }), null);
  assert.equal(parseDriveRecord({ v: 1, desk, key: "short", rev: 1, blob }), null);
});

test("without Google Drive the desk stays on this browser", async () => {
  const desk = newVaultId();
  const key = newSyncKey();
  const store = stampStore({ ...emptyStore(), vaultId: desk });
  assert.deepEqual(await pullDesk(desk, key), { ok: true, rev: 0, store: null });
  const saved = await saveDesk(desk, key, store);
  assert.equal(saved.ok, true);
  if (saved.ok) assert.equal(saved.store.vaultId, desk);
});

test("an expired drive token refreshes silently instead of stopping sync", async () => {
  const scoped = globalThis as typeof globalThis & {
    window?: unknown;
    localStorage?: unknown;
    google?: unknown;
  };
  const previousWindow = scoped.window;
  const previousStorage = scoped.localStorage;
  const previousGoogle = scoped.google;
  const memory = new Map<string, string>();
  memory.set("horas.driveToken", JSON.stringify({ accessToken: "expired", expiresAt: Date.now() - 1_000 }));
  memory.set(
    "horas.google",
    JSON.stringify({ sub: "108234987234987234987", email: "ada@example.com", name: "Ada", desk: "ab".repeat(10) }),
  );
  scoped.localStorage = {
    getItem: (key: string) => (memory.has(key) ? memory.get(key) : null),
    setItem: (key: string, value: string) => memory.set(key, String(value)),
    removeItem: (key: string) => memory.delete(key),
  };
  scoped.window = scoped;
  scoped.google = {
    accounts: {
      id: {},
      oauth2: {
        initTokenClient: (config: {
          callback: (response: { access_token?: string; expires_in?: number; scope?: string }) => void;
        }) => ({
          requestAccessToken: () =>
            config.callback({ access_token: "fresh", expires_in: 3600, scope: DRIVE_SCOPE }),
        }),
      },
    },
  };
  try {
    assert.equal(await prepareDrive(), true);
    assert.equal(loadDriveToken(), "fresh");
  } finally {
    if (previousWindow === undefined) delete scoped.window;
    else scoped.window = previousWindow;
    if (previousStorage === undefined) delete scoped.localStorage;
    else scoped.localStorage = previousStorage;
    if (previousGoogle === undefined) delete scoped.google;
    else scoped.google = previousGoogle;
  }
});

test("a drive account that cannot refresh reports failure instead of a silent save", async () => {
  const scoped = globalThis as typeof globalThis & {
    window?: unknown;
    localStorage?: unknown;
    google?: unknown;
  };
  const previousWindow = scoped.window;
  const previousStorage = scoped.localStorage;
  const previousGoogle = scoped.google;
  const memory = new Map<string, string>();
  memory.set("horas.driveToken", JSON.stringify({ accessToken: "expired", expiresAt: Date.now() - 1_000 }));
  memory.set(
    "horas.google",
    JSON.stringify({ sub: "108234987234987234987", email: "ada@example.com", name: "Ada", desk: "ab".repeat(10) }),
  );
  scoped.localStorage = {
    getItem: (key: string) => (memory.has(key) ? memory.get(key) : null),
    setItem: (key: string, value: string) => memory.set(key, String(value)),
    removeItem: (key: string) => memory.delete(key),
  };
  scoped.window = scoped;
  scoped.google = { accounts: { id: {} } };
  try {
    const desk = newVaultId();
    const key = newSyncKey();
    const store = stampStore({ ...emptyStore(), vaultId: desk });
    const pulled = await pullDesk(desk, key);
    assert.equal(pulled.ok, false);
    const saved = await saveDesk(desk, key, store);
    assert.equal(saved.ok, false);
  } finally {
    if (previousWindow === undefined) delete scoped.window;
    else scoped.window = previousWindow;
    if (previousStorage === undefined) delete scoped.localStorage;
    else scoped.localStorage = previousStorage;
    if (previousGoogle === undefined) delete scoped.google;
    else scoped.google = previousGoogle;
  }
});
