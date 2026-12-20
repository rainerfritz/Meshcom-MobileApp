// Config burst JSONs from the node ({"TYP":"W",...} etc.) are written into stores and read by the pages
// without checks. A firmware build that leaves out a field (e.g. QNH) then crashes the page that reads it
// (white screen). normalizeNodeJson puts the store default in for every field that is missing, null or of
// the wrong type, so the app always sees complete objects. Fields the app does not know stay as they are.

import { defaultGpsData } from "../store/GpsData";
import { defaultWxData } from "../store/WxData";
import { defaultInfoData } from "../store/NodeInfoStore";
import { defaultInfoDataS1 } from "../store/NodeInfoStoreS1";
import { defaultInfoDataS2 } from "../store/NodeInfoStoreS2";
import { defaultSensorSettings } from "../store/SensorSettings";
import { defaultSensorSettingsS1 } from "../store/SensorSettingsS1";
import { defaultWifiSettings } from "../store/WifiSettings";
import { defaultWifiSettings2 } from "../store/WiFiSettings2";
import { defaultNodeSettings } from "../store/NodeSettingsStore";
import { defaultNodeSettingsS1 } from "../store/NodeSettingsStoreS1";
import { defaultAprsSettings } from "../store/AprSettingsStore";

type JsonObj = Record<string, unknown>;

// defaults per TYP. Types not listed here (MH, SN2, AL, CONFFIN) have their own handling
const DEFAULTS: Record<string, object> = {
    G: defaultGpsData,
    W: defaultWxData,
    I: defaultInfoData,
    IS1: defaultInfoDataS1,
    IS2: defaultInfoDataS2,
    SE: defaultSensorSettings,
    S1: defaultSensorSettingsS1,
    SW: defaultWifiSettings,
    S2: defaultWifiSettings2,
    SN: defaultNodeSettings,
    SN1: defaultNodeSettingsS1,
    SA: defaultAprsSettings,
};

// Keys of a part the node has only in some builds (S1: INA226). The part is judged by its marker key: a node that
// does not send the marker has no such part, so its keys are not filled with defaults (the Settings page offers the
// INA226 section by the presence of the key). A node that sends the marker gets the usual defaults for a missing key.
const OPTIONAL_PARTS: Record<string, { marker: string, keys: string[] }> = {
    S1: { marker: "226F", keys: ["226", "INA226", "SHUNT", "IMAX", "SAMP", "226F"] },
};

export interface NormalizedJson {
    data: JsonObj,
    fixed: string[]     // fields that got their default, for the log
}

// value of a field as the type of its default wants it, undefined = not usable
const coerce = (value: unknown, def: unknown): unknown => {
    if (value === undefined || value === null) return undefined;
    switch (typeof def) {
        case "number": {
            if (typeof value === "number") return isFinite(value) ? value : undefined;
            if (typeof value === "string" && value.trim() !== "") {
                const n = Number(value);
                return isFinite(n) ? n : undefined;
            }
            if (typeof value === "boolean") return value ? 1 : 0;
            return undefined;
        }
        case "string":
            if (typeof value === "string") return value;
            if (typeof value === "number" || typeof value === "boolean") return String(value);
            return undefined;
        case "boolean":
            if (typeof value === "boolean") return value;
            if (typeof value === "number") return value !== 0;
            if (value === "true") return true;
            if (value === "false") return false;
            return undefined;
        default:
            return value;
    }
};

export const normalizeNodeJson = (json: JsonObj): NormalizedJson => {
    const typ = typeof json.TYP === "string" ? json.TYP : "";
    const defaults = DEFAULTS[typ] as JsonObj | undefined;
    if (!defaults) return { data: json, fixed: [] };

    const data: JsonObj = { ...json };
    const fixed: string[] = [];
    const part = OPTIONAL_PARTS[typ];
    const skip = part !== undefined && !(part.marker in json) ? part.keys : [];
    for (const key of Object.keys(defaults)) {
        if (key === "TYP" || skip.includes(key)) continue;
        const def = defaults[key];
        const val = coerce(json[key], def);
        if (val === undefined) {
            data[key] = def;
            fixed.push(key + (key in json ? "=" + JSON.stringify(json[key]) : " missing"));
        } else {
            data[key] = val;
        }
    }
    return { data, fixed };
};
