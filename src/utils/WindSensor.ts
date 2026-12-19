// Anemometer pin of the node (--windpin). The firmware takes 0..48 (0 = none) and additionally refuses
// pins its board uses for something else.

import { parsePin } from "./PinInput";

export const WIND_PIN_MAX = 48;

// pin as typed, null for anything that is not a whole number in range
export const parseWindPin = (text: string): number | null => parsePin(text, WIND_PIN_MAX);

// --windcal: km/h per Hz, the firmware takes 0.1 .. 100 (command_functions.cpp, "windcal")
export const WIND_CAL_MIN = 0.1;
export const WIND_CAL_MAX = 100;
