import { describe, expect, it } from "vitest";
import { isForeignDm, isOwnAckText, isSubscribedGroup } from "./MsgFilter";

describe("isForeignDm", () => {
  it("drops a DM between third parties relayed by a gateway (DK5EN-98 > OE1KFR-3 at OE1KFR-7)", () => {
    expect(isForeignDm("DK5EN-98", "OE1KFR-3", "OE1KFR-7", 1, 0)).toBe(true);
  });

  it("keeps a DM addressed to us", () => {
    expect(isForeignDm("DK5EN-98", "OE1KFR-7", "OE1KFR-7", 1, 0)).toBe(false);
  });

  it("keeps our own sent DM", () => {
    expect(isForeignDm("OE1KFR-7", "DK5EN-98", "OE1KFR-7", 1, 0)).toBe(false);
  });

  it("does not touch group and broadcast messages", () => {
    expect(isForeignDm("DK5EN-98", "9", "OE1KFR-7", 1, 1)).toBe(false);
    expect(isForeignDm("DK5EN-98", "", "OE1KFR-7", 0, 0)).toBe(false);
  });

  it("does not filter while the own callsign is unknown or unset", () => {
    expect(isForeignDm("DK5EN-98", "OE1KFR-3", "", 1, 0)).toBe(false);
    expect(isForeignDm("DK5EN-98", "OE1KFR-3", "XX0XXX-00", 1, 0)).toBe(false);
  });

  it("ignores case and surrounding whitespace but distinguishes the SSID", () => {
    expect(isForeignDm("DK5EN-98", " oe1kfr-7 ", "OE1KFR-7", 1, 0)).toBe(false);
    expect(isForeignDm("DK5EN-98", "OE1KFR-12", "OE1KFR-7", 1, 0)).toBe(true);
    expect(isForeignDm("DK5EN-98", "OE1KFR", "OE1KFR-7", 1, 0)).toBe(true);
  });
});

describe("isSubscribedGroup", () => {
  const groups = (...g: number[]) => ({
    GCB0: g[0] ?? 0, GCB1: g[1] ?? 0, GCB2: g[2] ?? 0, GCB3: g[3] ?? 0, GCB4: g[4] ?? 0, GCB5: g[5] ?? 0,
  });

  it("is false for every group when the node has no group set (the firmware then passes all groups)", () => {
    expect(isSubscribedGroup(9, groups())).toBe(false);
    expect(isSubscribedGroup(2323, groups())).toBe(false);
  });

  it("finds the group in any slot, also behind an empty one", () => {
    expect(isSubscribedGroup(9, groups(232, 0, 20, 9))).toBe(true);
    expect(isSubscribedGroup(2323, groups(0, 0, 0, 0, 0, 2323))).toBe(true);
  });

  it("is false for a group that is not set while others are", () => {
    expect(isSubscribedGroup(2323, groups(232, 0, 20, 9))).toBe(false);
  });

  it("does not match an empty slot", () => {
    expect(isSubscribedGroup(0, groups(9))).toBe(false);
    expect(isSubscribedGroup(NaN, groups())).toBe(false);
  });
});

describe("isOwnAckText", () => {
  const isAck = (text: string, own = "OE1KFR-12", from = "DK5EN-99") => isOwnAckText(text, from, own, 1, 0);

  it("finds the ack a gateway passes on from the server (DK5EN-99 > OE1KFR-12)", () => {
    expect(isAck("OE1KFR-12:ack962")).toBe(true);
    expect(isAck("OE1KFR-12:ack964")).toBe(true);
  });

  it("finds it with a padded, unpadded or APRS-IS style call field", () => {
    expect(isAck("OE1KFR-1 :ack007", "OE1KFR-1")).toBe(true);
    expect(isAck("OE1KFR-1:ack007", "OE1KFR-1")).toBe(true);
    expect(isAck(":OE1KFR-12:ack964")).toBe(true);
    expect(isAck("OE1KFR-1:ack007{123", "OE1KFR-1")).toBe(true);
  });

  it("keeps normal chat texts", () => {
    expect(isAck("hello")).toBe(false);
    expect(isAck("did you get OE1KFR-12:ack964 ?")).toBe(false);
    expect(isAck("OE1KFR-12:ack")).toBe(false);
    expect(isAck("OE1KFR-1:ack007 is what I see", "OE1KFR-1")).toBe(false);
  });

  it("keeps a reject, an ack for another call and our own text", () => {
    expect(isAck("OE1KFR-12:rej964")).toBe(false);
    expect(isAck("OE1KFR-7 :ack964")).toBe(false);
    expect(isAck("OE1KFR-12:ack964", "OE1KFR-12", "OE1KFR-12")).toBe(false);
  });

  it("does not touch groups, broadcasts or an unknown own call", () => {
    expect(isOwnAckText("OE1KFR-12:ack964", "DK5EN-99", "OE1KFR-12", 1, 1)).toBe(false);
    expect(isOwnAckText("OE1KFR-12:ack964", "DK5EN-99", "OE1KFR-12", 0, 0)).toBe(false);
    expect(isAck("OE1KFR-12:ack964", "")).toBe(false);
  });
});
