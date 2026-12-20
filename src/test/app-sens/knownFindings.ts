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
  // What the node itself cannot tell, so the app cannot either: a DS18B20 that reports 85.0, an INA226 beyond its range, a
  // sensor without a "found" flag (OneWire, wind, LPS33: the chip says on or missing, the row says "sensor not responding"),
  // and an INA226 that the node switches on or off by itself at boot.
  "node-esp32.jsonl": [
    "CHIP_MISMATCH|chip|sens missing -> chip off",
    "CHIP_MISMATCH|chip|sens missing -> chip on",
    "CHIP_MISMATCH|chip|sens off -> chip on",
    "STALE|current|old value shown for invalid",
    "STALE|power|old value shown for invalid",
    "STALE|tout|old value shown for invalid",
    "STALE|vbus|old value shown for invalid",
    "STALE|vshunt|old value shown for invalid",
  ],
  "node-nrf52.jsonl": [
    "CHIP_MISMATCH|chip|sens missing -> chip off",
    "CHIP_MISMATCH|chip|sens missing -> chip on",
    "CHIP_MISMATCH|chip|sens off -> chip on",
    "CHIP_MISMATCH|chip|sens zero -> chip missing",
    "STALE|current|old value shown for invalid",
    "STALE|power|old value shown for invalid",
    "STALE|tout|old value shown for invalid",
    "STALE|vbus|old value shown for invalid",
    "STALE|vshunt|old value shown for invalid",
  ],
  // The full recordings of the firmware repository (APP_SENS_GOLDEN)
  "esp32.jsonl": [
    "CHIP_MISMATCH|chip|sens missing -> chip off",
    "CHIP_MISMATCH|chip|sens missing -> chip on",
    "CHIP_MISMATCH|chip|sens nan -> chip missing",
    "CHIP_MISMATCH|chip|sens off -> chip on",
    "STALE|current|old value shown for invalid",
    "STALE|power|old value shown for invalid",
    "STALE|tout|old value shown for invalid",
    "STALE|vbus|old value shown for invalid",
    "STALE|vshunt|old value shown for invalid",
  ],
  "nrf52.jsonl": [
    "CHIP_MISMATCH|chip|sens missing -> chip off",
    "CHIP_MISMATCH|chip|sens missing -> chip on",
    "CHIP_MISMATCH|chip|sens nan -> chip missing",
    "CHIP_MISMATCH|chip|sens off -> chip on",
    "CHIP_MISMATCH|chip|sens zero -> chip missing",
    "STALE|current|old value shown for invalid",
    "STALE|power|old value shown for invalid",
    "STALE|tout|old value shown for invalid",
    "STALE|vbus|old value shown for invalid",
    "STALE|vshunt|old value shown for invalid",
  ],
  // Firmware before the QNH fix: it sends no validity, QNH is null
  "qnh_bug.jsonl": [
    "HIDDEN|qnh|valid value hidden",
    "STALE|alt_press|default 0 shown for invalid",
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
