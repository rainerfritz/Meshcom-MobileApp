// The connection of meshcom_mc5 that the last run of the web view left in the native plugin.
// If the web view dies inside a transaction of meshcom_mc5 and the first consistency check after the reload is the one of
// the main database, the plugin drops the native entry the new JS side does not know WITHOUT closing it
// (CapacitorSQLite.java about 699, CapacitorSQLite.swift about 651). That orphan keeps the open transaction and the lock
// on the file until the app is killed. So once per app run, before the first consistency check, the native connection of
// meshcom_mc5 is closed (which rolls the transaction back); the error "no such connection" is the normal case.
// One place, one time, under withConnLock, before either database is connected:
// - DatabaseService.connectMainDb (already inside the lock) calls closeStaleMc5InLock before its consistency check;
// - the driver of meshcom_mc5 (default.ts) calls closeStaleMc5 in its ready step, before it makes its connection.
// Whoever comes first does it, the other one finds it done. It never closes a connection of this run: the JS list
// knows that one (isConnection), and a connection is only made after the step.
import LogS from "../../utils/LogService";
import { withConnLock } from "../ConnLock";
import { MC5_DB_NAME } from "./plugin";
import type { PluginConn } from "./plugin";

let done = false;

type Closer = Pick<PluginConn, "isConnection" | "closeConnection">;

/** For a caller that holds the connection lock already. Never throws. */
export async function closeStaleMc5InLock(conn: Closer): Promise<void> {
  if (done) return;
  done = true;
  try {
    if ((await conn.isConnection(MC5_DB_NAME, false)).result) return; // this run holds it
    await conn.closeConnection(MC5_DB_NAME, false);
    LogS.log(0, "[MC5] closed the connection of the last run of meshcom_mc5");
  } catch {
    // nothing held natively: nothing to close
  }
}

/** Takes the connection lock itself (not once it is done): never call it from inside withConnLock (not reentrant). */
export const closeStaleMc5 = (conn: Closer): Promise<void> =>
  done ? Promise.resolve() : withConnLock(() => closeStaleMc5InLock(conn));
