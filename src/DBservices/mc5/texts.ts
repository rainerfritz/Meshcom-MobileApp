// Texts sent in MeshCom 5 mode (state of each one: waiting, sent, not sent, not confirmed). What is older than the
// main chat keeps is deleted. A row that cannot be read is left out of the list.
import type { Priority, TextEntry, TextState } from "../../mc5/types";
import type { Mc5Core } from "./core";
import { intOf, strOf } from "./driver";
import type { SqlRow, SqlValue } from "./driver";

export const TEXT_MAX_CHARS = 2400; // the longest text a node can ask for (docs/mc5: STATE)
export const DST_MAX_CHARS = 64;
export const REASON_MAX_CHARS = 200;
export const TEXTS_LIST_MAX = 1000;
const STATES: readonly string[] = ["waiting", "sent", "not_sent", "not_confirmed"];
const COLUMNS = "id, ref, state, reason, dst, text, priority, sign, at, msg_id";

export type NewText = Omit<TextEntry, "id">;

function check(e: Partial<NewText>): void {
  const bad = (what: string): never => {
    throw new Error(`text entry: ${what}`);
  };
  if (e.state !== undefined && !STATES.includes(e.state)) bad("state");
  if (e.dst !== undefined && (typeof e.dst !== "string" || e.dst.length > DST_MAX_CHARS)) bad("dst");
  if (e.text !== undefined && (typeof e.text !== "string" || e.text.length > TEXT_MAX_CHARS)) bad("text");
  if (e.reason !== undefined && e.reason !== null && (typeof e.reason !== "string" || e.reason.length > REASON_MAX_CHARS)) bad("reason");
  if (e.priority !== undefined && ![0, 1, 2].includes(e.priority)) bad("priority");
  for (const n of [e.ref, e.at]) if (n !== undefined && !Number.isSafeInteger(n)) bad("number");
  if (e.msgId !== undefined && e.msgId !== null && !Number.isSafeInteger(e.msgId)) bad("msgId");
}

function toEntry(r: SqlRow): TextEntry | null {
  const id = intOf(r.id);
  const ref = intOf(r.ref);
  const state = strOf(r.state);
  const dst = strOf(r.dst);
  const text = strOf(r.text);
  const priority = intOf(r.priority);
  const sign = intOf(r.sign);
  const at = intOf(r.at);
  if (id === null || ref === null || state === null || !STATES.includes(state) || dst === null || text === null
    || priority === null || ![0, 1, 2].includes(priority) || sign === null || at === null) return null;
  if (r.reason !== null && typeof r.reason !== "string") return null;
  if (r.msg_id !== null && intOf(r.msg_id) === null) return null;
  return {
    id, ref, state: state as TextState, reason: r.reason, dst, text, priority: priority as Priority, sign: sign === 1, at,
    msgId: r.msg_id === null ? null : intOf(r.msg_id),
  };
}

export class Mc5Texts {
  constructor(private readonly core: Mc5Core) {}

  add(e: NewText): Promise<number> {
    try {
      check(e);
    } catch (err) {
      return Promise.reject(err);
    }
    return this.core.serial((d) => d.transaction(async (tx) => {
      await tx.run("DELETE FROM texts WHERE at <= ?", [this.core.now() - this.core.limits.keepTextsMs]);
      await tx.run("INSERT INTO texts (ref, state, reason, dst, text, priority, sign, at, msg_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
        [e.ref, e.state, e.reason, e.dst, e.text, e.priority, e.sign ? 1 : 0, e.at, e.msgId]);
      const id = intOf((await tx.query("SELECT last_insert_rowid() AS id"))[0]?.id);
      if (id === null) throw new Error("text not stored");
      return id;
    }));
  }

  /** Stores the entry under its own id (TextSender gives the ids), new or not. */
  save(e: TextEntry): Promise<void> {
    try {
      check(e);
      if (!Number.isSafeInteger(e.id) || e.id < 1) throw new Error("text entry: id");
    } catch (err) {
      return Promise.reject(err);
    }
    return this.core.serial((d) => d.run(
      "INSERT OR REPLACE INTO texts (id, ref, state, reason, dst, text, priority, sign, at, msg_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
      [e.id, e.ref, e.state, e.reason, e.dst, e.text, e.priority, e.sign ? 1 : 0, e.at, e.msgId]));
  }

  /** Changes the given fields. false: no such entry. */
  update(id: number, patch: Partial<NewText>): Promise<boolean> {
    try {
      check(patch);
    } catch (err) {
      return Promise.reject(err);
    }
    const sets: string[] = [];
    const args: SqlValue[] = [];
    const put = (col: string, v: SqlValue | undefined): void => {
      if (v === undefined) return;
      sets.push(`${col} = ?`);
      args.push(v);
    };
    put("ref", patch.ref); put("state", patch.state); put("reason", patch.reason); put("dst", patch.dst);
    put("text", patch.text); put("priority", patch.priority); put("at", patch.at); put("msg_id", patch.msgId);
    put("sign", patch.sign === undefined ? undefined : patch.sign ? 1 : 0);
    return this.core.serial(async (d) => {
      if (sets.length > 0) await d.run(`UPDATE texts SET ${sets.join(", ")} WHERE id = ?`, [...args, id]);
      return (await d.query("SELECT 1 AS n FROM texts WHERE id = ?", [id])).length === 1;
    });
  }

  /** Oldest first. dst: one chat only. */
  list(dst?: string): Promise<TextEntry[]> {
    const cut = this.core.now() - this.core.limits.keepTextsMs;
    return this.core.serial(async (d) => {
      const rows = dst === undefined
        ? await d.query(`SELECT ${COLUMNS} FROM texts WHERE at > ? ORDER BY at DESC, id DESC LIMIT ${TEXTS_LIST_MAX}`, [cut])
        : await d.query(`SELECT ${COLUMNS} FROM texts WHERE at > ? AND dst = ? ORDER BY at DESC, id DESC LIMIT ${TEXTS_LIST_MAX}`, [cut, dst]);
      const out: TextEntry[] = [];
      for (const r of rows) {
        const e = toEntry(r);
        if (e) out.push(e);
      }
      return out.reverse();
    });
  }

  remove(id: number): Promise<boolean> {
    return this.core.serial(async (d) => {
      const had = (await d.query("SELECT 1 AS n FROM texts WHERE id = ?", [id])).length === 1;
      if (had) await d.run("DELETE FROM texts WHERE id = ?", [id]);
      return had;
    });
  }

  prune(): Promise<number> {
    return this.core.serial(async (d) => {
      const cut = this.core.now() - this.core.limits.keepTextsMs;
      const n = intOf((await d.query("SELECT COUNT(*) AS n FROM texts WHERE at <= ?", [cut]))[0]?.n) ?? 0;
      if (n > 0) await d.run("DELETE FROM texts WHERE at <= ?", [cut]);
      return n;
    });
  }
}
