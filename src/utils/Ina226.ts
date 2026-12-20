// INA226 current sensor settings of the node (--shunt, --imax, --isamp), ranges as the firmware checks them
// (ina226_cal.h): the shunt is 0.001 .. 0.5 Ohm, imax is 0.01 .. 20 A and imax * shunt must stay within
// 81.9 mV, otherwise the sensor would not be calibrated and read 0 mA.

export const INA_SHUNT_MIN = 0.001;   // ohm, inclusive
export const INA_SHUNT_MAX = 0.5;     // ohm, inclusive
export const INA_IMAX_MIN = 0.01;     // A
export const INA_IMAX_MAX = 20;       // A
export const INA_MAX_SHUNT_V = 0.0819; // V, full scale shunt voltage the sensor library accepts
export const INA_SAMPLES = [0, 1, 2, 3, 4, 5, 6, 7];

// INA226 averaging register value -> number of averaged samples, for the dropdown text
const SAMPLE_COUNT = [1, 4, 16, 64, 128, 256, 512, 1024];
export const inaSampleLabel = (v: number): string =>
  v + (SAMPLE_COUNT[v] !== undefined ? " (" + SAMPLE_COUNT[v] + " samples)" : "");

// number as typed, a decimal comma is fine. NaN for anything else
export const toNum = (t: string): number => {
  const s = t.trim().replace(",", ".");
  return s === "" ? NaN : +s;
};

const shuntInRange = (shunt: number): boolean => shunt >= INA_SHUNT_MIN && shunt <= INA_SHUNT_MAX;

// largest imax in 10 mA steps (at most INA_IMAX_MAX) that fits the shunt, as the firmware shows it in its log;
// INA_IMAX_MAX for a shunt that is not valid (yet), so the hint stays readable while typing
export const inaImaxLimit = (shunt: number): number => {
  if (isNaN(shunt) || !shuntInRange(shunt)) return INA_IMAX_MAX;
  const lim = Math.floor((INA_MAX_SHUNT_V / shunt) * 100 - 1e-4) / 100;
  return Math.min(lim, INA_IMAX_MAX);
};

export interface InaCheck {
  ok: boolean,
  shunt: number,
  imax: number,
  error: string
}

export const checkIna226 = (shuntText: string, imaxText: string): InaCheck => {
  const shunt = toNum(shuntText);
  const imax = toNum(imaxText);
  if (isNaN(shunt) || !shuntInRange(shunt)) {
    return { ok: false, shunt, imax, error: "The shunt has to be between " + INA_SHUNT_MIN + " and " + INA_SHUNT_MAX + " Ohm." };
  }
  const limit = inaImaxLimit(shunt);
  if (isNaN(imax) || imax < INA_IMAX_MIN || imax > INA_IMAX_MAX) {
    return { ok: false, shunt, imax, error: "The max. current has to be between " + INA_IMAX_MIN + " and " + INA_IMAX_MAX + " A." };
  }
  // imax * shunt must stay within 81.9 mV. Exactly on the limit the node's float math could go either way,
  // so that edge counts as too high
  if (imax * shunt >= INA_MAX_SHUNT_V) {
    return { ok: false, shunt, imax, error: "With a shunt of " + shunt + " Ohm the max. current can be " + limit + " A at most." };
  }
  return { ok: true, shunt, imax, error: "" };
};

// value from the node as text for an input, without float noise (0.100000001 -> 0.1)
export const inaNumText = (v: number | undefined): string =>
  v === undefined || isNaN(v) ? "" : String(parseFloat(v.toPrecision(6)));

// INA226 readings for the Info page, in the units the node sends (VBUS V, VSHUNT mV, VAMP mA,
// VPOW mW) and with the decimals of the node's web UI
export interface InaValues {
  VBUS: number,
  VSHUNT: number,
  VAMP: number,
  VPOW: number
}

// A milli value stays milli (with `decimals`) below 1000 and switches to the base unit with two
// decimals from 1000 on: 4114 mA -> "4.11 A". The check uses the rounded value, so 999.96 mA
// (shown as 1000.0) already becomes "1.00 A".
const milliReading = (milli: number, decimals: number, unit: string): string => {
  const text = milli.toFixed(decimals);
  if (Math.abs(parseFloat(text)) >= 1000) {
    return (milli / 1000).toFixed(2) + " " + unit;
  }
  return text + " m" + unit;
};

export const inaReadings = (wx: InaValues): [string, string][] => [
  ["VBUS", wx.VBUS.toFixed(2) + " V"],
  ["VSHUNT", milliReading(wx.VSHUNT, 2, "V")],
  ["VAMP", milliReading(wx.VAMP, 1, "A")],
  ["VPOW", milliReading(wx.VPOW, 1, "W")],
];
