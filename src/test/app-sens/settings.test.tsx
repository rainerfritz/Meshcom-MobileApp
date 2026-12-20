// APP-SENS-01 wave 2: the sensor part of the REAL Settings page against the golden set of the firmware.
//   1. what the page shows for each recorded node state (static: node first, page after; live: page open, node arrives)
//   2. what the page sends back (buttons per scenario, typed values, switches) judged by a firmware model (fwModel.ts)
//   3. which firmware sensor commands the page cannot send at all
// Mocked (native edge only): DatabaseService (SQLite) and useBLE (BLE; its send function is a spy). Nothing else:
// Settings, its children, Ionic components (as unregistered custom elements), the stores and parseMsg are real.
// Not rendered in jsdom: the Ionic web components themselves (ion-input, ion-toggle, ion-select, ion-alert are plain
// elements that carry the props React sets; the test sends their ionInput / ionChange events by hand).
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { cleanup } from "@testing-library/react";

vi.mock("../../DBservices/DataBaseService", () => ({
  default: { getPos: async () => null, writePos: async () => undefined },
}));
vi.mock("../../hooks/BleHandler", async () => {
  const spy = await import("./settingsSpy");
  return {
    useBLE: () => ({ sendDV: () => undefined, sendTxtCmdNode: spy.sendSpy, updateDevID: () => undefined, updateBLEConnected: () => undefined }),
  };
});

import { feed, resetStores, summarize, toMarkdown, Scenario, Finding, Judge } from "./harness";
import { KNOWN_SETTINGS_FINDINGS } from "./knownFindings";
import { seenCommands, sent as sentList } from "./settingsSpy";
import {
  renderSettings, openSensorFolds, readView, judgeSettings, feedLive, clickButton, typeInto, clickCheck, flipToggle, pickSamples, withAlert,
  setHw, BUTTON_LABELS, lastOf, J, View,
} from "./settingsHarness";
import { fwRun, fwSplit, FwNode, FwState, FW_SENSOR_COMMANDS } from "./fwModel";

const here = path.dirname(new URL(import.meta.url).pathname);
const outDir = process.env.APP_SENS_OUT ?? path.join(os.tmpdir(), "app-sens-out");
// default: the subset in the repo. APP_SENS_GOLDEN = the firmware directory: every "*-single-*" scenario of esp32.jsonl and nrf52.jsonl
const goldenDir = process.env.APP_SENS_GOLDEN;

const load = (file: string): Scenario[] =>
  fs.readFileSync(file, "utf8").split("\n").filter(l => l.trim() !== "").map(l => JSON.parse(l) as Scenario);

const realLog = console.log;
beforeEach(() => { console.log = () => undefined; resetStores(); });
afterEach(() => { console.log = realLog; cleanup(); });

const turn = () => new Promise(res => setTimeout(res, 0));   // jsdom and React release pages only between macrotasks

// ---------- synthetic scenarios: numbers that differ from the defaults of the golden set ----------
const mutate = (base: Scenario, id: string, patch: Partial<Record<"W" | "SE" | "S1", J>>): Scenario => ({
  ...base, id, truth: {},
  msgs: base.msgs.map(m => { const j = JSON.parse(m) as J; const p = patch[j.TYP as "W" | "SE" | "S1"]; return p ? JSON.stringify({ ...j, ...p }) : m; }),
});

const singles = (file: string): Scenario[] => load(file).filter(s => s.id.includes("-single-"));
const subset = load(path.join(here, "golden", "settings-subset.jsonl"));
const seed = load(path.join(here, "golden", "seed.jsonl"));
const richest = [...subset].filter(s => s.board === "esp32").sort((a, b) => Object.keys(b.sens).length - Object.keys(a.sens).length)[0];
const SYN_VALUES = mutate(richest, "synthetic-esp32-values", {
  W: { TOFFI: -1.5, TOFFO: 2.25 },
  SE: { USERPIN: 10, OWPIN: 17 },
  S1: { SHUNT: 0.0125, IMAX: 3.5, SAMP: 2, "226": true, "226F": true, UV: true, UVF: true, WIND: true, WINDP: 4, WINDC: 3.1 },
});
const SYN_OFF = mutate(richest, "synthetic-esp32-uv-wind-off", { S1: { UV: false, UVF: false, WIND: false, WINDP: 0 } });
const SYN_NRF = mutate(subset.find(s => s.board === "nrf52") as Scenario, "synthetic-nrf52-values", { SE: { USERPIN: 10, OWPIN: 17 } });

const scenariosOf = (): { name: string, scs: Scenario[] }[] => {
  if (goldenDir) return ["esp32.jsonl", "nrf52.jsonl"].map(f => ({ name: "firmware:" + f, scs: singles(path.join(goldenDir, f)) }));
  return [{ name: "settings-subset.jsonl", scs: [...subset, SYN_VALUES, SYN_OFF, SYN_NRF] }, { name: "seed.jsonl", scs: seed }];
};

// ---------- 1. what the page shows ----------
interface Run { findings: Finding[], view: View | null }
const showRun = async (sc: Scenario, mode: "static" | "live"): Promise<Run> => {
  const mk = (j: Judge): Finding => ({ scenario: sc.id, kind: mode === "static" ? "single" : "seq-node", ...j });
  resetStores();
  if (sc.board === "nrf52") setHw("RAK4631");
  try {
    let page;
    if (mode === "static") {
      await feed(sc.msgs);
      page = renderSettings();
      openSensorFolds(page);
    } else {
      page = renderSettings();
      openSensorFolds(page);
      await feedLive(sc.msgs);
      openSensorFolds(page);   // sections the node's keys bring along
    }
    const v = readView(page);
    if (!v.heads.includes("Sensor Settings") || !v.buttons["BME280"]) {
      return { view: v, findings: [mk({ quantity: "_page", verdict: "EMPTY", cause: "sensor settings missing", detail: v.heads.join("|") })] };
    }
    return { view: v, findings: judgeSettings(sc, v).map(mk) };
  } catch (e) {
    return { view: null, findings: [mk({ quantity: "_page", verdict: "CRASH", cause: "render or feed threw", detail: String(e) })] };
  } finally { cleanup(); }
};

const writeSummary = (name: string, groups: ReturnType<typeof summarize>, scs: Scenario[], n: number) => {
  fs.mkdirSync(outDir, { recursive: true });
  const f = "settings-" + name.replace(/[^a-z0-9.]/gi, "_");
  fs.writeFileSync(path.join(outDir, f + ".summary.json"), JSON.stringify({ file: name, scenarios: scs.length, judged: n, groups }, null, 1));
  fs.writeFileSync(path.join(outDir, f + ".summary.md"), toMarkdown("Settings page, " + name, groups, scs.length, n));
};

const compare = (key: string, groups: ReturnType<typeof summarize>) => {
  const known = new Set(KNOWN_SETTINGS_FINDINGS[key] ?? []);
  const seen = new Set(groups.map(g => g.key));
  const fresh = groups.filter(g => !known.has(g.key)).map(g => g.key + "  e.g. " + g.example);
  const stale = [...known].filter(k => !seen.has(k));
  expect({ new: fresh, noLongerSeen: stale }).toEqual({ new: [], noLongerSeen: [] });
};

describe("settings page shows the node state", () => {
  for (const { name, scs } of scenariosOf()) {
    for (const mode of ["static", "live"] as const) {
      it(name + " " + mode + " matches the known findings", async () => {
        const all: Finding[] = [];
        for (const sc of scs) {
          await turn();
          all.push(...(await showRun(sc, mode)).findings);
        }
        const groups = summarize(all, scs);
        writeSummary(name + "-" + mode, groups, scs, all.length);
        compare(name + "|" + mode, groups);
      }, 600000);
    }
  }
});

// ---------- 2a. the sensor buttons, per scenario ----------
const ON: Record<string, string> = { BME280: "--bme on", BMP280: "--bmp on", BMP390: "--390 on", BME680: "--680 on", "MCU-811": "--811 on", "AHT-20": "--aht20 on", "One Wire": "--onewire on", LPS33: "--lps33 on", SHT21: "--sht21 on" };
const OFF: Record<string, string[]> = { BME280: ["--bmx off", "--bme off"], BMP280: ["--bmx off", "--bmp off"], BMP390: ["--bmx off", "--390 off"], BME680: ["--680 off", "--bmx off"], "MCU-811": ["--811 off"], "AHT-20": ["--aht20 off"], "One Wire": ["--onewire off"], LPS33: ["--lps33 off"], SHT21: ["--sht21 off"] };
const FLAG: Record<string, [string, "SE" | "S1"]> = { BME280: ["BME", "SE"], BMP280: ["BMP", "SE"], BMP390: ["BMP3", "SE"], BME680: ["680", "SE"], "MCU-811": ["811", "SE"], "AHT-20": ["AHT", "SE"], "One Wire": ["OW", "SE"], LPS33: ["LPS33", "SE"], SHT21: ["SHT", "S1"] };

const buttonRun = async (sc: Scenario): Promise<Finding[]> => {
  const out: Finding[] = [];
  const bad = (verdict: Judge["verdict"], control: string, cause: string, detail: string) => out.push({ scenario: sc.id, kind: "single", quantity: control, verdict, cause, detail });
  resetStores();
  if (sc.board === "nrf52") setHw("RAK4631");
  await feed(sc.msgs);
  const page = renderSettings();
  openSensorFolds(page);
  const se = lastOf(sc, "SE") ?? {}, s1 = lastOf(sc, "S1") ?? {};
  const flag = (b: string) => { const [k, src] = FLAG[b]; return (src === "SE" ? se : s1)[k] === true; };
  const st: FwState = { bme: flag("BME280"), bmp: flag("BMP280"), b680: flag("BME680") };
  for (const b of BUTTON_LABELS) {
    const [cmds, al] = withAlert(page, () => clickButton(page, b));
    const on = flag(b);
    const node: FwNode = { shunt: 0.002, imax: 20, board: "esp32" };
    if (on) {
      if (cmds.length !== 1 || !OFF[b].includes(cmds[0])) { bad("WRONG_CMD", b, "switched on, click sends " + JSON.stringify(cmds), "expected one of " + OFF[b].join(" / ")); continue; }
      const r = fwRun(cmds[0], node, st);
      if (!r.known) bad("APP_SENDS_UNKNOWN", b, cmds[0] + " is no firmware command", "");
      if (cmds[0] === "--bmx off" && ["BME280", "BMP280", "BMP390"].includes(b)) {
        const others = ["BME280", "BMP280", "BMP390", "BME680"].filter(o => o !== b && flag(o));
        if (others.length) bad("COLLATERAL", b, "--bmx off also switches off " + others.join(", "), "switched on: " + others.join(","));
      }
    } else if (cmds.length === 0) {
      const r = fwRun(ON[b], node, st);
      if (r.ok) bad("APP_BLOCKS_ALLOWED", b, "app sends nothing, firmware would take " + ON[b], "alert: " + al.join(";"));
    } else {
      if (cmds.length !== 1 || cmds[0] !== ON[b]) { bad("WRONG_CMD", b, "switched off, click sends " + JSON.stringify(cmds), "expected " + ON[b]); continue; }
      const r = fwRun(cmds[0], node, st);
      if (!r.ok) bad("APP_SENDS_REFUSED", b, r.why, cmds[0]);
    }
  }
  cleanup();
  return out;
};

describe("settings page buttons send the right command", () => {
  for (const { name, scs } of scenariosOf()) {
    it(name + " buttons match the known findings", async () => {
      const all: Finding[] = [];
      for (const sc of scs) { await turn(); all.push(...await buttonRun(sc)); }
      const groups = summarize(all, scs);
      writeSummary(name + "-buttons", groups, scs, all.length);
      compare(name + "|buttons", groups);
    }, 600000);
  }
});

// ---------- 2b. typed values and switches ----------
interface Case {
  ctl: string,
  page: "values" | "off" | "rak",
  label: string,
  drive: (p: ReturnType<typeof renderSettings>) => string[],
  sane: string[] | null,       // the commands a sane operator means by it, null = nothing should go to the node
}

const inaSet = (shunt: string, imax: string, samp?: number) => (p: ReturnType<typeof renderSettings>): string[] => {
  typeInto(p, "Set Shunt", shunt);
  typeInto(p, "Set Max. Current", imax);
  if (samp !== undefined) pickSamples(p, samp);
  vi.useFakeTimers();
  try {
    clickCheck(p, "Measurement");
    vi.advanceTimersByTime(2000);   // the page sends one command per 400 ms
    return [...sentList];
  } finally { vi.useRealTimers(); }
};

const INA = (typed: [string, string], sane: string[] | null, samp?: number): Case => ({
  ctl: "ina226", page: "values", label: "INA226 shunt '" + typed[0] + "' imax '" + typed[1] + "'" + (samp !== undefined ? " samp " + samp : ""),
  drive: inaSet(typed[0], typed[1], samp), sane,
});
const WP = (typed: string, sane: string[] | null): Case => ({
  ctl: "windpin", page: "values", label: "wind pin '" + typed + "'",
  drive: p => { typeInto(p, "Set Wind Pin", typed); return clickCheck(p, "GPIO Pin (0 = none)"); }, sane,
});
const WC = (typed: string, sane: string[] | null): Case => ({
  ctl: "windcal", page: "values", label: "wind calibration '" + typed + "'",
  drive: p => { typeInto(p, "Set Wind Calibration", typed); return clickCheck(p, "Calibration (km/h per Hz)"); }, sane,
});
const TO = (inn: string, out: string, sane: string[] | null): Case => ({
  ctl: "tempoff", page: "values", label: "temp offset in '" + inn + "' out '" + out + "'",
  drive: p => { typeInto(p, "Set BME/BMP Offset", inn); typeInto(p, "Set Onewire Offset", out); return clickCheck(p, "BME/BMP Offset (°C)"); }, sane,
});
const OW = (typed: string, sane: string[] | null, page: Case["page"] = "values"): Case => ({
  ctl: "owpin", page, label: "onewire pin '" + typed + "'" + (page === "rak" ? " on RAK4631" : ""),
  drive: p => { typeInto(p, "Set Onewire Pin", typed); return clickCheck(p, "OneWire Pin"); }, sane,
});
const UB = (typed: string, sane: string[] | null): Case => ({
  ctl: "userpin", page: "values", label: "userbutton pin '" + typed + "'",
  drive: p => { typeInto(p, "Set Userbutton Pin", typed); return clickCheck(p, "Userbutton Pin"); }, sane,
});
const TG = (title: string, checked: boolean, page: Case["page"], sane: string[]): Case => ({
  ctl: title.startsWith("UV") ? "uv" : "wind", page, label: title + " switch " + (checked ? "on" : "off"),
  drive: p => flipToggle(p, title, checked), sane,
});

export const CASES: Case[] = [
  INA(["0,01", "5"], ["--shunt 0.01", "--imax 5"]),
  INA(["0.01", "5"], ["--shunt 0.01", "--imax 5"]),
  INA(["0.0125", "3.5"], null),                       // no change
  INA(["0.0125", "1,5"], ["--imax 1.5"]),
  INA(["1e-2", "5"], ["--shunt 0.01", "--imax 5"]),
  INA(["0.5", "0.1"], ["--shunt 0.5", "--imax 0.1"]),
  INA(["0.001", "20"], ["--shunt 0.001", "--imax 20"]),
  INA(["0.0125", "3.5"], ["--isamp 5"], 5),
  INA(["", "5"], null), INA(["0.01", ""], null), INA(["abc", "5"], null), INA(["-0.01", "5"], null), INA(["0.0005", "5"], null),
  INA(["0.6", "5"], null), INA(["0.01", "0.005"], null), INA(["0.01", "21"], null), INA(["0.01", "10"], null), INA(["0.01.5", "5"], null),
  WP("5", ["--windpin 5"]), WP("0", ["--windpin 0"]), WP("48", ["--windpin 48"]), WP("05", ["--windpin 5"]),
  WP("49", null), WP("", null), WP("  ", null), WP("a", null), WP("-1", null), WP("1,5", null),
  WC("1", ["--windcal 1"]), WC("2,5", ["--windcal 2.5"]), WC("0.1", ["--windcal 0.1"]), WC("100", ["--windcal 100"]),
  WC("0.05", null), WC("101", null), WC("", null), WC("abc", null), WC("-1", null),
  TO("1.5", "-2", ["--tempoff in 1.5", "--tempoff out -2"]),
  TO("1,5", "2", ["--tempoff in 1.5", "--tempoff out 2"]),
  TO("0", "0", ["--tempoff in 0", "--tempoff out 0"]),
  TO("-50", "50", ["--tempoff in -50", "--tempoff out 50"]),
  TO("", "2", null), TO("1", "", null), TO("51", "0", null), TO("abc", "1", null), TO(" ", "1", null),
  OW("5", ["--onewire gpio 5"]), OW("0", ["--onewire gpio 0"]), OW("", null), OW("-1", null), OW("61", null), OW("1.5", null), OW("abc", null),
  OW("1", null, "rak"), OW("2", null, "rak"), OW("0", null, "rak"), OW("5", ["--onewire gpio 5"], "rak"),
  UB("12", ["--button gpio 12"]), UB("0", ["--button gpio 0"]), UB("", null), UB("-1", null), UB("100", null), UB("1.5", null),
  TG("UV Sensor (LTR390)", false, "values", ["--uv off"]),
  TG("Anemometer", false, "values", ["--wind off"]),
  TG("UV Sensor (LTR390)", true, "off", ["--uv on"]),
  TG("Anemometer", true, "off", ["--wind on"]),
];

const pageFor = async (kind: Case["page"]) => {
  resetStores();
  const sc = kind === "values" ? SYN_VALUES : kind === "off" ? SYN_OFF : SYN_NRF;
  if (kind === "rak") setHw("RAK4631");
  await feed(sc.msgs);
  const p = renderSettings();
  openSensorFolds(p);
  return { p, sc };
};

const judgeCase = (c: Case, actual: string[], node: FwNode, al: string[]): Judge[] => {
  const out: Judge[] = [];
  const bad = (verdict: Judge["verdict"], cause: string, detail: string) => out.push({ quantity: c.ctl, verdict, cause, detail: c.label + ": " + detail });
  const raw = actual.flatMap(a => fwSplit(a));
  const pieces = raw.map(x => x.trim());
  for (const piece of raw) {
    const r = fwRun(piece, node);
    if (!r.known) bad("APP_SENDS_UNKNOWN", "command the model does not know", piece);
    else if (!r.ok) bad("APP_SENDS_REFUSED", r.why, "sent '" + piece + "'");
    else {
      const arg = /(\S+)\s*$/.exec(piece)?.[1] ?? "";
      if (r.stored !== undefined && /^--(windpin|onewire gpio|button gpio|isamp)/.test(piece) && Number(arg) !== r.stored) bad("VALUE_CHANGED", "node stores another number than sent", "sent '" + piece.trim() + "', node keeps " + r.stored);
    }
  }
  if (pieces.length) {
    if (c.sane === null) bad("ACCEPTS_INVALID", "typed value accepted, nothing should be sent", "sent " + JSON.stringify(actual));
    else if (JSON.stringify(pieces) !== JSON.stringify(c.sane)) bad("WRONG_CMD", "sent other commands than meant", "sent " + JSON.stringify(actual) + ", meant " + JSON.stringify(c.sane));
  } else if (c.sane !== null) bad("APP_REFUSES_ACCEPTED", "valid input refused", "meant " + JSON.stringify(c.sane) + ", alerts " + al.join(";"));
  if (pieces.length === 0 && al.some(a => /saved to node/.test(a))) bad("WRONG_CMD", "alert says saved to node, nothing was sent", al.join(";"));
  return out;
};

describe("settings page typed values reach the node as the firmware wants them", () => {
  it("every case matches the known findings", async () => {
    const all: Finding[] = [];
    for (const c of CASES) {
      await turn();
      const { p, sc } = await pageFor(c.page);
      const s1 = lastOf(sc, "S1") ?? {};
      const node: FwNode = { shunt: s1.SHUNT as number, imax: s1.IMAX as number, board: c.page === "rak" ? "rak4630" : "esp32" };
      const [actual, al] = withAlert(p, () => c.drive(p));
      all.push(...judgeCase(c, actual, node, al).map(j => ({ scenario: c.page, kind: "single" as const, ...j })));
      cleanup();
    }
    const groups = summarize(all, []);
    writeSummary("commands-inputs", groups, [], all.length);
    compare("commands|inputs", groups);
  }, 600000);

  it("firmware sensor commands without a control in the app", () => {
    const stems = new Set<string>();
    seenCommands.forEach(s => fwSplit(s).forEach(x => stems.add(x.trim())));
    const missing = FW_SENSOR_COMMANDS.filter(c => ![...stems].some(s => s === c || s.startsWith(c + " ")));
    const groups = missing.map(m => ({ key: "UNSUPPORTED|" + m + "|no control in the app", verdict: "UNSUPPORTED" as const, quantity: m, cause: "no control in the app", count: 1, example: "", kinds: [] }));
    writeSummary("commands-coverage", groups, [], missing.length);
    compare("commands|coverage", groups);
  });
});

// ---------- proof that the instrument can fail ----------
describe("proof: the judges fail on a wrong page and a wrong command", () => {
  it("a node that says UV on, shown against a page of UV off, is a SWITCH_MISMATCH", async () => {
    const base = SYN_VALUES;
    // judge the same page against the unmutated truth: the page shows UV off, the truth says on
    resetStores();
    await feed(mutate(base, "proof-uv", { S1: { UV: false } }).msgs);
    const page = renderSettings();
    openSensorFolds(page);
    const v = readView(page);
    cleanup();
    const j = judgeSettings(base, v);
    expect(j.map(x => x.verdict + "|" + x.quantity)).toContain("SWITCH_MISMATCH|uv");
  });
  it("the firmware model refuses what the firmware refuses", () => {
    const node: FwNode = { shunt: 0.002, imax: 20, board: "esp32" };
    expect(fwRun("--windpin 49", node).ok).toBe(false);
    expect(fwRun("--windpin 48", node).ok).toBe(true);
    expect(fwRun("--tempoff in ", node).ok).toBe(false);
    expect(fwRun("--onewire gpio 1", { ...node, board: "rak4630" }).ok).toBe(false);
    expect(fwSplit("--tempoff in 1 --tempoff out 2")).toEqual(["--tempoff in 1 ", "--tempoff out 2"]);
  });
});
