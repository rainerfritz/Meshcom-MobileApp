// The driver of the app: the plugin, the shared SQLiteConnection object, the SecretStore setup, the one-time close of a
// leftover native connection (stale.ts) and the connection lock.
import SecretStore from "../SecretStore";
import { withConnLock } from "../ConnLock";
import DatabaseService from "../DataBaseService";
import { createPluginDriver } from "./plugin";
import { closeStaleMc5 } from "./stale";
import type { Mc5Driver } from "./driver";

export function appDriver(): Mc5Driver {
  return createPluginDriver({
    getConnection: () => DatabaseService.getConnection(),
    ready: async () => {
      const conn = DatabaseService.getConnection();
      await SecretStore.setup(conn);
      await closeStaleMc5(conn); // once per run, before the first connection of meshcom_mc5 or the first consistency check
    },
    lock: withConnLock,
  });
}
