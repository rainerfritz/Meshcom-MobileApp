// Could a node have cut a long text like this? A signature covers the joined text only, not where it was cut, so anybody could
// send the words of a signed message again in other pieces ("(2/2) evacuate" of "Do not evacuate") and get a mark on them. Only
// a cut that the firmware makes for this sender and this destination is taken for genuine.
// Rule: MeshCom firmware src/long_text.h (ltPartBudget, ltPlan, ltCut): after the last space that fits, else at the last character
// that fits. Port in McApp: src/mcapp/mc5/split_rule.py, both tested with the same table, made with the code of the firmware.
import type { Priority } from "./types";

const TEXT_MAX = 160; // sendMessage(): text with "{DEST}"
const FRAME_MAX = 245; // aprsFrameFits(): UDP_TX_BUF_SIZE - 10
const HOP_RESERVE = 10; // bytes kept free for the path, per hop
const HOPS_MAX = 6; // the hop setting of the sender, 1 to 6, is the only thing not known here

export interface Piece { msgId: number; priority: Priority; text: string }
export type CutRule = (pieces: readonly Piece[], sender: string, dest: string) => boolean;

const enc = new TextEncoder();
const size = (s: string): number => enc.encode(s).length;
// escapes the firmware knows (ltEscapeLen): it never cuts inside of one
const ESCAPE = /^(?:%0A|%C2.{0,3}|%E[F2].{0,6}|%F0.{0,9})/;
const firstChar = (s: string): string => ESCAPE.exec(s)?.[0] ?? String.fromCodePoint(s.codePointAt(0) as number);

/** Bytes a node can allow for one part, marker and part number included. `dest`: the destination path of the frame. */
export function partBudgets(sender: string, dest: string): number[] {
  const name = dest.slice(dest.lastIndexOf(",") + 1);
  const all = name === "*" || name === "";
  const path = Math.max(size(dest), 1);
  const dm = !all && !/^[0-9]{1,6}$/.test(name) && name !== "WLNK-1" && name !== "APRS2SOTA";
  const out = new Set<number>();
  for (let hops = 1; hops <= HOPS_MAX; hops++) {
    const frame = FRAME_MAX - 6 - size(sender) - 1 - path - 1 - hops * HOP_RESERVE - (dm ? 4 : 0);
    for (const tag of all ? [0, 3] : [size(name) + 2]) out.add(Math.min(frame, TEXT_MAX - tag));
  }
  return Array.from(out);
}

/** Bytes that had to fit too if the cut had been later: the next word with its space, or the next character inside a word. */
function nextBytes(piece: string, rest: string): number {
  if (!piece.endsWith(" ")) return piece.indexOf(" ", 1) < 0 ? size(firstChar(rest)) : 0; // a space to cut at was not used
  const space = rest.indexOf(" ", 1);
  return size(space < 0 ? rest : rest.slice(0, space + 1));
}

/** True when all parts come from one long text as the node cuts it. `pieces` are in order, without marker and part number. */
export function isNodeCut(pieces: readonly Piece[], sender: string, dest: string): boolean {
  const first = pieces[0] as Piece;
  const n = pieces.length;
  const marker = [0, 8, 9][first.priority] as number; // "[EMCOM] ", "[EMCOM!] "; on every part
  let rest = pieces.map((p) => p.text).join("");
  let low = 0; // the length allowed for a part lies between low and high
  let high = marker + size(rest) - 1; // a shorter text is not cut at all
  for (let k = 1; k <= n; k++) {
    const p = pieces[k - 1] as Piece;
    if (p.priority !== first.priority || p.msgId >>> 12 !== first.msgId >>> 12 || p.text === "") return false;
    const length = marker + 4 + String(k).length + String(n).length + size(p.text);
    low = Math.max(low, length);
    rest = rest.slice(p.text.length);
    if (k < n) high = Math.min(high, length + nextBytes(p.text, rest) - 1);
  }
  return partBudgets(sender, dest).some((b) => low <= b && b <= high);
}
