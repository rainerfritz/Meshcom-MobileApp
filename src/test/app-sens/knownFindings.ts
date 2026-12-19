// Known findings of the replay, per golden file name. Entry = "VERDICT|quantity|cause" (group key of the summary).
// A finding outside this list fails the test (new problem); an entry that no longer occurs fails it too (remove it
// after the app fix). Keep it empty for a file that must be clean.
export const KNOWN_FINDINGS: Record<string, string[]> = {
  "seed.jsonl": [
    "HIDDEN|qnh|valid value hidden",
    "HIDDEN|tout|real zero hidden",
    "STALE|alt_press|old value shown for invalid",
    "STALE|hum|old value shown for invalid",
    "STALE|press|old value shown for invalid",
    "STALE|qnh|old value shown for invalid",
    "STALE|temp|old value shown for invalid",
  ],
};

// Settings page (settings.test.tsx). Key = "<golden file>|<run>", entry = "VERDICT|control|cause". Same rule as above.
export const KNOWN_SETTINGS_FINDINGS: Record<string, string[]> = {
  "commands|coverage": [
    "UNSUPPORTED|--dht|no control in the app",
    "UNSUPPORTED|--ina226 off|no control in the app",
    "UNSUPPORTED|--ina226 on|no control in the app",
    "UNSUPPORTED|--ina226 tx off|no control in the app",
    "UNSUPPORTED|--ina226 tx on|no control in the app",
    "UNSUPPORTED|--uvtag off|no control in the app",
    "UNSUPPORTED|--uvtag on|no control in the app",
  ],
  "commands|inputs": [
  ],
  "seed.jsonl|buttons": [
    "APP_BLOCKS_ALLOWED|BMP280|app sends nothing, firmware would take --bmp on",
    "APP_BLOCKS_ALLOWED|BMP390|app sends nothing, firmware would take --390 on",
    "APP_BLOCKS_ALLOWED|LPS33|app sends nothing, firmware would take --lps33 on",
  ],
  "seed.jsonl|live": [
  ],
  "seed.jsonl|static": [
  ],
  "settings-subset.jsonl|buttons": [
    "APP_BLOCKS_ALLOWED|BME280|app sends nothing, firmware would take --bme on",
    "APP_BLOCKS_ALLOWED|BME680|app sends nothing, firmware would take --680 on",
    "APP_BLOCKS_ALLOWED|BMP280|app sends nothing, firmware would take --bmp on",
    "APP_BLOCKS_ALLOWED|BMP390|app sends nothing, firmware would take --390 on",
    "APP_BLOCKS_ALLOWED|LPS33|app sends nothing, firmware would take --lps33 on",
  ],
  "settings-subset.jsonl|live": [
  ],
  "settings-subset.jsonl|static": [
  ],
};
