import { describe, it, expect, vi } from "vitest";
import SecretStore, { migrateSecrets } from "./SecretStore";

describe("migrateSecrets", () => {
  it("clears the plaintext only after the store reads the value back", async () => {
    const store = new Map<string, string>();
    const cleared: string[] = [];
    const n = await migrateSecrets(
      [{ id: "10.0.0.32", value: "pw1" }, { id: "10.0.0.106", value: "pw2" }],
      async (id, v) => { store.set(id, v); return true; },
      async (id) => store.get(id) ?? null,
      async (id) => { cleared.push(id); },
    );
    expect(n).toBe(2);
    expect(cleared).toEqual(["10.0.0.32", "10.0.0.106"]);
  });

  it("keeps the plaintext when the store fails or reads back something else", async () => {
    const clear = vi.fn(async () => {});
    expect(await migrateSecrets([{ id: "a", value: "x" }], async () => false, async () => "x", clear)).toBe(0);
    expect(await migrateSecrets([{ id: "a", value: "x" }], async () => true, async () => null, clear)).toBe(0);
    expect(await migrateSecrets([{ id: "a", value: "x" }], async () => true, async () => "y", clear)).toBe(0);
    expect(clear).not.toHaveBeenCalled();
  });

  it("skips empty values", async () => {
    const put = vi.fn(async () => true);
    expect(await migrateSecrets([{ id: "a", value: "" }], put, async () => "", async () => {})).toBe(0);
    expect(put).not.toHaveBeenCalled();
  });
});

describe("whenSetup", () => {
  it("a reader at app start waits for the setup, but not for ever", async () => {
    vi.useFakeTimers();
    try {
      let ready = false;
      void SecretStore.whenSetup(1000).then(() => { ready = true; });
      await vi.advanceTimersByTimeAsync(999);
      expect(ready).toBe(false);
      await vi.advanceTimersByTimeAsync(1);
      expect(ready).toBe(true);
    } finally { vi.useRealTimers(); }
  });

  it("goes on as soon as the setup has ended", async () => {
    vi.resetModules();
    const Fresh = (await import("./SecretStore")).default;
    let ready = false;
    const wait = Fresh.whenSetup(60_000).then(() => { ready = true; });
    expect(ready).toBe(false);
    await Fresh.setup({} as Parameters<typeof SecretStore.setup>[0]);
    await wait;
    expect(ready).toBe(true);
  });
});

describe("read", () => {
  it("throws when the store is not there, so nobody takes it for an empty one", async () => {
    await expect(SecretStore.read("mc5key", "own")).rejects.toThrow(/not available/);
    expect(await SecretStore.get("mc5key", "own")).toBeNull();
  });
});

describe("retrySetup", () => {
  const fresh = async (state: { stored: boolean; locked: boolean }) => {
    vi.resetModules();
    vi.doMock("@capacitor/core", () => ({ Capacitor: { isNativePlatform: () => true } }));
    const db = { isDBOpen: async () => ({ result: true }), open: async () => undefined, execute: async () => ({}), query: async () => ({ values: [{ value: "seed" }] }) };
    const setEncryptionSecret = vi.fn(async () => { state.stored = true; });
    const conn = {
      isSecretStored: async () => { if (state.locked) throw new Error("locked"); return { result: state.stored }; }, setEncryptionSecret,
      isConnection: async () => ({ result: false }), createConnection: async () => db,
    };
    const Fresh = (await import("./SecretStore")).default;
    vi.doUnmock("@capacitor/core");
    return { Fresh, conn: conn as unknown as Parameters<typeof Fresh.setup>[0], setEncryptionSecret };
  };

  it("works after the keychain was locked at app start", async () => {
    const state = { stored: true, locked: true };
    const { Fresh, conn } = await fresh(state);
    expect(await Fresh.setup(conn)).toBe(false);
    await expect(Fresh.read("mc5key", "own")).rejects.toThrow();
    state.locked = false;
    expect(await Fresh.retrySetup()).toBe(true);
    expect(await Fresh.read("mc5key", "own")).toBe("seed");
  });

  it("makes no passphrase later: that would close the main database", async () => {
    const state = { stored: false, locked: true };
    const { Fresh, conn, setEncryptionSecret } = await fresh(state);
    await Fresh.setup(conn);
    state.locked = false;
    expect(await Fresh.retrySetup()).toBe(false);
    expect(setEncryptionSecret).not.toHaveBeenCalled();
  });
});
