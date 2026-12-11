/**
 * Hardware Table ID to HW Name
 * 
 * //Hardware Types

#define TLORA_V2 1
#define TLORA_V1 2
#define TLORA_V2_1_1p6 3
#define TBEAM 4
#define TBEAM_1268 5
#define TBEAM_0p7 6
#define T_ECHO 7
#define T_DECK 8
#define RAK4631 9
#define HELTEC_V2_1 10
#define HELTEC_V1 11
#define TBEAM_AXP2101 12
#define EBYTE_E22 39
#define T5_EPAPER 40
#define HELTEC_TRACKER 41
#define HELTEC_STICK_V3 42
#define HELTEC_V3 43
#define HELTEC_E290 44
#define TBEAM_1262 45
#define T_DECK_PLUS 46
#define TBEAM_SUPREME_L76K 47
#define ESP32_S3_EBYTE_E22 48
#define TLORA_PAGER 49
#define T_DECK_PRO 50
#define T_BEAM_1W 51
#define HELTEC_V4 52
#define T_ETH_ELITE_1262 53
#define HELTEC_T114 54
#define T3_S3_V13 55
#define T_CONNECT_PRO 56
#define HELTEC_WIRELESS_PAPER 57
#define HELTEC_E213 58
#define ESP32_LORAPRS_E22 59
#define ESP32_LORAPRS_RA01 60
#define T_WATCH_S3 61
#define FAKETEC_V4_HW 62
#define EBYTE_EORA_S3_HW 63
#define KFR_LR2012_V1_HW 64
 */


export const hwtable: {[key: number]: string} = {
    0:"Unknown",
    1:"TLORA V2",
    2:"TLORA V1",
    3:"TLORA V2.1.6",
    4:"TBEAM V1.1",
    5:"TBEAM V1.1 1268",
    6:"TBEAM V0.7",
    7:"T-ECHO",
    8:"T_DECK",
    9:"RAK4631",
    10:"HELTEC V2.1",
    11:"HELTEC V1",
    12:"TBEAM V1.2",
    39:"EBYTE E22",
    40:"T5 E-Paper",
    41:"HELTEC Tracker",
    42:"HELTEC Stick",
    43:"HELTEC V3",
    44:"HELTEC E290",
    45:"TBEAM V1.2 1262",
    46:"T-DECK+",
    47:"TBEAM Supreme",
    48:"EBYTE E22 S3",
    49:"TLORA Pager",
    50:"T-DECK Pro",
    51:"TBEAM 1W",
    52:"HELTEC V4",
    53:"T-ETH Elite",
    54:"HELTEC T114",
    55:"T3 S3 V1.3 1262",
    56:"T-CONNECT-PRO",
    57:"Heltec W-Paper",
    58:"HELTEC E213",
    59:"LORAPRS E22",
    60:"LORAPRS RA01",
    61:"T-WATCH S3",
    62:"FakeTec V4",
    63:"EBYTE EoRa-S3",
    64:"KFR-LR2012 V1"
}

// look up a hardware name by id, falling back to a labelled placeholder for
// unknown/unmapped ids (e.g. the gaps between 13..38) instead of `undefined`
export const hwName = (id: number): string => {
    return hwtable[id] ?? `Unknown (${id})`;
}

// nRF52 boards: no WiFi, no OTA update mode (T-ECHO, RAK4631, HELTEC T114, FakeTec V4)
export const NRF52_HWIDS = [7, 9, 54, 62];
export const isNrf52 = (hwid: number): boolean => NRF52_HWIDS.includes(hwid);
