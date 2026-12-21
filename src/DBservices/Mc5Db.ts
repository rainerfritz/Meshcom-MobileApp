// Storage of MeshCom 5 in a database of its own, meshcom_mc5: unencrypted and next to the main one, so objects can be
// read while no node is connected and the main database is never touched. Everything runs through a thin driver
// (mc5/driver.ts); the app wires it to the SQLite plugin (mc5/default.ts), the tests to a real SQLite.
// Parts: blocks (mc5/blocks.ts, BlockStore), xids (XidStore), objects, texts, marks, keys. Calls run one after the other.
// The private key never enters this database.
import { Mc5Blocks } from "./mc5/blocks";
import { DEFAULT_LIMITS, Mc5Core } from "./mc5/core";
import type { Mc5Limits } from "./mc5/core";
import { appDriver } from "./mc5/default";
import type { Mc5Driver } from "./mc5/driver";
import { Mc5Keys } from "./mc5/keys";
import { Mc5Marks } from "./mc5/marks";
import { Mc5Objects } from "./mc5/objects";
import type { MigrationStep } from "./mc5/schema";
import { Mc5Texts } from "./mc5/texts";
import { Mc5Xids } from "./mc5/xids";

export type { Mc5Driver, Mc5Tx, SqlRow, SqlValue } from "./mc5/driver";
export type { Mc5Limits } from "./mc5/core";
export type { HeardKey } from "./mc5/keys";
export type { ObjectInfo, SentInput, SentState } from "./mc5/objects";
export type { NewText } from "./mc5/texts";

export interface Mc5DbOptions { limits?: Partial<Mc5Limits>; steps?: readonly MigrationStep[] }

export class Mc5Db {
  readonly blocks: Mc5Blocks;
  readonly xids: Mc5Xids;
  readonly objects: Mc5Objects;
  readonly texts: Mc5Texts;
  readonly marks: Mc5Marks;
  readonly keys: Mc5Keys;
  private readonly core: Mc5Core;

  constructor(driver: Mc5Driver, now: () => number = Date.now, options: Mc5DbOptions = {}) {
    this.core = new Mc5Core(driver, now, { ...DEFAULT_LIMITS, ...options.limits }, options.steps);
    this.blocks = new Mc5Blocks(this.core);
    this.xids = new Mc5Xids(this.core);
    this.objects = new Mc5Objects(this.core);
    this.texts = new Mc5Texts(this.core);
    this.marks = new Mc5Marks(this.core);
    this.keys = new Mc5Keys(this.core);
  }

  /** The own callsign, put on objects that come in (the session knows it from STATE). */
  setOwnCall(call: string): void {
    this.core.setOwnCall(call);
  }

  /** Retention of everything: objects 30 days and 50 MB, parts 24 hours, texts 3 days, marks 30 days. Run at app start. */
  async housekeeping(): Promise<void> {
    await this.objects.housekeeping();
    await this.texts.prune();
    await this.marks.prune();
  }
}

// The instance of the app, wired to the plugin. The connection is made on the first call, not here.
const mc5Db = new Mc5Db(appDriver());
export default mc5Db;
