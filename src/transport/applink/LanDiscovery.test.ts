import { describe, it, expect } from "vitest";
import { foundNodeFromService, savedNodeFor } from "./LanDiscovery";

const svc = (over: object = {}) => ({
  domain: "local.", type: "_meshcom._tcp.", name: "OE1KFR-7", port: 8002, hostname: "OE1KFR-7.local.",
  ipv4Addresses: ["10.0.0.32"], ipv6Addresses: [], txtRecord: { call: "OE1KFR-7", fw: "4.40a", hw: "HELTEC_V3" },
  ...over,
});

describe("foundNodeFromService", () => {
  it("takes address, callsign, firmware and hardware", () => {
    expect(foundNodeFromService(svc())).toEqual(
      { host: "10.0.0.32", call: "OE1KFR-7", fw: "4.40a", hw: "HELTEC_V3", name: "OE1KFR-7" });
  });
  it("keeps a port that is not the AppLink default", () => {
    expect(foundNodeFromService(svc({ port: 8080 }))?.host).toBe("10.0.0.32:8080");
  });
  it("needs a usable IPv4 address", () => {
    expect(foundNodeFromService(svc({ ipv4Addresses: [] }))).toBeNull();
    expect(foundNodeFromService(svc({ ipv4Addresses: ["169.254.1.2"] }))).toBeNull();
    expect(foundNodeFromService(svc({ ipv4Addresses: ["169.254.1.2", "192.168.1.20"] }))?.host).toBe("192.168.1.20");
    expect(foundNodeFromService(null)).toBeNull();
  });
  it("works without TXT record", () => {
    expect(foundNodeFromService(svc({ txtRecord: undefined }))?.call).toBe("");
  });
});

describe("savedNodeFor", () => {
  const found = { host: "10.0.0.32", call: "OE1KFR-7", fw: "4.40a", hw: "HELTEC_V3", name: "OE1KFR-7" };
  it("matches by address", () => {
    expect(savedNodeFor([{ host: "10.0.0.32", call: "" }], found)?.host).toBe("10.0.0.32");
  });
  it("matches by callsign when the address differs", () => {
    expect(savedNodeFor([{ host: "oe1kfr-7.local", call: "oe1kfr-7" }], found)?.host).toBe("oe1kfr-7.local");
  });
  it("finds nothing for a new node", () => {
    expect(savedNodeFor([{ host: "10.0.0.106", call: "OE1KFR-1" }], found)).toBeUndefined();
    expect(savedNodeFor([{ host: "10.0.0.106", call: "" }], { ...found, call: "" })).toBeUndefined();
  });
});
