// Model of what the node firmware does with a command string, written from src/command_functions.cpp and
// src/command_setters.h of MeshCom-Firmware (read only, state of 2026-12-19). It is a model: every rule names its source.
// Used to judge the commands the app sends. Not a test of the firmware.

export interface FwNode { shunt: number, imax: number, board: "esp32" | "rak4630" | "nrf52" }
export interface FwResult { known: boolean, ok: boolean, why: string, stored?: number }

// command_setters.h cmdArgDouble: strtod on the argument after leading blanks, prefix parse. null = not a number at all
export const strtod = (s: string): number | null => {
  const m = /^[ \t]*([+-]?(?:0[xX][0-9a-fA-F]+|\d+\.?\d*(?:[eE][+-]?\d+)?|\.\d+(?:[eE][+-]?\d+)?|inf(?:inity)?|nan))/i.exec(s);
  if (!m) return null;
  const t = m[1].toLowerCase();
  if (/inf/.test(t)) return t.startsWith("-") ? -Infinity : Infinity;
  if (/nan/.test(t)) return NaN;
  return Number(m[1]);
};
// cmdArgLong base 10: strtol prefix
export const strtol = (s: string): number | null => {
  const m = /^[ \t]*([+-]?\d+)/.exec(s);
  return m ? parseInt(m[1], 10) : null;
};

// commandAction(): the splitter. Cuts at every "--" from position 2 on and runs each piece
export const fwSplit = (msg: string): string[] => {
  const out: string[] = [];
  let inext = 0;
  for (let i = 2; i < msg.length; i++) {
    if (msg.startsWith("--", i)) { out.push(msg.slice(inext, i)); inext = i; }
  }
  out.push(msg.slice(inext));
  return out;
};

const range = (v: number | null, lo: number, hi: number): "nan" | "range" | "ok" =>
  v === null ? "nan" : !(v >= lo && v <= hi) ? "range" : "ok";   // NaN fails both comparisons: refused as range

const f32 = Math.fround;
// ina226_cal.h
const shuntOk = (s: number) => s >= f32(0.001) && s <= f32(0.5);
const imaxLimit = (s: number) => {
  if (!shuntOk(s)) return 0;
  return Math.min(Math.floor((f32(0.0819) / s) * 100 - 1e-4) / 100, 20);
};
const pairOk = (i: number, s: number) => shuntOk(s) && i >= f32(0.01) && i <= 20 && f32(f32(i) * s) <= f32(0.0819);

// sensor on/off switches that exist: command_functions.cpp lines 835-933 (table), 3088-3230 (bme/bmp/680/811/390 on), 3228 (bmx off),
// 3668 (uv on|off), 3693-3719 (onewire on|off), 5320/5332 (ina226 tx on|off)
const SWITCHES = new Set([
  "--bme on", "--bmp on", "--680 on", "--811 on", "--390 on", "--bmx off", "--bme off", "--bmp off", "--680 off", "--811 off", "--390 off",
  "--aht20 on", "--aht20 off", "--sht21 on", "--sht21 off", "--lps33 on", "--lps33 off", "--onewire on", "--onewire off",
  "--uv on", "--uv off", "--wind on", "--wind off", "--ina226 on", "--ina226 off", "--ina226 tx on", "--ina226 tx off",
]);

export interface FwState { bme: boolean, bmp: boolean, b680: boolean }

// one command piece (already split). `st` carries the sensor flags for the BME/BMP/BME680 exclusion
export const fwRun = (piece: string, node: FwNode, st: FwState = { bme: false, bmp: false, b680: false }): FwResult => {
  const c = piece.replace(/^\s+/, "");    // trailing blanks stay: "--tempoff in  " has an empty argument
  if (SWITCHES.has(c.trim().replace(/\s+/g, " "))) {
    // 3096/3127: --bmp on, --bme on refused while the BME680 is on. 3158: --680 on refused while BME280/BMP280 is on
    if ((c.trim() === "--bme on" || c.trim() === "--bmp on") && st.b680) return { known: true, ok: false, why: "BME680 and BMx280 can't be used together" };
    if (c.trim() === "--680 on" && (st.bme || st.bmp)) return { known: true, ok: false, why: "BME680 and BMP or BME can't be used together" };
    return { known: true, ok: true, why: "" };
  }
  let m: RegExpExecArray | null;
  if ((m = /^--shunt (.*)$/.exec(c))) {                       // 2792: 0.001 .. 0.5, lowers imax to fit
    const v = strtod(m[1]);
    if (v === null) return { known: true, ok: false, why: "shunt: not a number" };
    if (!shuntOk(f32(v))) return { known: true, ok: false, why: "shunt out of range 0.001..0.5" };
    node.shunt = f32(v);
    if (!pairOk(node.imax, node.shunt)) node.imax = Math.max(0, imaxLimit(node.shunt));
    return { known: true, ok: true, why: "", stored: v };
  }
  if ((m = /^--imax (.*)$/.exec(c))) {                        // 2829: pairOk(imax, node shunt)
    const v = strtod(m[1]);
    if (v === null) return { known: true, ok: false, why: "imax: not a number" };
    if (!pairOk(f32(v), node.shunt)) return { known: true, ok: false, why: "imax outside 0.01.." + imaxLimit(node.shunt) + " for shunt " + node.shunt };
    node.imax = f32(v);
    return { known: true, ok: true, why: "", stored: v };
  }
  if ((m = /^--isamp (.*)$/.exec(c))) {                       // 2860: base-0 integer, 0..7
    const v = strtol(m[1]);
    if (v === null) return { known: true, ok: false, why: "isamp: not a number" };
    return v >= 0 && v <= 7 ? { known: true, ok: true, why: "", stored: v } : { known: true, ok: false, why: "isamp 0..7" };
  }
  if ((m = /^--windpin (.*)$/.exec(c))) {                     // 3377: cmdStoreInt 0..48, plus pinSetterRefuses (board table, not modelled)
    const v = strtol(m[1]);
    const r = range(v, 0, 48);
    return r === "ok" ? { known: true, ok: true, why: "", stored: v as number } : { known: true, ok: false, why: "windpin " + r };
  }
  if ((m = /^--windcal (.*)$/.exec(c))) {                     // 3422: 0.1 .. 100
    const v = strtod(m[1]);
    const r = range(v, 0.1, 100);
    return r === "ok" ? { known: true, ok: true, why: "", stored: v as number } : { known: true, ok: false, why: "windcal " + r };
  }
  if ((m = /^--tempoff (in|out) (.*)$/.exec(c))) {            // 4961 / 4983: -50 .. 50
    const v = strtod(m[2]);
    const r = range(v, -50, 50);
    return r === "ok" ? { known: true, ok: true, why: "", stored: v as number } : { known: true, ok: false, why: "tempoff " + m[1] + " " + r };
  }
  if ((m = /^--onewire gpio (.*)$/.exec(c))) {                // 3738: 0..99; RAK4630 refuses <= 2 (3764)
    const v = strtol(m[1]);
    const r = range(v, 0, 99);
    if (r !== "ok") return { known: true, ok: false, why: "onewire gpio " + r };
    if (node.board === "rak4630" && (v as number) <= 2) return { known: true, ok: false, why: "GPIO 0-2 not supported on RAK4630 (reserved)" };
    return { known: true, ok: true, why: "", stored: v as number };
  }
  if ((m = /^--button gpio (.*)$/.exec(c))) {                 // 2574: not a number -> -1 -> refused; 0..99
    const v = strtol(m[1]);
    return v !== null && v >= 0 && v <= 99 ? { known: true, ok: true, why: "", stored: v } : { known: true, ok: false, why: "button gpio only 0..99" };
  }
  return { known: false, ok: false, why: "no such command in the model" };
};

// Sensor commands the firmware has (help text 2161-2205 and the handlers above), one stem each. The coverage test checks
// which of them the app can send at all
export const FW_SENSOR_COMMANDS: string[] = [
  "--bme on", "--bmp on", "--390 on", "--680 on", "--811 on", "--bmx off", "--aht20 on", "--aht20 off", "--sht21 on", "--sht21 off",
  "--lps33 on", "--lps33 off", "--onewire on", "--onewire off", "--onewire gpio", "--uv on", "--uv off", "--wind on", "--wind off",
  "--windpin", "--windcal", "--ina226 on", "--ina226 off", "--ina226 tx on", "--ina226 tx off", "--shunt", "--imax", "--isamp",
  "--tempoff in", "--tempoff out", "--button gpio", "--dht", "--uvtag on", "--uvtag off",
];
