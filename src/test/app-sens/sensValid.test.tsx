// APP-SENS-01: sequences with the validity keys VOK / VBAD (failed, then recovered; new firmware, then old firmware)
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import fs from "node:fs";
import path from "node:path";

vi.mock("../../DBservices/DataBaseService", () => ({
  default: { getPos: async () => null, writePos: async () => undefined },
}));
vi.mock("../../hooks/BleHandler", () => ({
  useBLE: () => ({ sendTxtCmdNode: () => undefined, updateDevID: () => undefined, updateBLEConnected: () => undefined }),
}));

import { feed, renderInfo, resetStores, Scenario } from "./harness";

const here = path.dirname(new URL(import.meta.url).pathname);
const seed: Scenario[] = fs.readFileSync(path.join(here, "golden", "seed.jsonl"), "utf8").split("\n").filter(l => l.trim() !== "").map(l => JSON.parse(l));
const sc = (id: string): Scenario => seed.find(s => s.id === id) as Scenario;
const rowText = (rows: { label: string, text: string }[], label: string) => rows.find(r => r.label === label)?.text ?? "absent";

const realLog = console.log;
beforeEach(() => { console.log = () => undefined; resetStores(); });
afterEach(() => { console.log = realLog; });

// the same node, W only, with other readings and masks
const wOf = (id: string, over: Record<string, unknown>): string => {
  const w = JSON.parse(sc(id).msgs[2]);
  return JSON.stringify({ ...w, ...over });
};

describe("validity keys on the Info page", () => {
  it("failed, then recovered: the row comes back with the new value", async () => {
    await feed(sc("seed-vok-bme280-failed-old-values").msgs);
    expect(rowText(renderInfo().rows, "Temp")).toMatch(/^—/);
    await feed([wOf("seed-vok-bme280-failed-old-values", { TEMP: 22.5, HUM: 50, PRES: 1008, QNH: 1030, ALT: 45, VOK: 0b111101, VBAD: 0 })]);
    const rows = renderInfo().rows;
    expect(rowText(rows, "Temp")).toBe("22.5 °C");
    expect(rowText(rows, "QNH")).toBe("1030.0 hPa");
    expect(rows.some(r => r.text.startsWith("—"))).toBe(false);
  });

  it("valid, then failed in the same node: old numbers are gone", async () => {
    await feed(sc("seed-vok-uv-wind-valid").msgs);
    expect(rowText(renderInfo().rows, "Wind")).toBe("12.5 km/h");
    await feed([wOf("seed-vok-uv-wind-valid", { VOK: 0, VBAD: 1536 })]);
    const rows = renderInfo().rows;
    expect(rowText(rows, "Wind")).toMatch(/^—/);
    expect(rowText(rows, "Gusts")).toMatch(/^—/);
    expect(rowText(rows, "UV index")).toMatch(/^—/);
    expect(rows.some(r => /12\.5|20\.1/.test(r.text))).toBe(false);
  });

  it("the failed row carries the text sensor not responding", async () => {
    await feed(sc("seed-vok-ina226-bus-fault").msgs);
    expect(rowText(renderInfo().rows, "VAMP")).toBe("— sensor not responding");
  });

  it("new firmware node, then an old firmware node: nothing is left over", async () => {
    await feed(sc("seed-vok-uv-wind-failed").msgs);
    await feed(sc("seed-vok-bme280-failed-old-values").msgs);
    await feed(sc("seed-nrf52-bme280-no-uv-wind-keys").msgs);
    const rows = renderInfo().rows;
    expect(rows.some(r => r.text.startsWith("—"))).toBe(false);
    for (const l of ["UV index", "Wind", "Gusts"]) expect(rowText(rows, l)).toBe("absent");
    // the old rule: temperature of an enabled sensor, humidity and pressure by value
    const w = JSON.parse(sc("seed-nrf52-bme280-no-uv-wind-keys").msgs[2]);
    expect(rowText(rows, "Temp")).toBe(w.TEMP.toFixed(1) + " °C");
    expect(rowText(rows, "Humidity")).toBe(w.HUM.toFixed(1) + " %");
  });

  it("an old W message without UV keys after a node with a sample shows no UV and wind rows", async () => {
    await feed(sc("seed-vok-uv-wind-valid").msgs);
    await feed(sc("seed-nrf52-bme280-no-uv-wind-keys").msgs);
    const rows = renderInfo().rows;
    for (const l of ["UV index", "Wind", "Gusts"]) expect(rowText(rows, l)).toBe("absent");
  });

  it("without VOK / VBAD the keys alone show UV and wind (old firmware with a sample)", async () => {
    await feed(sc("seed-old-uv-wind-keys-without-vok").msgs);
    expect(rowText(renderInfo().rows, "UV index")).toBe("3.2");
  });
});
