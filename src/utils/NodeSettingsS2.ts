// SN2 (fw 4.41a): the third node settings register. Its keys also live in SN (GWS, BLED, CHGLED) and SN1
// (NCON, KISS, BLEDS, LEDNF, BEEP), where the firmware may drop them when those registers get too long, and
// the firmware plans to remove them there later. SN2 comes right after SN1, so its keys are merged into the
// SN and SN1 stores: a key SN2 does not carry keeps the value SN / SN1 gave it. POSPRE exists only in SN2
// and goes into the SN1 store too.

import { NodeSettings, NodeSettingsS1, NodeSettingsS2 } from "./AppInterfaces";

export interface Sn2Parts {
  sn: Partial<NodeSettings>,
  s1: Partial<NodeSettingsS1>
}

const pick = <T extends object>(src: NodeSettingsS2, keys: (keyof NodeSettingsS2)[]): Partial<T> => {
  const out: Record<string, unknown> = {};
  for (const k of keys) {
    if (src[k] !== undefined) out[k] = src[k];
  }
  return out as Partial<T>;
};

export const splitSn2 = (sn2: NodeSettingsS2): Sn2Parts => ({
  sn: pick<NodeSettings>(sn2, ["GWS", "BLED", "CHGLED"]),
  s1: pick<NodeSettingsS1>(sn2, ["NCON", "KISS", "BLEDS", "LEDNF", "BEEP", "POSPRE"])
});
