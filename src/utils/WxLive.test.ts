import { describe, it, expect } from "vitest";
import { wxLiveRows } from "./WxLive";

describe("wxLiveRows", () => {
  it("has no rows when the node sends none of the live keys", () => {
    expect(wxLiveRows({ TYP: "W", TEMP: 20 })).toEqual([]);
  });

  it("shows UV index, wind and gust with one decimal", () => {
    expect(wxLiveRows({ UVI: 3, WSPD: 12.34, WGST: 20 })).toEqual([
      { label: "UV Index", value: "3.0" },
      { label: "Wind", value: "12.3 km/h" },
      { label: "Gust", value: "20.0 km/h" },
    ]);
  });

  it("shows 0 as a reading and only the keys that are there", () => {
    expect(wxLiveRows({ WSPD: 0 })).toEqual([{ label: "Wind", value: "0.0 km/h" }]);
  });

  it("skips values that are not numbers", () => {
    const bad = { UVI: null, WSPD: "5", WGST: NaN } as unknown as Parameters<typeof wxLiveRows>[0];
    expect(wxLiveRows(bad)).toEqual([]);
  });
});
