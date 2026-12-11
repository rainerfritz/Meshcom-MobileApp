import { isNrf52 } from "../store/HwTable";
// WiFi TX power of the node (S2 register TXPOW, command --wifitxpower), ESP32 boards only.

// The node takes whole dBm from 2 to 20. The ESP32 radio only has the steps below, a value in between
// is rounded down to the next step. "dbm" is sent to the node, "label" is the power the radio really uses.
export const WIFI_TXPOWER_OPTIONS: { dbm: number, label: string }[] = [
  { dbm: 2, label: "2 dBm" },
  { dbm: 5, label: "5 dBm" },
  { dbm: 7, label: "7 dBm" },
  { dbm: 9, label: "8.5 dBm" },
  { dbm: 11, label: "11 dBm" },
  { dbm: 13, label: "13 dBm" },
  { dbm: 14, label: "14 dBm" },
  { dbm: 15, label: "15 dBm" },
  { dbm: 17, label: "16.5 dBm" },
  { dbm: 18, label: "18 dBm" },
  { dbm: 20, label: "20 dBm" },
];

// the nrf52 boards (RAK4631, T-ECHO, Heltec T114, FakeTec V4) have no WiFi
export const hasWifi = (hwid: number): boolean => !isNrf52(hwid);

// Menu entry for the TXPOW of the node. Undefined if the value is outside of 2..20 dBm: a node which
// was never set reports the firmware default 60.
export const wifiTxPowerOption = (txpow: number | undefined): number | undefined => {
  if (txpow === undefined || txpow < 2 || txpow > 20) return undefined;
  return [...WIFI_TXPOWER_OPTIONS].reverse().find((o) => o.dbm <= txpow)?.dbm;
};

export const wifiTxPowerCmd = (dbm: number): string => "--wifitxpower " + dbm;
