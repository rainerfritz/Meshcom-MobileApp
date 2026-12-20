import type { SQLiteDBConnection } from "@capacitor-community/sqlite";
import { makeMsg } from "../components/chat/testMsg";
import DatabaseService from "./DataBaseService";
import { openTestDb } from "./mc5/sqliteTestDriver";

// the real statements against a real SQLite
const open = () => {
  const raw = openTestDb();
  raw.exec("CREATE TABLE TextMessages (id INTEGER PRIMARY KEY, timestamp INTEGER, msgNr INTEGER, msgTime TEXT, fromCall TEXT, toCall TEXT, msgTXT TEXT, via TEXT, ack INTEGER, isDM INTEGER, isGrpMsg INTEGER, grpNum INTEGER, notify INTEGER)");
  DatabaseService.db = {
    query: async (sql: string, v: never[] = []) => ({ values: raw.prepare(sql).all(...v) }),
    run: async (sql: string, v: never[] = []) => { raw.prepare(sql).run(...v); return {}; },
    execute: async (sql: string) => { raw.exec(sql); return {}; },
  } as unknown as SQLiteDBConnection;
  return () => raw.prepare("SELECT msgTXT FROM TextMessages").all().map((r) => r.msgTXT);
};
const dm = { fromCall: "DK5EN-1", toCall: "DL1ABC-2", isDM: 1, isGrpMsg: 0, msgNr: 704655360, timestamp: 1_000 };

describe("writeTxtMsg", () => {
  afterEach(() => { DatabaseService.db = null; });

  it("an own DM that comes again with its {NNN ending, before the callsign is known, is no second message", async () => {
    const texts = open();
    expect(await DatabaseService.writeTxtMsg(makeMsg({ ...dm, msgTXT: "help at the hut" }), false)).toBe(true);
    expect(await DatabaseService.writeTxtMsg(makeMsg({ ...dm, msgTXT: "help at the hut{003", timestamp: 2_000 }), true)).toBe(false);
    expect(texts()).toEqual(["help at the hut"]);
  });

  it("another text, another number and a group text stay messages of their own", async () => {
    const texts = open();
    await DatabaseService.writeTxtMsg(makeMsg({ ...dm, msgTXT: "a" }), false);
    await DatabaseService.writeTxtMsg(makeMsg({ ...dm, msgTXT: "b{003" }), false);
    await DatabaseService.writeTxtMsg(makeMsg({ ...dm, msgTXT: "a{004", msgNr: 704655361 }), false);
    await DatabaseService.writeTxtMsg(makeMsg({ ...dm, msgTXT: "a{003", isGrpMsg: 1, grpNum: 262, toCall: "262" }), false);
    expect(texts()).toHaveLength(4);
  });
});
