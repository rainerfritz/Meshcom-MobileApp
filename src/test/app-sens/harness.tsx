// APP-SENS-01 replay harness: node frames -> real parseMsg -> real stores -> real Info page -> what the user sees.
// Only the native edge is mocked (by the test file): DatabaseService, useBLE, Capacitor plugins.
import { render, renderHook, cleanup } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { Store } from "pullstate";
import { useMSG } from "../../hooks/MessageHandler";
import Info from "../../pages/Info";
import PageErrorBoundary from "../../components/PageErrorBoundary";

export interface TruthEntry { v: number | null, u: string, ok: boolean }
export interface Scenario {
  id: string,
  board: string,
  sens: Record<string, string>,
  truth: Record<string, TruthEntry>,
  msgs: string[],
  seed?: boolean,
  // optional exact expectation per row label of the page: "absent", "failed" ("—" row) or the start of the shown text
  rows?: Record<string, string>
}

export type Verdict = "OK" | "CRASH" | "EMPTY" | "WRONG_VALUE" | "WRONG_UNIT" | "HIDDEN" | "STALE" | "UNSUPPORTED"
  | "LEFTOVER" | "CHIP_MISMATCH"
  // Settings page (settings.test.tsx), judged against the real page
  | "SWITCH_MISMATCH" | "SWITCH_MISSING" | "SECTION_MISMATCH" | "VALUE_MISMATCH" | "UNIT_MISMATCH"
  // commands the page sends, judged against the firmware model (fwModel.ts)
  | "WRONG_CMD" | "APP_SENDS_REFUSED" | "APP_SENDS_UNKNOWN" | "APP_REFUSES_ACCEPTED" | "ACCEPTS_INVALID" | "VALUE_CHANGED" | "APP_BLOCKS_ALLOWED" | "COLLATERAL";

export interface Finding {
  scenario: string,
  kind: "single" | "seq-fail" | "seq-node",
  quantity: string,
  verdict: Verdict,
  cause: string,
  detail: string
}

// ---------- stores ----------
const stores: Store<any>[] = []; // eslint-disable-line @typescript-eslint/no-explicit-any
const initial = new Map<Store<any>, any>(); // eslint-disable-line @typescript-eslint/no-explicit-any
const mods = import.meta.glob(["../../store/*.ts", "!../../store/*.test.ts"], { eager: true }) as Record<string, { default?: unknown }>;
for (const m of Object.values(mods)) {
  if (m.default instanceof Store) {
    stores.push(m.default);
    initial.set(m.default, structuredClone(m.default.getRawState()));
  }
}

export const resetStores = (): void => {
  for (const st of stores) {
    const init = initial.get(st);
    st.update((s: Record<string, unknown>) => {
      for (const k of Object.keys(s)) if (!(k in init)) delete s[k];
      for (const k of Object.keys(init)) s[k] = structuredClone(init[k]);
    });
  }
};

// ---------- frames ----------
export const frame = (json: string): DataView => {
  const body = new TextEncoder().encode(json);
  const buf = new Uint8Array(body.length + 1);
  buf[0] = 0x44;
  buf.set(body, 1);
  return new DataView(buf.buffer);
};

export const feed = async (msgs: string[]): Promise<void> => {
  const { result } = renderHook(() => useMSG());
  for (const m of msgs) await result.current.parseMsg(frame(m));
  cleanup();
};

// ---------- reading the page ----------
export interface Row { label: string, text: string }
export interface Chip { label: string, state: "on" | "off" | "missing" }
export interface PageRead { crashed: string | null, empty: boolean, rows: Row[], chips: Chip[] }

export const renderInfo = (): PageRead => {
  let crashed: string | null = null;
  let container: HTMLElement;
  try {
    ({ container } = render(
      <MemoryRouter initialEntries={["/info"]}>
        <PageErrorBoundary name="Info"><Info /></PageErrorBoundary>
      </MemoryRouter>));
  } catch (e) {
    return { crashed: "throw: " + String(e), empty: true, rows: [], chips: [] };
  }
  if (container.textContent?.includes("This page could not be shown")) {
    crashed = "fallback: " + (container.querySelector("small")?.textContent ?? "");
  }
  const titles = Array.from(container.querySelectorAll(".mc-card-title")).map(e => e.textContent);
  const empty = crashed === null && !(titles.includes("GPS") && titles.includes("Sensors") && titles.includes("Firmware"));
  const rows: Row[] = Array.from(container.querySelectorAll(".mc-row")).map(r => ({
    label: r.querySelector(".mc-label")?.textContent ?? "",
    text: r.querySelector(".mc-value")?.textContent ?? ""
  }));
  const chips: Chip[] = Array.from(container.querySelectorAll(".mc-chip")).map(c => ({
    label: c.textContent ?? "",
    state: c.classList.contains("is-on") ? "on" : c.classList.contains("is-missing") ? "missing" : "off"
  }));
  cleanup();
  return { crashed, empty, rows, chips };
};

// ---------- judging ----------
// row label of the Info page -> quantity of the golden truth. Quantities without a label here have no row in the app
const LABEL_Q: Record<string, string> = {
  Temp: "temp", TOUT: "tout", Humidity: "hum", Press: "press", QNH: "qnh", GasRes: "gas", eCO2: "co2",
  "Alt Press": "alt_press", "UV Index": "uv", Wind: "wind", Gust: "gust", VBUS: "vbus", VSHUNT: "vshunt", VAMP: "current", VPOW: "power"
};
// a real reading of these is never 0, so a hidden 0 is no loss for the user
const NEVER_ZERO = new Set(["press", "qnh", "co2", "gas", "hum"]);
const APP_HAS_ROW = new Set(Object.values(LABEL_Q));

// unit -> family and factor to the base unit
const UNITS: Record<string, [string, number]> = {
  "mA": ["A", 1e-3], "A": ["A", 1], "mV": ["V", 1e-3], "V": ["V", 1], "mW": ["W", 1e-3], "W": ["W", 1],
  "kΩ": ["Ohm", 1e3], "kOhm": ["Ohm", 1e3], "Ohm": ["Ohm", 1],
  "°": ["C", 1], "°C": ["C", 1], "C": ["C", 1], "%": ["%", 1], "hPa": ["hPa", 1], "m": ["m", 1], "ppm": ["ppm", 1],
  "km/h": ["km/h", 1], "UVI": ["", 1], "": ["", 1]
};
const unitOf = (u: string): [string, number] => UNITS[u.trim()] ?? ["?" + u.trim(), 1];

interface Shown { num: number, unit: string, dec: number, raw: string }
// a row of the failed sensor: "—" (and a note below). Right for ok:false, wrong for ok:true
const isFailedRow = (text: string): boolean => /^\s*—/.test(text);
const parseShown = (text: string): Shown | null => {
  const m = /^\s*(-?\d+(?:\.(\d+))?|NaN|-?Infinity)\s*(.*)$/.exec(text);
  if (!m) return null;
  return { num: Number(m[1]), unit: m[3], dec: m[2]?.length ?? 0, raw: text };
};

export interface Judge { quantity: string, verdict: Verdict, cause: string, detail: string }

export const judgeRows = (truth: Record<string, TruthEntry>, rows: Row[]): Judge[] => {
  const out: Judge[] = [];
  const byQ = new Map<string, Row>();
  for (const r of rows) { const q = LABEL_Q[r.label]; if (q) byQ.set(q, r); }
  for (const [q, t] of Object.entries(truth)) {
    const row = byQ.get(q);
    const failedRow = row !== undefined && isFailedRow(row.text);
    const shown = row && !failedRow ? parseShown(row.text) : null;
    if (t.ok) {
      if (failedRow) { out.push({ quantity: q, verdict: "WRONG_VALUE", cause: "valid value shown as failed", detail: "truth " + t.v + " " + t.u + ", row '" + row?.text + "'" }); continue; }
      if (!APP_HAS_ROW.has(q)) { out.push({ quantity: q, verdict: "UNSUPPORTED", cause: "no row in app", detail: "valid " + t.v + " " + t.u + " never shown" }); continue; }
      if (!row && t.v === 0 && NEVER_ZERO.has(q)) { out.push({ quantity: q, verdict: "OK", cause: "", detail: "" }); continue; }
      if (!row || !shown) {
        out.push({ quantity: q, verdict: "HIDDEN", cause: t.v === 0 ? "real zero hidden" : "valid value hidden", detail: "truth " + t.v + " " + t.u + ", row " + (row ? "'" + row.text + "'" : "absent") });
        continue;
      }
      const [tf, tfac] = unitOf(t.u);
      const [sf, sfac] = unitOf(shown.unit);
      const tv = (t.v as number) * tfac;
      const sv = shown.num * sfac;
      const tol = 0.5 * Math.pow(10, -shown.dec) * sfac + Math.abs(tv) * 1e-6 + 1e-12;
      if (tf !== sf) out.push({ quantity: q, verdict: "WRONG_UNIT", cause: "unit family " + sf + " for " + tf, detail: "truth " + t.v + " " + t.u + ", shown '" + row.text + "'" });
      else if (Number.isNaN(shown.num) || Math.abs(sv - tv) > tol) {
        const sameNumber = Math.abs(shown.num - (t.v as number)) <= 0.5 * Math.pow(10, -shown.dec) + 1e-9;
        if (sameNumber && shown.unit.trim() !== t.u.trim() && !(t.u === "C" && (shown.unit.trim() === "°" || shown.unit.trim() === "°C"))) {
          out.push({ quantity: q, verdict: "WRONG_UNIT", cause: "number of " + t.u + " labelled " + shown.unit.trim(), detail: "truth " + t.v + " " + t.u + ", shown '" + row.text + "'" });
        } else {
          out.push({ quantity: q, verdict: "WRONG_VALUE", cause: Number.isNaN(shown.num) ? "NaN shown" : "other number shown", detail: "truth " + t.v + " " + t.u + ", shown '" + row.text + "'" });
        }
      } else out.push({ quantity: q, verdict: "OK", cause: "", detail: "" });
    } else if (shown) {
      out.push({ quantity: q, verdict: "STALE", cause: shown.num === 0 ? "default 0 shown for invalid" : "old value shown for invalid", detail: "no valid reading, shown '" + row?.text + "'" });
    } else out.push({ quantity: q, verdict: "OK", cause: "", detail: "" });
  }
  // a number on screen for a quantity that no sensor of the scenario delivers
  for (const [q, row] of byQ) {
    if (q in truth) continue;
    const shown = parseShown(row.text);
    if (shown && shown.num !== 0) out.push({ quantity: q, verdict: "LEFTOVER", cause: "number for quantity without sensor", detail: "shown '" + row.text + "'" });
  }
  return out;
};

// rows the scenario names explicitly (validity bits: no row, "—" row, 0 shown as 0)
export const judgeExpectedRows = (expect: Record<string, string> | undefined, rows: Row[]): Judge[] => {
  const out: Judge[] = [];
  for (const [label, want] of Object.entries(expect ?? {})) {
    const row = rows.find(r => r.label === label);
    const got = row === undefined ? "absent" : isFailedRow(row.text) ? "failed" : row.text;
    const good = want === "absent" || want === "failed" ? got === want : got.startsWith(want);
    out.push(good ? { quantity: "row:" + label, verdict: "OK", cause: "", detail: "" }
      : { quantity: "row:" + label, verdict: "WRONG_VALUE", cause: "row differs from the expectation", detail: "want '" + want + "', page shows '" + got + "'" });
  }
  return out;
};

// sens name of the golden file -> chip label of the Info page
const SENS_CHIP: Record<string, string> = {
  bme280: "BME280", bmp280: "BMP280", bmp390: "BMP390", bme680: "BME680", ccs811: "MCU811", mcu811: "MCU811", lps33: "LPS",
  ds18x20: "OneWire", ds18: "OneWire", dht: "OneWire", onewire: "OneWire", aht20: "AHT-20", sht21: "SHT21", ina226: "INA226", ltr390: "UV", uv: "UV", wind: "Wind"
};

export const judgeChips = (sens: Record<string, string>, chips: Chip[], s1HasUv: boolean): Judge[] => {
  const out: Judge[] = [];
  for (const [name, state] of Object.entries(sens)) {
    const label = SENS_CHIP[name];
    const q = "chip:" + name;
    if (!label) { out.push({ quantity: q, verdict: "UNSUPPORTED", cause: "no chip for sensor", detail: name + "=" + state }); continue; }
    const chip = chips.find(c => c.label === label);
    if (!chip) {
      // UV and wind chips exist only if the node sends the keys, an absent sensor needs none
      if (state === "absent" || state === "off" || !s1HasUv && (label === "UV" || label === "Wind")) {
        if (state !== "absent" && state !== "off") out.push({ quantity: q, verdict: "UNSUPPORTED", cause: "chip not shown (key missing in S1)", detail: name + "=" + state });
        else out.push({ quantity: q, verdict: "OK", cause: "", detail: "" });
      } else out.push({ quantity: q, verdict: "UNSUPPORTED", cause: "no chip", detail: name + "=" + state });
      continue;
    }
    let want: string[];
    switch (state) {
      case "absent": case "off": want = ["off"]; break;
      case "missing": want = ["missing"]; break;
      case "failed": want = ["on", "missing"]; break;   // enabled and found earlier; either is defensible
      default: want = ["on"];                             // valid, zero, nan
    }
    if (want.includes(chip.state)) out.push({ quantity: q, verdict: "OK", cause: "", detail: "" });
    else out.push({ quantity: q, verdict: "CHIP_MISMATCH", cause: "sens " + state + " -> chip " + chip.state, detail: label });
  }
  return out;
};

// the Settings page is judged in settings.test.tsx against the real page (no mirror of its conditions here)
const nodeSendsUv = (sc: Scenario): boolean => sc.msgs.some(m => {
  try { const j = JSON.parse(m); return j.TYP === "S1" && "UV" in j; } catch { return false; }
});

// ---------- one run ----------
export const runScenario = async (sc: Scenario, kind: Finding["kind"], pre: Scenario[], resetFirst = true): Promise<Finding[]> => {
  const mk = (j: Judge): Finding => ({ scenario: sc.id, kind, ...j });
  if (resetFirst) resetStores();
  try {
    for (const p of pre) await feed(p.msgs);
    await feed(sc.msgs);
  } catch (e) {
    return [mk({ quantity: "_page", verdict: "CRASH", cause: "parseMsg threw", detail: String(e) })];
  }
  const page = renderInfo();
  if (page.crashed) return [mk({ quantity: "_page", verdict: "CRASH", cause: "render " + page.crashed.split(":")[0], detail: page.crashed })];
  if (page.empty) return [mk({ quantity: "_page", verdict: "EMPTY", cause: "cards missing", detail: "Info page without GPS/Sensors/Firmware cards" })];
  const js: Judge[] = [...judgeRows(sc.truth, page.rows), ...judgeChips(sc.sens, page.chips, nodeSendsUv(sc)), ...judgeExpectedRows(sc.rows, page.rows)];
  return js.map(mk);
};

// ---------- the three run kinds over a file ----------
const countValid = (sc: Scenario) => Object.values(sc.sens).filter(s => s === "valid" || s === "zero").length;
const sensKey = (sc: Scenario) => sc.board + "|" + JSON.stringify(Object.entries(sc.sens).sort());

export const runAll = async (scs: Scenario[]): Promise<Finding[]> => {
  const all: Finding[] = [];
  const byKey = new Map(scs.map(s => [sensKey(s), s]));
  const richest = [...scs].sort((a, b) => countValid(b) - countValid(a) || a.id.localeCompare(b.id));
  for (const sc of scs) {
    // a macrotask turn per scenario: without it jsdom and React never release the rendered pages (heap full after ~1000)
    await new Promise(res => setTimeout(res, 0));
    all.push(...await runScenario(sc, "single", []));
    // valid first, then the read fails, same node, no store reset
    if (Object.values(sc.sens).includes("failed")) {
      const v: Record<string, string> = {};
      for (const [k, s] of Object.entries(sc.sens)) v[k] = s === "failed" ? "valid" : s;
      const valid = byKey.get(sc.board + "|" + JSON.stringify(Object.entries(v).sort()));
      if (valid) all.push(...await runScenario(sc, "seq-fail", [valid]));
    }
    // another node with other sensors was connected before
    const a = richest.find(r => r.id !== sc.id);
    if (a) all.push(...await runScenario(sc, "seq-node", [a]));
  }
  return all;
};

// ---------- summary ----------
export interface Group { key: string, verdict: Verdict, quantity: string, cause: string, count: number, example: string, kinds: string[] }

export const summarize = (findings: Finding[], scs: Scenario[]): Group[] => {
  const size = new Map(scs.map(s => [s.id, Object.keys(s.sens).length]));
  const groups = new Map<string, Group>();
  const exSize = new Map<string, number>();
  for (const f of findings) {
    if (f.verdict === "OK") continue;
    const q = f.quantity.startsWith("chip:") ? "chip" : f.quantity;
    const key = [f.verdict, q, f.cause].join("|");
    const g = groups.get(key) ?? { key, verdict: f.verdict, quantity: q, cause: f.cause, count: 0, example: "", kinds: [] };
    g.count++;
    if (!g.kinds.includes(f.kind)) g.kinds.push(f.kind);
    const sz = size.get(f.scenario) ?? 99;
    if (g.example === "" || sz < (exSize.get(key) ?? 99)) { g.example = f.scenario + " [" + f.kind + "] " + f.detail; exSize.set(key, sz); }
    groups.set(key, g);
  }
  return [...groups.values()].sort((a, b) => a.verdict.localeCompare(b.verdict) || a.quantity.localeCompare(b.quantity) || a.cause.localeCompare(b.cause));
};

export const toMarkdown = (name: string, groups: Group[], nScen: number, nCases: number): string => {
  const lines = ["# APP-SENS-01 replay: " + name, "", nScen + " scenarios, " + nCases + " judged quantities/chips, " + groups.length + " finding groups.", "",
    "| Verdict | Quantity | Cause | Count | Runs | Smallest example |", "| --- | --- | --- | ---: | --- | --- |"];
  for (const g of groups) lines.push("| " + [g.verdict, g.quantity, g.cause, g.count, g.kinds.join(","), g.example.replace(/\|/g, "/")].join(" | ") + " |");
  return lines.join("\n") + "\n";
};
