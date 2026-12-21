// Secrets of the app (LAN node passwords, BLE PINs) in a small database of their own, encrypted with SQLCipher.
// The key is a random passphrase made once and kept by the SQLite plugin (iOS Keychain, Android Keystore protected
// preferences). The main database (meshcom) stays unencrypted and is never touched by this store.
// When the store cannot be used (web, encryption off, setup error) everything falls back to the plaintext columns
// of the main database, as before.

import { Capacitor } from "@capacitor/core";
import { SQLiteConnection, SQLiteDBConnection } from "@capacitor-community/sqlite";
import LogS from "../utils/LogService";
import { withConnLock } from "./ConnLock";
import { isConnGone } from "./ConnGone";

export type SecretKind = "lan" | "pin" | "mc5key";

const SECRETS_DB = "meshcom_secrets";

const randomPassphrase = (): string => {
  const b = new Uint8Array(32);
  crypto.getRandomValues(b);
  return Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
};

// Moves plaintext secrets into the store. A plaintext value is cleared only after the store holds it and reads it
// back unchanged; anything that fails stays in plaintext and is tried again at the next start.
export const migrateSecrets = async (
  rows: { id: string, value: string }[],
  put: (id: string, value: string) => Promise<boolean>,
  get: (id: string) => Promise<string | null>,
  clearPlain: (id: string) => Promise<void>,
): Promise<number> => {
  let moved = 0;
  for (const r of rows) {
    if (r.value === "") continue;
    if (!(await put(r.id, r.value))) continue;
    if ((await get(r.id)) !== r.value) continue;
    await clearPlain(r.id);
    moved++;
  }
  return moved;
};

class SecretStore {
  private static setupDone: Promise<boolean> | null = null;
  private static ok = false;
  private static waiting: (() => void)[] = [];
  private static conn: SQLiteConnection | null = null;

  // Once per app run, before the main database gets its connection (DatabaseService.checkDbConn waits for it):
  // making the passphrase closes all connections of the plugin. Never throws; false: plaintext fallback.
  static setup(conn: SQLiteConnection): Promise<boolean> {
    if (SecretStore.setupDone === null) {
      SecretStore.conn = conn;
      SecretStore.setupDone = SecretStore.doSetup(conn);
      void SecretStore.setupDone.then(() => SecretStore.waiting.splice(0).forEach(go => go()));
    }
    return SecretStore.setupDone;
  }

  // Once more after a failed setup (the keychain of the phone was locked). Only when the passphrase is there already: making
  // one closes all connections of the plugin, also that of the main database.
  static retrySetup(): Promise<boolean> {
    const conn = SecretStore.conn;
    const last = SecretStore.setupDone;
    if (conn === null || last === null) return Promise.resolve(false);
    const next = last.then(async (ok) => ok || await SecretStore.doSetup(conn, false));
    SecretStore.setupDone = next;
    return next;
  }

  private static async doSetup(conn: SQLiteConnection, mayMake = true): Promise<boolean> {
    if (!Capacitor.isNativePlatform()) return false;
    try {
      if (!(await conn.isSecretStored()).result) {
        if (!mayMake) throw new Error("no passphrase yet, it is made at the next app start");
        LogS.log(0, "[SECRETS] making the key of the secrets database");
        await conn.setEncryptionSecret(randomPassphrase());
      }
      const db = await SecretStore.openDb();
      await db.execute(`CREATE TABLE IF NOT EXISTS secrets (
          kind TEXT NOT NULL,
          id TEXT NOT NULL,
          value TEXT NOT NULL,
          PRIMARY KEY (kind, id)
        );`);
      SecretStore.ok = true;
      LogS.log(0, "[SECRETS] encrypted secrets database ready");
    } catch (e) {
      SecretStore.ok = false;
      LogS.log(1, "[SECRETS] not available, secrets stay in plaintext: " + e);
    }
    return SecretStore.ok;
  }

  // the connection of the secrets database; made again when the plugin dropped it (consistency check).
  // Under the connection lock, so a consistency check of the main database cannot run while it is being made.
  private static openDb(): Promise<SQLiteDBConnection> {
    return withConnLock(async () => {
      const conn = SecretStore.conn!;
      if ((await conn.isConnection(SECRETS_DB, false)).result) {
        const db = await conn.retrieveConnection(SECRETS_DB, false);
        try {
          if (!(await db.isDBOpen()).result) await db.open();
          return db;
        } catch (e) {
          // the JS side still lists it but the native side dropped it: createConnection makes it again and
          // replaces the stale JS entry
          if (!isConnGone(e)) throw e;
          LogS.log(0, "[SECRETS] the plugin dropped the connection, it is made again");
        }
      }
      const db = await SecretStore.createDb(conn);
      if (!(await db.isDBOpen()).result) await db.open();
      return db;
    });
  }

  // isConnection only knows the JS side. After a reload of the WebView (iOS ends the web process in the background)
  // the native plugin still holds the connection of the last run and createConnection fails with "already exists":
  // that stale native connection is closed and the connection made again. The main database is not touched.
  private static async createDb(conn: SQLiteConnection): Promise<SQLiteDBConnection> {
    try {
      return await conn.createConnection(SECRETS_DB, true, "secret", 1, false);
    } catch (e) {
      if (!String(e).includes("already exists")) throw e;
      LogS.log(0, "[SECRETS] the plugin still holds the connection of the last run, it is made again");
      await conn.closeConnection(SECRETS_DB, false);
      return await conn.createConnection(SECRETS_DB, true, "secret", 1, false);
    }
  }

  // Resolves when the setup has ended, or after `limitMs` without one: the main database starts it, and somebody who
  // reads at app start may come first.
  static whenSetup(limitMs = 15_000): Promise<void> {
    if (SecretStore.setupDone !== null) return SecretStore.setupDone.then(() => undefined);
    return new Promise(resolve => {
      SecretStore.waiting.push(resolve);
      setTimeout(resolve, limitMs);
    });
  }

  static async available(): Promise<boolean> {
    if (SecretStore.setupDone === null) return false;
    return await SecretStore.setupDone;
  }

  static async get(kind: SecretKind, id: string): Promise<string | null> {
    if (!(await SecretStore.available())) return null;
    try {
      const db = await SecretStore.openDb();
      const res = await db.query("SELECT value FROM secrets WHERE kind = ? AND id = ?;", [kind, id]);
      return res.values && res.values.length > 0 ? res.values[0].value as string : null;
    } catch (e) {
      LogS.log(1, "[SECRETS] read failed: " + e);
      return null;
    }
  }

  // Like get(), but a store that cannot be read throws: the caller must not take "not readable" for "not there"
  // (an own MeshCom 5 key would be replaced by a new one).
  static async read(kind: SecretKind, id: string): Promise<string | null> {
    if (!(await SecretStore.available())) throw new Error("the secrets database is not available");
    const db = await SecretStore.openDb();
    const res = await db.query("SELECT value FROM secrets WHERE kind = ? AND id = ?;", [kind, id]);
    return res.values && res.values.length > 0 ? res.values[0].value as string : null;
  }

  // true when the store holds the value
  static async put(kind: SecretKind, id: string, value: string): Promise<boolean> {
    if (!(await SecretStore.available())) return false;
    try {
      const db = await SecretStore.openDb();
      await db.run("INSERT INTO secrets (kind, id, value) VALUES (?, ?, ?) "
        + "ON CONFLICT(kind, id) DO UPDATE SET value = excluded.value;", [kind, id, value]);
      return true;
    } catch (e) {
      LogS.log(1, "[SECRETS] write failed: " + e);
      return false;
    }
  }

  static async remove(kind: SecretKind, id: string): Promise<void> {
    if (!(await SecretStore.available())) return;
    try {
      const db = await SecretStore.openDb();
      await db.run("DELETE FROM secrets WHERE kind = ? AND id = ?;", [kind, id]);
    } catch (e) {
      LogS.log(1, "[SECRETS] delete failed: " + e);
    }
  }

  static async removeAll(kind: SecretKind): Promise<void> {
    if (!(await SecretStore.available())) return;
    try {
      const db = await SecretStore.openDb();
      await db.run("DELETE FROM secrets WHERE kind = ?;", [kind]);
    } catch (e) {
      LogS.log(1, "[SECRETS] delete failed: " + e);
    }
  }
}

export default SecretStore;
