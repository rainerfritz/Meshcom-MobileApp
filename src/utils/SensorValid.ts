// Validity of the readings in the "W" message. New firmware sends two bit masks (see WxData): VOK = quantities
// with a valid current reading (a real 0 included), VBAD = quantities a switched-on sensor should deliver but
// does not. Neither bit = no sensor for it. Without the keys (older firmware) the page keeps its old rules.

export type QuantityState = "value" | "failed" | "none" | "unknown";

// bit of every quantity in VOK / VBAD
export const Q_TEMP = 0;
export const Q_TOUT = 1;
export const Q_HUM = 2;
export const Q_PRES = 3;
export const Q_QNH = 4;
export const Q_ALT = 5;
export const Q_GAS = 6;
export const Q_CO2 = 7;
export const Q_INA226 = 8;   // VBUS, VSHUNT, VAMP, VPOW
export const Q_UVI = 9;
export const Q_WIND = 10;    // WSPD, WGST

// a mask as the node sends it: a whole number, anything else (missing, null, text) counts as not sent
const mask = (v: unknown): number | undefined =>
  typeof v === "number" && Number.isInteger(v) && v >= 0 ? v : undefined;

export const quantityState = (wx: { VOK?: unknown, VBAD?: unknown }, bit: number): QuantityState => {
  const ok = mask(wx.VOK);
  const bad = mask(wx.VBAD);
  if (ok === undefined || bad === undefined) return "unknown";
  // a bit in both masks is a firmware bug; showing no number is the safe side
  if ((bad >>> bit) & 1) return "failed";
  if ((ok >>> bit) & 1) return "value";
  return "none";
};

// true if the quantity is bad according to the mask (chips), false for "not proven"
export const quantityFailed = (wx: { VOK?: unknown, VBAD?: unknown }, bit: number): boolean =>
  quantityState(wx, bit) === "failed";
