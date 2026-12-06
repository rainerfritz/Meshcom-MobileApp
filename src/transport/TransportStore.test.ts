import { describe, it, expect, vi, beforeEach } from "vitest";

const bleWrite = vi.fn<(...args: unknown[]) => Promise<void>>(() => Promise.resolve());
vi.mock("@capacitor-community/bluetooth-le", () => ({
  BleClient: { write: (...args: unknown[]) => bleWrite(...args) },
}));

import { TransportStoreImpl } from "./TransportStore";
import { NodeTransport } from "./NodeTransport";
import { BleTransport, RAK_BLE_UART_SERVICE, RAK_BLE_UART_TXCHAR } from "./BleTransport";

const frame = () => new DataView(new Uint8Array([4, 0x10, 0x20, 0x30]).buffer);

const fakeLan = (): NodeTransport & { sent: DataView[] } => {
  const sent: DataView[] = [];
  return { kind: "lan", id: "10.0.0.32", sent, send: async (f) => { sent.push(f); } };
};

describe("TransportStore", () => {
  let s: TransportStoreImpl;
  beforeEach(() => {
    s = new TransportStoreImpl();
    bleWrite.mockClear();
  });

  it("without an active link sends over BLE to the given device, as before", async () => {
    const f = frame();
    await s.send(f, "AA:BB");
    expect(bleWrite).toHaveBeenCalledWith("AA:BB", RAK_BLE_UART_SERVICE, RAK_BLE_UART_TXCHAR, f);
  });

  it("an active BLE link is used for its own device, another device id still goes to that device", async () => {
    const t = new BleTransport("AA:BB");
    s.setActive(t);
    expect(s.route("AA:BB")).toBe(t);
    await s.send(frame(), "CC:DD");
    expect(bleWrite.mock.calls[0][0]).toBe("CC:DD");
  });

  it("an active LAN link takes every frame, whatever BLE id the caller holds", async () => {
    const lan = fakeLan();
    s.setActive(lan);
    await s.send(frame(), "AA:BB");
    await s.send(frame(), "");
    expect(lan.sent.length).toBe(2);
    expect(bleWrite).not.toHaveBeenCalled();
  });

  it("send errors reach the caller", async () => {
    bleWrite.mockImplementationOnce(() => Promise.reject(new Error("not connected")));
    await expect(s.send(frame(), "AA:BB")).rejects.toThrow("not connected");
  });

  it("clearIf only clears the matching link", () => {
    const lan = fakeLan();
    s.setActive(lan);
    s.clearIf("ble", "10.0.0.32");
    expect(s.getActive()).toBe(lan);
    s.clearIf("lan", "10.0.0.32");
    expect(s.getActive()).toBeNull();
  });

  it("delivers frames to the registered sink", () => {
    const got: DataView[] = [];
    expect(s.deliver(frame())).toBe(false);
    s.setFrameSink((f) => got.push(f));
    expect(s.deliver(frame())).toBe(true);
    expect(got.length).toBe(1);
    s.setFrameSink(null);
    expect(s.deliver(frame())).toBe(false);
  });
});
