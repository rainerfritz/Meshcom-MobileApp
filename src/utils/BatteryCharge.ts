// Battery charge state of the node (IS2 register), only sent by boards with a PMU that reports it.

import { InfoDataS2 } from "./AppInterfaces";

export interface ChargeInfo {
  noBattery: boolean,   // no cell connected, the node runs from USB: the percent value is meaningless
  text: string,         // line under the battery value, "" = nothing to show
  good: boolean         // charging or full
}

// null = the node did not send the charge state (or an unknown one): the Info page shows the battery as before
export const chargeInfo = (is2: InfoDataS2): ChargeInfo | null => {
  if (is2.TYP !== "IS2") return null;

  // signed mA as the node measured it. Left out when the board can not measure it, never shown as 0 mA then
  const ma = typeof is2.CHGMA === "number" && isFinite(is2.CHGMA)
    ? " " + (is2.CHGMA > 0 ? "+" : "") + Math.round(is2.CHGMA) + " mA"
    : "";

  switch (is2.CHG) {
    case "no battery": return { noBattery: true, text: "", good: false };
    case "charging": return { noBattery: false, text: "Charging" + ma, good: true };
    case "full": return { noBattery: false, text: "Full" + ma, good: true };
    case "discharging": return { noBattery: false, text: "Discharging" + ma, good: false };
    default: return null;
  }
};
