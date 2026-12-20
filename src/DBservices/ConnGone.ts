// One test for "the plugin lost this connection", shared by SecretStore and mc5/plugin.ts. The wordings, read in
// node_modules/@capacitor-community/sqlite:
// - Android (CapacitorSQLite.java): "No available connection for database X", "database X not opened"; the Database
//   class says "Database not opened" and "SQLite.db not opened"
// - iOS (CapacitorSQLite.swift, 24 places): "Connection to X not available", "Database X not opened" and
//   "Database X not opened or in read-only"
// - web side of the plugin (src/definitions.ts, retrieveConnection): "Connection X does not exist", "Connection X is
//   undefined"
// Not matched on purpose: "Connection X already exists" (createConnection, a different case), "database is locked".
const GONE = /No available connection|Connection to .+ not available|not opened|Connection .+ (does not exist|is undefined)/i;

export const isConnGone = (e: unknown): boolean => GONE.test(e instanceof Error ? e.message : String(e));
