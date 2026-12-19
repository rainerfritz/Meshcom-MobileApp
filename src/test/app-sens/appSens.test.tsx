// APP-SENS-01: replay of the firmware golden files through the real app code.
// Golden directory: env APP_SENS_GOLDEN (default: the copy next to this test, golden/). Summary files go to
// env APP_SENS_OUT (default: <os tmpdir>/app-sens-out).
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const flags = vi.hoisted(() => ({ disableW: false }));

// native edge only
vi.mock("../../DBservices/DataBaseService", () => ({
  default: { getPos: async () => null, writePos: async () => undefined },
}));
vi.mock("../../hooks/BleHandler", () => ({
  useBLE: () => ({ sendTxtCmdNode: () => undefined, updateDevID: () => undefined, updateBLEConnected: () => undefined }),
}));
// proof that the harness can fail: with flags.disableW the W frames bypass the normalizer (as before the QNH fix)
vi.mock("../../utils/NodeJson", async (orig) => {
  const a = await orig<typeof import("../../utils/NodeJson")>();
  return {
    ...a,
    normalizeNodeJson: (j: Record<string, unknown>) => (flags.disableW && j.TYP === "W" ? { data: j, fixed: [] } : a.normalizeNodeJson(j)),
  };
});

import { runAll, runScenario, resetStores, summarize, toMarkdown, judgeRows, judgeExpectedRows, Scenario } from "./harness";
import { KNOWN_FINDINGS } from "./knownFindings";

const here = path.dirname(new URL(import.meta.url).pathname);
const goldenDir = process.env.APP_SENS_GOLDEN ?? path.join(here, "golden");
const outDir = process.env.APP_SENS_OUT ?? path.join(os.tmpdir(), "app-sens-out");

const load = (file: string): Scenario[] =>
  fs.readFileSync(file, "utf8").split("\n").filter(l => l.trim() !== "").map(l => JSON.parse(l) as Scenario);

// plain no-op, not vi.spyOn: a spy keeps every logged argument and runs out of heap on the full set
const realLog = console.log;
beforeEach(() => { console.log = () => undefined; resetStores(); });
afterEach(() => { console.log = realLog; });

const files = fs.existsSync(goldenDir) ? fs.readdirSync(goldenDir).filter(f => f.endsWith(".jsonl") && !f.startsWith("settings-")).sort() : [];   // settings-subset.jsonl belongs to settings.test.tsx

describe("app-sens replay", () => {
  it("has golden files", () => {
    expect(files.length, "no .jsonl in " + goldenDir).toBeGreaterThan(0);
  });

  for (const f of files) {
    it("golden " + f + " matches the known findings", async () => {
      const scs = load(path.join(goldenDir, f));
      const findings = await runAll(scs);
      const groups = summarize(findings, scs);
      fs.mkdirSync(outDir, { recursive: true });
      fs.writeFileSync(path.join(outDir, f.replace(/\.jsonl$/, ".summary.json")), JSON.stringify({ file: f, scenarios: scs.length, judged: findings.length, groups }, null, 1));
      fs.writeFileSync(path.join(outDir, f.replace(/\.jsonl$/, ".summary.md")), toMarkdown(f, groups, scs.length, findings.length));
      const known = new Set(KNOWN_FINDINGS[f] ?? []);
      const seen = new Set(groups.map(g => g.key));
      const fresh = groups.filter(g => !known.has(g.key)).map(g => g.key + "  e.g. " + g.example);
      const stale = [...known].filter(k => !seen.has(k));
      expect({ new: fresh, noLongerSeen: stale }).toEqual({ new: [], noLongerSeen: [] });
    }, 600000);
  }

  it("proof: normalizer off for W makes the QNH-missing scenario a CRASH", async () => {
    const seed = load(path.join(here, "golden", "seed.jsonl"));
    const sc = seed.find(s => s.id === "seed-esp32-bme280-qnh-key-missing") as Scenario;
    expect(sc).toBeDefined();
    flags.disableW = false;
    const withFix = await runScenario(sc, "single", []);
    expect(withFix.filter(f => f.verdict === "CRASH")).toEqual([]);
    flags.disableW = true;
    try {
      const without = await runScenario(sc, "single", []);
      expect(without.map(f => f.verdict)).toContain("CRASH");
    } finally { flags.disableW = false; }
  });

  it("judge: unit and value errors are detected", () => {
    const t = { current: { v: 850, u: "mA", ok: true } };
    const v = (text: string) => judgeRows(t, [{ label: "VAMP", text }])[0].verdict;
    expect(v("850.0 mA")).toBe("OK");
    expect(v("0.85 A")).toBe("OK");
    expect(v("850.0 A")).toBe("WRONG_UNIT");
    expect(v("0.85 mA")).toBe("WRONG_VALUE");
    expect(v("12.0 mA")).toBe("WRONG_VALUE");
    expect(judgeRows(t, [])[0].verdict).toBe("HIDDEN");
    expect(judgeRows({ current: { v: null, u: "mA", ok: false } }, [{ label: "VAMP", text: "0.0 mA" }])[0].verdict).toBe("STALE");
    expect(judgeRows({ uv: { v: 3, u: "UVI", ok: true } }, [])[0].verdict).toBe("HIDDEN");
    expect(judgeRows({ uv: { v: 3.2, u: "UVI", ok: true } }, [{ label: "UV index", text: "3.2" }])[0].verdict).toBe("OK");
    expect(judgeRows({ ntc: { v: 3, u: "C", ok: true } }, [])[0].verdict).toBe("UNSUPPORTED");
    // failed row: "—" is right for ok:false and wrong for ok:true
    const failedRow = [{ label: "VAMP", text: "— sensor not responding" }];
    expect(judgeRows({ current: { v: null, u: "mA", ok: false } }, failedRow)[0].verdict).toBe("OK");
    expect(judgeRows(t, failedRow)[0].verdict).toBe("WRONG_VALUE");
    expect(judgeRows({ temp: { v: 0, u: "C", ok: true } }, [{ label: "Temp", text: "0.0 °C" }])[0].verdict).toBe("OK");
    expect(judgeExpectedRows({ QNH: "absent", VAMP: "failed", Temp: "0.0" }, [...failedRow, { label: "Temp", text: "0.0 °C" }]).map(j => j.verdict)).toEqual(["OK", "OK", "OK"]);
    expect(judgeExpectedRows({ QNH: "failed" }, [{ label: "QNH", text: "1013.0 hPa" }])[0].verdict).toBe("WRONG_VALUE");
  });
});
