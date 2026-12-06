// Finds MeshCom nodes on the LAN over mDNS. ESP32 nodes with AppLink on announce _meshcom._tcp on the AppLink
// port with the TXT keys call, fw and hw (firmware applinkMdnsRefresh). RAK4631 nodes announce nothing: they are
// entered by address. Uses the capacitor-zeroconf plugin (iOS NetServiceBrowser, Android JmDNS).

import { Capacitor } from "@capacitor/core";
// types only: the plugin itself is loaded on native platforms only (its web part rejects a promise at load time)
import type { ZeroConfService, ZeroConfWatchResult } from "capacitor-zeroconf";
import { APPLINK_PORT } from "./AppLinkProtocol";

export const MESHCOM_MDNS_TYPE = "_meshcom._tcp.";
export const MESHCOM_MDNS_DOMAIN = "local.";

export interface FoundLanNode {
  // what the LAN card connects to: the IPv4 address, with the port if it is not the AppLink default
  host: string;
  call: string;
  fw: string;
  hw: string;
  // mDNS instance name, the key while the search runs
  name: string;
}

const usableIpv4 = (ip: string): boolean => /^\d{1,3}(\.\d{1,3}){3}$/.test(ip) && ip !== "0.0.0.0" && !ip.startsWith("169.254.");

// a resolved service -> node; null while the service has no usable IPv4 address yet
export const foundNodeFromService = (s: ZeroConfService | undefined | null): FoundLanNode | null => {
  if (!s || !s.name) return null;
  const ip = (s.ipv4Addresses ?? []).find(usableIpv4);
  if (!ip) return null;
  const txt = s.txtRecord ?? {};
  const port = s.port && s.port !== APPLINK_PORT ? ":" + s.port : "";
  return {
    host: ip + port,
    call: txt.call ?? "",
    fw: txt.fw ?? "",
    hw: txt.hw ?? "",
    name: s.name,
  };
};

// the saved node a found one is: same address, or same callsign (a node saved by hostname, or with a new IP)
export const savedNodeFor = <T extends { host: string; call: string }>(saved: T[], f: FoundLanNode): T | undefined =>
  saved.find((n) => n.host === f.host) ??
  (f.call ? saved.find((n) => n.call !== "" && n.call.toUpperCase() === f.call.toUpperCase()) : undefined);

export const lanDiscoverySupported = (): boolean => Capacitor.isNativePlatform();

// Searches until stop() is called. onFound gets every resolved node (again when it changes), onLost a removed one.
export const startLanDiscovery = async (
  onFound: (n: FoundLanNode) => void,
  onLost: (name: string) => void,
  onLog?: (s: string) => void,
): Promise<() => Promise<void>> => {
  const { ZeroConf } = await import("capacitor-zeroconf");
  const req = { type: MESHCOM_MDNS_TYPE, domain: MESHCOM_MDNS_DOMAIN };
  await ZeroConf.watch(req, (ev: ZeroConfWatchResult) => {
    // Android sends an empty first answer when the watch starts
    if (!ev || !ev.action) return;
    if (ev.action === "removed") {
      if (ev.service?.name) onLost(ev.service.name);
      return;
    }
    const n = foundNodeFromService(ev.service);
    if (n) onFound(n);
    else onLog?.("mDNS " + ev.action + " " + (ev.service?.name ?? "?") + " without IPv4 address");
  });
  return async () => {
    try {
      await ZeroConf.unwatch(req);
      // Android keeps its browser after unwatch, and a later watch then adds no listener: the next search finds
      // nothing. close() drops it, so every search starts fresh. iOS has no close and needs none.
      if (Capacitor.getPlatform() === "android") await ZeroConf.close();
    } catch (e) {
      onLog?.("mDNS stop failed: " + e);
    }
  };
};
