// Numbers used for outgoing transfers, kept across an app restart (XidStore). Rows older than the keep time are removed.
import type { XidStore } from "../../mc5/types";
import type { Mc5Core } from "./core";
import { intOf } from "./driver";

export class Mc5Xids implements XidStore {
  constructor(private readonly core: Mc5Core) {}

  recent(sinceMs: number): Promise<number[]> {
    return this.core.serial(async (d) => {
      const out: number[] = [];
      for (const r of await d.query("SELECT xid FROM xids WHERE at >= ? ORDER BY at, xid LIMIT 1000", [sinceMs])) {
        const x = intOf(r.xid);
        if (x !== null) out.push(x);
      }
      return out;
    });
  }

  add(xid: number, atMs: number): Promise<void> {
    if (!Number.isSafeInteger(xid) || xid < 0 || xid > 0xffffffff || !Number.isSafeInteger(atMs)) {
      return Promise.reject(new Error("bad transfer number"));
    }
    return this.core.serial((d) => d.transaction(async (tx) => {
      await tx.run("DELETE FROM xids WHERE at < ?", [Math.max(atMs, this.core.now()) - this.core.limits.keepXidsMs]);
      await tx.run("INSERT OR REPLACE INTO xids (xid, at) VALUES (?, ?)", [xid, atMs]);
    }));
  }
}
