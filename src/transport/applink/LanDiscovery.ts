// Finds MeshCom nodes on the LAN over mDNS. ESP32 nodes announce _meshcom._tcp on the AppLink port with the TXT
// keys call, fw and hw (firmware applinkMdnsRefresh). Older firmware announces only with AppLink on; newer firmware
// (icssw-org PR 1399) announces whenever the node has a network and adds the TXT key "al" with the AppLink state.
// RAK4631 nodes announce nothing: they are entered by address. Uses the capacitor-zeroconf plugin (iOS NetServiceBrowser, Android JmDNS).

import { Capacitor } from "@capacitor/core";
// types only: the plugin itself is loaded on native platforms only (its web part rejects a promise at load time)
import type { ZeroConfService, ZeroConfWatchResult } from "capacitor-zeroconf";
import { APPLINK_PORT } from "./AppLinkProtocol";

export const MESHCOM_MDNS_TYPE = "_meshcom._tcp.";
export const MESHCOM_MDNS_DOMAIN = "local.";

// TXT "al": on = login possible, nopw = AppLink on without node password, off = AppLink off, down = AppLink on with
// password but its listener is not up. "" = no "al" key (older firmware, which announces only while AppLink is on).
// Any other text is a state from a later firmware, kept as it is.
export type AppLinkMdnsState = string;

// only "on", or no "al" at all (older firmware), accepts a login
export const alLoginPossible = (al: AppLinkMdnsState): boolean => al === "" || al === "on";

export interface FoundLanNode {
  // what the LAN card connects to: the IPv4 address, with the port if it is not the AppLink default
  host: string;
  call: string;
  fw: string;
  hw: string;
  // AppLink state from TXT "al", see AppLinkMdnsState
  al: AppLinkMdnsState;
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
    al: (txt.al ?? "").trim().toLowerCase(),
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
  // the search could not start or broke off (Android: e.g. the phone has no WiFi/Ethernet IPv4 address)
  onError?: (s: string) => void,
): Promise<() => Promise<void>> => {
  const { ZeroConf } = await import("capacitor-zeroconf");
  const req = { type: MESHCOM_MDNS_TYPE, domain: MESHCOM_MDNS_DOMAIN };
  // Capacitor calls a callback with (result, error); the plugin's type leaves the error out
  const cb = (ev: ZeroConfWatchResult | null, err?: { message?: string }) => {
    if (err) {
      onError?.(err.message ?? String(err));
      return;
    }
    // Android sends an empty first answer when the watch starts
    if (!ev || !ev.action) return;
    // Android (patched plugin): the addresses the search runs on, once the browser is up
    const started = ev as unknown as { action: string; addresses?: string[] };
    if (started.action === "started") {
      onLog?.("mDNS search on " + (started.addresses ?? []).join(", "));
      return;
    }
    if (ev.action === "removed") {
      if (ev.service?.name) onLost(ev.service.name);
      return;
    }
    const n = foundNodeFromService(ev.service);
    if (n) onFound(n);
    else onLog?.("mDNS " + ev.action + " " + (ev.service?.name ?? "?") + " without IPv4 address");
  };
  await ZeroConf.watch(req, cb as unknown as (ev: ZeroConfWatchResult) => void);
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
