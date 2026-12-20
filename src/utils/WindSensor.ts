// Anemometer pin of the node (--windpin). The firmware takes 0..48 (0 = none) and additionally refuses
// pins its board uses for something else.

export const WIND_PIN_MAX = 48;

// pin as typed, null for anything that is not a whole number in range
export const parseWindPin = (text: string): number | null => {
  const t = text.trim();
  if (!/^\d{1,2}$/.test(t)) return null;
  const pin = +t;
  return pin <= WIND_PIN_MAX ? pin : null;
};

// Anemometer calibration in km/h per Hz of reed pulses (--windcal). The firmware takes 0.1 .. 100 inclusive
// and refuses anything else without an S1 answer.
export const WIND_CAL_MIN = 0.1;
export const WIND_CAL_MAX = 100;

// calibration as typed (comma or dot), null for anything that is not a number in range
export const parseWindCal = (text: string): number | null => {
  const t = text.trim().replace(",", ".");
  if (!/^\d{1,3}(\.\d{1,2})?$/.test(t)) return null;
  const cal = +t;
  return cal >= WIND_CAL_MIN && cal <= WIND_CAL_MAX ? cal : null;
};

// the node sends the float as stored (2.4000001): at most 2 decimals, no trailing zeros
export const fmtWindCal = (cal: number | undefined): string =>
  typeof cal === "number" && Number.isFinite(cal) ? String(+cal.toFixed(2)) : "";
