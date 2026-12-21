// Tables of meshcom_mc5 and the way up from older versions. The version is PRAGMA user_version; step i takes a
// database from version i to i + 1 in one transaction together with the new version number, so an interrupted
// upgrade leaves the old version in place. A database written by a newer app is not touched.
import type { Mc5Driver } from "./driver";
import { intOf } from "./driver";

export const SCHEMA_VERSION = 1;

export type MigrationStep = readonly string[];

const V1: MigrationStep = [
  // blocks of an object that is still coming in; the map of blocks is the set of rows in part_blocks
  `CREATE TABLE parts (
    sender TEXT NOT NULL, xid INTEGER NOT NULL, digest TEXT NOT NULL,
    kind INTEGER NOT NULL, format INTEGER NOT NULL, size INTEGER NOT NULL, block_length INTEGER NOT NULL,
    name TEXT NOT NULL, created INTEGER NOT NULL, touched INTEGER NOT NULL,
    PRIMARY KEY (sender, xid, digest))`,
  `CREATE TABLE part_blocks (
    sender TEXT NOT NULL, xid INTEGER NOT NULL, digest TEXT NOT NULL, idx INTEGER NOT NULL, data TEXT NOT NULL,
    PRIMARY KEY (sender, xid, digest, idx)) WITHOUT ROWID`,
  // finished objects of both directions; direction 0 (sent) has xid NULL, so its key never collides
  `CREATE TABLE objects (
    id INTEGER PRIMARY KEY AUTOINCREMENT, direction INTEGER NOT NULL, peer TEXT NOT NULL, own_call TEXT NOT NULL,
    kind INTEGER NOT NULL, format INTEGER NOT NULL, name TEXT NOT NULL, size INTEGER NOT NULL,
    block_length INTEGER NOT NULL, at INTEGER NOT NULL, seen INTEGER NOT NULL, xid INTEGER, digest TEXT NOT NULL,
    state TEXT NOT NULL, reason INTEGER NOT NULL, data TEXT NOT NULL)`,
  "CREATE UNIQUE INDEX objects_key ON objects (peer, xid, digest)",
  "CREATE INDEX objects_at ON objects (at)",
  // what is left of a deleted incoming object for 24 hours: the key and its id, never the data
  `CREATE TABLE tombstones (
    sender TEXT NOT NULL, xid INTEGER NOT NULL, digest TEXT NOT NULL, object_id INTEGER NOT NULL,
    kind INTEGER NOT NULL, size INTEGER NOT NULL, block_length INTEGER NOT NULL, at INTEGER NOT NULL,
    PRIMARY KEY (sender, xid, digest))`,
  // admissions of the last 24 hours per sender (limit per day), also of parts and objects that are gone again
  `CREATE TABLE ledger (
    id INTEGER PRIMARY KEY AUTOINCREMENT, sender TEXT NOT NULL, xid INTEGER NOT NULL, digest TEXT NOT NULL,
    size INTEGER NOT NULL, at INTEGER NOT NULL)`,
  "CREATE INDEX ledger_sender ON ledger (sender, at)",
  "CREATE TABLE xids (xid INTEGER PRIMARY KEY, at INTEGER NOT NULL)",
  `CREATE TABLE texts (
    id INTEGER PRIMARY KEY AUTOINCREMENT, ref INTEGER NOT NULL, state TEXT NOT NULL, reason TEXT, dst TEXT NOT NULL,
    text TEXT NOT NULL, priority INTEGER NOT NULL, sign INTEGER NOT NULL, at INTEGER NOT NULL, msg_id INTEGER)`,
  "CREATE INDEX texts_at ON texts (at)",
  `CREATE TABLE marks (
    call TEXT NOT NULL, msg_id INTEGER NOT NULL, hash TEXT NOT NULL, state TEXT NOT NULL, old INTEGER NOT NULL,
    public_key TEXT NOT NULL, at INTEGER NOT NULL, stored INTEGER NOT NULL, PRIMARY KEY (call, msg_id, hash, public_key))`,
  "CREATE INDEX marks_stored ON marks (stored)",
  `CREATE TABLE heard_keys (
    call TEXT NOT NULL, body TEXT NOT NULL, heard INTEGER NOT NULL, confirmed INTEGER NOT NULL,
    PRIMARY KEY (call, body))`,
];

export const MIGRATIONS: readonly MigrationStep[] = [V1];

export async function readVersion(d: Mc5Driver): Promise<number> {
  const rows = await d.query("PRAGMA user_version");
  return intOf(rows[0]?.user_version) ?? 0;
}

/** Brings the database to the last step. Throws when it is newer than this app knows. */
export async function migrate(d: Mc5Driver, steps: readonly MigrationStep[] = MIGRATIONS): Promise<number> {
  let version = await readVersion(d);
  if (version > steps.length) throw new Error(`meshcom_mc5 has version ${version}, this app knows ${steps.length}`);
  while (version < steps.length) {
    const step = steps[version];
    const next = version + 1;
    await d.transaction(async (tx) => {
      for (const sql of step) await tx.run(sql);
      await tx.run(`PRAGMA user_version = ${next}`); // a number made here, not a value of the caller
    });
    version = next;
  }
  return version;
}
