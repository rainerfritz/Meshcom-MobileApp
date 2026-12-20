// Could a node have cut a long text like this? A signature covers the joined text only, not where it was cut, so anybody could
// send the words of a signed message again in other pieces ("(2/2) evacuate" of "Do not evacuate") and get a mark on them. Only
// a cut that the rule of the firmware gives for some allowed length of a part is taken for genuine.
// Rule: MeshCom firmware src/long_text.h (ltPlan, ltCut): after the last space that fits, else at the last character that fits.
// Port in McApp: src/mcapp/mc5/split_rule.py, both tested with the same table.
import type { Priority } from "./types";

// Bytes a node allows for one part, marker and part number included (ltPartBudget: 160 less the recipient, or the frame less
// callsign, path and the reserve for relays; 105 at worst).
export const PART_MIN = 100;
export const PART_MAX = 160;

export interface Piece { msgId: number; priority: Priority; text: string }

const enc = new TextEncoder();
const size = (s: string): number => enc.encode(s).length;
const firstChar = (s: string): string => String.fromCodePoint(s.codePointAt(0) as number);

/** Bytes that had to fit too if the cut had been later: the next word with its space, or the next character inside a word. */
function nextBytes(piece: string, rest: string): number {
  if (!piece.endsWith(" ")) return piece.indexOf(" ", 1) < 0 ? size(firstChar(rest)) : 0; // a space to cut at was not used
  const space = rest.indexOf(" ", 1);
  return size(space < 0 ? rest : rest.slice(0, space + 1));
}

/** True when all parts come from one long text as the node cuts it. `pieces` are in order, without marker and part number. */
export function isNodeCut(pieces: readonly Piece[]): boolean {
  const first = pieces[0] as Piece;
  const n = pieces.length;
  const marker = [0, 8, 9][first.priority] as number; // "[EMCOM] ", "[EMCOM!] "; on every part
  let rest = pieces.map((p) => p.text).join("");
  let low = PART_MIN; // the length allowed for a part lies between low and high
  let high = Math.min(PART_MAX, marker + size(rest) - 1); // a shorter text is not cut at all
  for (let k = 1; k <= n; k++) {
    const p = pieces[k - 1] as Piece;
    if (p.priority !== first.priority || p.msgId >>> 12 !== first.msgId >>> 12 || p.text === "") return false;
    const length = marker + 4 + String(k).length + String(n).length + size(p.text);
    low = Math.max(low, length);
    rest = rest.slice(p.text.length);
    if (k < n) high = Math.min(high, length + nextBytes(p.text, rest) - 1);
  }
  return low <= high;
}
