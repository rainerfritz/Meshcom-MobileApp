import { describe, it, expect, vi, beforeEach } from "vitest";
import type { SQLiteConnection } from "@capacitor-community/sqlite";

vi.mock("@capacitor/core", () => ({ Capacitor: { isNativePlatform: () => true } }));
vi.mock("../utils/LogService", () => ({ default: { log: vi.fn() } }));

// Model of the SQLite plugin: the JS side and the native side each keep their own list of connections.
// createConnection makes the native connection first and enters it in the JS list only when the call returns.
// checkConnectionsConsistency behaves like CapacitorSQLite.java: native connections the JS side does not list are
// dropped; when the JS side lists more than the native side, all connections are closed.
class FakePlugin {
  js = new Map<string, FakeDb>();
  native = new Set<string>();
  opened = new Set<string>();
  rows = new Map<string, string>();
  gate: Promise<void> = Promise.resolve();
  ios = false;

  noConn(op: string, name: string): Error {
    if (this.ios) return new Error("Connection to " + name + " not available"); // CapacitorSQLite.swift
    return new Error(op + ": No available connection for database " + name);
  }

  async isSecretStored() { return { result: true }; }
  async setEncryptionSecret() {}
  async isConnection(name: string) { return { result: this.js.has(name) }; }
  async retrieveConnection(name: string) { return this.js.get(name)!; }

  async createConnection(name: string) {
    if (this.native.has(name)) throw new Error("Connection " + name + " already exists");
    this.native.add(name);
    await this.gate;   // the window between the native create and the JS list entry
    const db = new FakeDb(this, name);
    this.js.set(name, db);
    return db;
  }

  async closeConnection(name: string) {
    if (!this.native.has(name)) throw this.noConn("CloseConnection", name);
    this.native.delete(name);
    this.opened.delete(name);
    this.js.delete(name);
  }

  async checkConnectionsConsistency() {
    const conns = [...this.js.keys()];
    for (const n of [...this.native]) if (!conns.includes(n)) { this.native.delete(n); this.opened.delete(n); }
    if (this.native.size < conns.length) {
      this.native.clear();
      this.opened.clear();
      this.js.clear();
      return { result: false };
    }
    return { result: true };
  }
}

class FakeDb {
  constructor(private p: FakePlugin, private name: string) {}
  private need(op: string) { if (!this.p.native.has(this.name)) throw this.p.noConn(op, this.name); }
  async isDBOpen() { this.need("isDBOpen"); return { result: this.p.opened.has(this.name) }; }
  async open() { this.need("open"); this.p.opened.add(this.name); }
  async execute() { this.need("execute"); }
  async run(_sql: string, v: string[]) { this.need("run"); this.p.rows.set(v[0] + "|" + v[1], v[2]); }
  async query(_sql: string, v: string[]) {
    this.need("query");
    const val = this.p.rows.get(v[0] + "|" + v[1]);
    return { values: val === undefined ? [] : [{ value: val }] };
  }
}

const load = async () => {
  vi.resetModules();
  const { default: SecretStore } = await import("./SecretStore");
  const { withConnLock } = await import("./ConnLock");
  return { SecretStore, withConnLock };
};

describe("SecretStore connection", () => {
  let p: FakePlugin;
  beforeEach(() => { p = new FakePlugin(); });

  it("keeps its connection when a consistency check of the main database runs while it is being made", async () => {
    const { SecretStore, withConnLock } = await load();
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    expect(await SecretStore.setup(p as any)).toBe(true);
    await SecretStore.put("pin", "3C:61:05:34:1C:26", "123456");

    // the main database closed everything (as after a BLE disconnect), only the main connection is made again
    p.native.clear(); p.opened.clear(); p.js.clear();
    p.native.add("meshcom"); p.js.set("meshcom", new FakeDb(p, "meshcom"));

    // hold the secrets connection in the window between native create and JS list entry
    let release!: () => void;
    p.gate = new Promise<void>((r) => { release = r; });
    const read = SecretStore.get("pin", "3C:61:05:34:1C:26");
    // wait until the secrets connection exists natively but is not yet in the JS list
    for (let i = 0; i < 100 && !p.native.has("meshcom_secrets"); i++) await new Promise((r) => setTimeout(r, 0));
    expect(p.native.has("meshcom_secrets") && !p.js.has("meshcom_secrets")).toBe(true);
    // DatabaseService.checkDbConn: consistency check under the same lock, started inside that window
    const check = withConnLock(() => p.checkConnectionsConsistency());
    await new Promise((r) => setTimeout(r, 0));
    release();

    expect(await read).toBe("123456");
    expect((await check).result).toBe(true);
    expect(p.native.has("meshcom_secrets")).toBe(true);
  });

  it("makes the connection again when the plugin dropped it on the native side", async () => {
    const { SecretStore } = await load();
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    await SecretStore.setup(p as any);
    await SecretStore.put("pin", "dev", "654321");

    // the state from the log: the JS side still lists the connection, the native side dropped it
    p.native.delete("meshcom_secrets");
    p.opened.delete("meshcom_secrets");

    expect(await SecretStore.get("pin", "dev")).toBe("654321");
    expect(await SecretStore.get("pin", "dev")).toBe("654321");
  });
});

describe("SecretStore connection, iOS wording", () => {
  it("makes the connection again when the plugin dropped it on the native side", async () => {
    const { SecretStore } = await load();
    const p = new FakePlugin();
    p.ios = true;
    await SecretStore.setup(p as unknown as SQLiteConnection);
    await SecretStore.put("pin", "dev", "654321");
    p.native.delete("meshcom_secrets");
    p.opened.delete("meshcom_secrets");
    expect(await SecretStore.get("pin", "dev")).toBe("654321");
  });
});

describe("withConnLock", () => {
  it("runs the jobs one after the other, also after a failing job", async () => {
    const { withConnLock } = await load();
    const order: string[] = [];
    const slow = withConnLock(async () => { await new Promise((r) => setTimeout(r, 5)); order.push("a"); });
    const failing = withConnLock(async () => { order.push("b"); throw new Error("x"); });
    const fast = withConnLock(async () => { order.push("c"); return 1; });
    await slow;
    await expect(failing).rejects.toThrow("x");
    expect(await fast).toBe(1);
    expect(order).toEqual(["a", "b", "c"]);
  });
});
