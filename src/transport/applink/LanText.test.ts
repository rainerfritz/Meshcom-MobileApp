import { describe, it, expect } from "vitest";
import { alBadgeText, alHintText, lanEndText, lanStateText, lanRetryText } from "./LanText";

describe("lanEndText", () => {
  it("says nothing after a user disconnect", () => {
    expect(lanEndText(null)).toBeNull();
    expect(lanEndText({ action: "user" })).toBeNull();
  });

  it("names who took over", () => {
    expect(lanEndText({ action: "takenOver", bye: { t: "bye", reason: "takeover", by: "ble" } })).toContain("Bluetooth");
    expect(lanEndText({ action: "takenOver", bye: { t: "bye", reason: "takeover", by: "lan", ip: "10.0.0.5" } })).toContain("10.0.0.5");
    expect(lanEndText({ action: "takenOver" })).toBe("Another device took the node.");
  });

  it("explains why the node went away", () => {
    expect(lanEndText({ action: "nodeGone", bye: { t: "bye", reason: "deepsleep" } })).toContain("deep sleep");
    expect(lanEndText({ action: "nodeGone", bye: { t: "bye", reason: "wifi-change" } })).toBe("The node ended the connection.");
  });

  it("has a text for every end and state", () => {
    for (const a of ["password", "disabled", "lockedOut", "unreachable", "gaveUp", "badHost", "none", "reconnect"] as const) {
      expect(lanEndText({ action: a })).toBeTruthy();
    }
    for (const s of ["idle", "connecting", "login", "up", "waiting", "paused"] as const) {
      expect(lanStateText(s)).toBeTruthy();
    }
  });
});

describe("lanRetryText", () => {
  it("counts down to the next try", () => {
    expect(lanRetryText("OE1KFR-7", 10_500, 3, 1_000)).toBe(
      "Connection to OE1KFR-7 lost. Next try (3) in 10 s. The app stops after 3 minutes without the node.");
  });
  it("says when a try runs", () => {
    expect(lanRetryText("", null, 0, 0)).toContain("the node lost. Trying to connect...");
    expect(lanRetryText("X", 1000, 2, 1000)).toContain("Trying to connect...");
  });
});

describe("AppLink state of a found node", () => {
  it("has a short label", () => {
    expect(alBadgeText("off")).toBe("AppLink off");
    expect(alBadgeText("nopw")).toBe("No password");
    expect(alBadgeText("down")).toBe("Not ready");
    expect(alBadgeText("later")).toBe("AppLink later");
  });
  it("says how to fix it", () => {
    expect(alHintText("off", "OE1KFR-7")).toContain("--applink on");
    expect(alHintText("off", "OE1KFR-7")).toContain("Use over LAN");
    expect(alHintText("nopw", "OE1KFR-7")).toContain("--passwd");
    expect(alHintText("down", "")).toMatch(/^The node .*Restart the node/);
    expect(alHintText("later", "X")).toContain("\"later\"");
  });
});
