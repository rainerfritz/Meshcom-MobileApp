import { describe, it, expect } from "vitest";
import { chargeLedChoice, chargeLedCmd, boardLedCmd, ledSettings } from "./NodeLeds";

describe("NodeLeds", () => {
  it("shows nothing if the node sends neither LED", () => {
    expect(ledSettings({})).toEqual({ board: false, charge: false, any: false });
  });

  it("shows each control only if its key was sent, also when the value is false", () => {
    expect(ledSettings({ BLED: false })).toEqual({ board: true, charge: false, any: true });
    expect(ledSettings({ CHGLED: false })).toEqual({ board: false, charge: true, any: true });
    expect(ledSettings({ BLED: true, CHGLED: true })).toEqual({ board: true, charge: true, any: true });
  });

  it("maps the charge LED menu to the node commands", () => {
    expect(chargeLedCmd(chargeLedChoice(true))).toBe("--charge led on");
    expect(chargeLedCmd(chargeLedChoice(false))).toBe("--charge led off");
  });

  it("builds the board LED commands, flash is --board led on", () => {
    expect(boardLedCmd(false, true)).toBe("--board led off");
    expect(boardLedCmd(true, true)).toBe("--board led steady");
    expect(boardLedCmd(true, false)).toBe("--board led on");
    expect(boardLedCmd(true, undefined)).toBe("--board led on");
  });
});
