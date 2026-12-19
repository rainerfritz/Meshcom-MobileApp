import { WxData } from "./AppInterfaces";

// Live values of the W register that the node sends only while the sensor is on and has a sample (fw 4.41a):
// UVI (UV index), WSPD (wind speed) and WGST (wind gust). A missing key means "no value", so only the keys
// that are there become rows.
export interface WxLiveRow {
  label: string;
  value: string;
}

const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);

export const wxLiveRows = (wx: Partial<WxData>): WxLiveRow[] => {
  const rows: WxLiveRow[] = [];
  const uvi = num(wx.UVI);
  if (uvi !== null) rows.push({ label: "UV Index", value: uvi.toFixed(1) });
  const wspd = num(wx.WSPD);
  if (wspd !== null) rows.push({ label: "Wind", value: wspd.toFixed(1) + " km/h" });
  const wgst = num(wx.WGST);
  if (wgst !== null) rows.push({ label: "Gust", value: wgst.toFixed(1) + " km/h" });
  return rows;
};
