// Position precision of the node (--posprec, fw 4.41a). The node rounds its own position to a step in arc
// minutes before it leaves the node (LoRa beacon, track, APRS-IS weather). SN2 carries the enum value as POSPRE,
// --posprec takes the name. The firmware answers --posprec with no register, so the app asks with --nodeset.

export interface PosPrecOption {
  value: number;  // POSPRE enum value
  name: string;   // --posprec argument
  label: string;
}

export const POSPRE_OPTIONS: PosPrecOption[] = [
  { value: 0, name: "exact", label: "Exact" },
  { value: 1, name: "0.01", label: "0.01' (about 18 m)" },
  { value: 2, name: "0.1", label: "0.1' (about 185 m)" },
  { value: 3, name: "1", label: "1' (about 1.85 km)" },
  { value: 4, name: "10", label: "10' (about 18.5 km)" },
];

// the option for a POSPRE value from the node; an unknown value is treated as exact, like the firmware does
export const posPrecOption = (pospre: number | undefined): PosPrecOption =>
  POSPRE_OPTIONS.find((o) => o.value === pospre) ?? POSPRE_OPTIONS[0];

// command for a selected enum value, null for a value that is not an option
export const posPrecCmd = (value: number): string | null => {
  const opt = POSPRE_OPTIONS.find((o) => o.value === value);
  return opt ? "--posprec " + opt.name : null;
};
