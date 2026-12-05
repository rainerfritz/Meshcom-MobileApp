import { describe, it, expect } from "vitest";
import { BLE_FRAME_MAX, BLE_TXT_MAX_BYTES, MESH_TXT_MAX_BYTES, buildChatText, buildTxtFrame, chatDestination, chatTextLength, checkChatText } from "./BleTextFrame";

const bytes = (v: DataView) => Array.from(new Uint8Array(v.buffer));

describe("buildTxtFrame", () => {
  it("builds len, type and UTF-8 text", () => {
    expect(bytes(buildTxtFrame("aä")!)).toEqual([5, 0xA0, 0x61, 0xC3, 0xA4]);
  });

  it("takes a text which just fills the frame", () => {
    const frame = buildTxtFrame("a".repeat(BLE_TXT_MAX_BYTES))!;
    expect(frame.byteLength).toBe(BLE_FRAME_MAX);
    expect(frame.getUint8(0)).toBe(BLE_FRAME_MAX);
  });

  it("refuses a longer text instead of wrapping the len byte", () => {
    expect(buildTxtFrame("a".repeat(BLE_TXT_MAX_BYTES + 1))).toBeNull();
    expect(buildTxtFrame("a".repeat(300))).toBeNull();
    // 150 characters, 300 bytes
    expect(buildTxtFrame("ä".repeat(150))).toBeNull();
  });
});

describe("checkChatText", () => {
  it("allows a message up to the mesh limit", () => {
    expect(checkChatText("a".repeat(MESH_TXT_MAX_BYTES))).toBe("");
    expect(checkChatText("ä".repeat(80))).toBe("");
  });

  it("counts bytes, not characters", () => {
    expect(checkChatText("ä".repeat(81))).toContain("162 of max. 160 bytes");
    expect(checkChatText("😀".repeat(41))).toContain("164 of max. 160 bytes");
  });

  it("counts the destination prefix", () => {
    expect(checkChatText("{OE1KFR-10}" + "a".repeat(150))).toContain("161 of max. 160 bytes");
    expect(checkChatText("{OE1KFR-10}" + "a".repeat(149))).toBe("");
  });

  it("limits a node command only by the frame", () => {
    expect(checkChatText("--atxt " + "a".repeat(BLE_TXT_MAX_BYTES - 7))).toBe("");
    expect(checkChatText("--" + "a".repeat(BLE_TXT_MAX_BYTES))).toContain("max. 248 bytes");
  });
});

describe("chat destination and length", () => {
  it("takes the group before the callsign field", () => {
    expect(chatDestination(null, "232")).toBe("232");
    expect(chatDestination(" oe1kfr-1 ", null)).toBe("OE1KFR-1");
    expect(chatDestination(undefined, null)).toBe("");
    expect(chatDestination(null, null)).toBe("");
  });

  it("adds the destination prefix only if there is one", () => {
    expect(buildChatText("hi", "OE1KFR-1")).toBe("{OE1KFR-1}hi");
    expect(buildChatText("hi", "")).toBe("hi");
  });

  it("counts like the check before sending", () => {
    expect(chatTextLength(buildChatText("ä".repeat(80), "OE1KFR-1"))).toEqual({ len: 170, max: MESH_TXT_MAX_BYTES });
    expect(chatTextLength("--info")).toEqual({ len: 6, max: BLE_TXT_MAX_BYTES });
  });
});
