// AppLink status the node reports over the phone protocol (contract v1.1 section 5):
//  - SW (config burst, --wifiset) carries "AL" (AppLink on) and "ALPW" (password set) as its last keys on boards with AppLink
//  - --applink, --applink on/off answer with {"TYP":"AL","ON":0|1,"IP":"..","PORT":8002,"PW":0|1,"SES":0|1}

export interface AlStatus {
  on: boolean;
  ip: string;
  port: number;
  pw: boolean;
  ses: boolean;
  // when the app got it (a new object per answer, so a waiting caller sees every answer)
  at: number;
}

const flag = (v: unknown): boolean => v === 1 || v === true;

// {"TYP":"AL",...} -> status; null if it is not a usable AL answer
export const parseAlJson = (o: Record<string, unknown>, now: number = Date.now()): AlStatus | null => {
  if (o.TYP !== "AL" || o.ON === undefined) return null;
  return {
    on: flag(o.ON),
    ip: typeof o.IP === "string" ? o.IP : "",
    port: typeof o.PORT === "number" ? o.PORT : 8002,
    pw: flag(o.PW),
    ses: flag(o.SES),
    at: now,
  };
};

const usableIp = (ip: string | undefined): boolean =>
  !!ip && /^\d{1,3}(\.\d{1,3}){3}$/.test(ip) && ip !== "0.0.0.0";

export interface OverLanPlan {
  // the node firmware has AppLink (SW carries AL)
  supported: boolean;
  // the node's address on the LAN, "" if it has none
  ip: string;
  // the node has no password yet: the app sets the one the user enters (--passwd)
  setPassword: boolean;
  // AppLink is off: the app turns it on (--applink on)
  enable: boolean;
}

// what "use this node over LAN" has to do, from the SW of a node connected over BLE
export const overLanPlan = (sw: { IP?: string, AL?: number, ALPW?: number } | null | undefined): OverLanPlan => {
  const supported = !!sw && sw.AL !== undefined;
  const ip = supported && usableIp(sw!.IP) ? sw!.IP! : "";
  return {
    supported,
    ip,
    setPassword: supported && sw!.ALPW !== 1,
    enable: supported && sw!.AL !== 1,
  };
};

// The node connected over Bluetooth was already used over the LAN: it is in the LAN list (same address, or same
// callsign) and a LAN link to it came up once (lastSeen set). Then "Use over LAN" is not offered again.
export const usedOverLan = (saved: { host: string, call: string, lastSeen: number }[], ip: string, call: string): boolean => {
  const c = call.trim().toUpperCase();
  return saved.some((n) => n.lastSeen > 0
    && ((ip !== "" && n.host === ip) || (c !== "" && c !== "XX" && n.call.toUpperCase() === c)));
};

// Show "Use over LAN" under the node connected over Bluetooth: for a node not used over the LAN yet, and also for
// one that was, when it is not ready for the LAN now (AppLink off or no password), so one tap fixes that.
export const showOverLanOffer = (plan: OverLanPlan, saved: { host: string, call: string, lastSeen: number }[],
  call: string): boolean =>
  plan.supported && (plan.enable || plan.setPassword || !usedOverLan(saved, plan.ip, call));
