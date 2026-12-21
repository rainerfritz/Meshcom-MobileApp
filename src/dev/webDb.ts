// Dev builds only (see the import.meta.env.DEV guard in main.tsx): lets the app start in a desktop browser.
// - SQLite: @capacitor-community/sqlite runs on jeep-sqlite (sql.js, data in IndexedDB) in a browser. The web
//   store has to be initialised before the first DatabaseService call, so src/DBservices/DataBaseService.ts
//   works unchanged and the data survives a reload.
// - Capacitor plugins without a web implementation (Keyboard) reject their calls with UNIMPLEMENTED. That is
//   harmless here, so the rejection is muted instead of flooding the console.

import { Capacitor } from "@capacitor/core";
import { CapacitorSQLite, SQLiteConnection } from "@capacitor-community/sqlite";
import { defineCustomElements as defineJeepSqlite } from "jeep-sqlite/loader";
// jeep-sqlite carries the JavaScript part of sql.js 1.10.3 and needs exactly that wasm (MIT, from the npm package).
// Neither node_modules/sql.js nor public/assets/sql-wasm.wasm (1.10.2) fits. Used by the dev server only.
import wasmUrl from "./sqljs-1.10.3/sql-wasm.wasm?url";

// jeep-sqlite wants the directory and appends the file name itself
const WASM_DIR = wasmUrl.slice(0, wasmUrl.lastIndexOf("/"));

let prepared: Promise<void> | null = null;

const isUnimplemented = (reason: unknown): boolean => {
  const r = reason as { code?: unknown, message?: unknown } | null;
  return r?.code === "UNIMPLEMENTED" || (typeof r?.message === "string" && r.message.includes("not implemented on web"));
};

const muteUnimplementedPlugins = (): void => {
  window.addEventListener("unhandledrejection", (e) => {
    if (!isUnimplemented(e.reason)) return;
    e.preventDefault();
    console.debug("[dev] Capacitor plugin without web implementation:", (e.reason as Error).message);
  });
};

const initSqliteWeb = async (): Promise<void> => {
  defineJeepSqlite(window);
  const el = document.createElement("jeep-sqlite");
  el.setAttribute("wasmpath", WASM_DIR);
  el.setAttribute("autosave", "true");
  document.body.appendChild(el);
  await customElements.whenDefined("jeep-sqlite");
  await new SQLiteConnection(CapacitorSQLite).initWebStore();
};

// Returns at once on a phone. In a browser it resolves when the SQLite web store is ready.
export const prepareWebDev = (): Promise<void> => {
  if (Capacitor.isNativePlatform()) return Promise.resolve();
  if (prepared === null) {
    muteUnimplementedPlugins();
    prepared = initSqliteWeb();
  }
  return prepared;
};
