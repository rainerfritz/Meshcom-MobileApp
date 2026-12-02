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
