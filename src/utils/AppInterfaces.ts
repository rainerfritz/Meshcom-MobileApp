// summary of our Interfaces

// message interface
export interface MsgType {
    timestamp:number,
    msgNr:number,
    msgTime:string,
    fromCall:string,
    toCall:string,
    msgTXT:string,
    via:string,
    ack:number,
    ackCall:string,
    isDM:number,
    isGrpMsg:number,
    grpNum:number,
    notify:number
}

// position interface
export interface PosType {
    timestamp:number,
    callSign:string,
    lat:number,
    lon:number,
    alt:number,
    bat:string,
    hw:string,
    pressure:number,
    temperature:number,
    humidity:number,
    qnh:number,
    comment: string,
    // node name, split from the APRS comment tail by the last `#` (§1.8 of
    // the wire-format doc); persisted in the Positions `name` column.
    name?: string,
    temp_2:number,
    co2:number,
    alt_press:number,
    gas_res:number,
    neighbour_count:number,
    groups:string,
    symbol_table: string,
    symbol: string,
    din?: string,
    vbus?: number,
    vcurrent?: number
}

// config interface
export interface ConfType {
    callSign:string,
    lat:number,
    lon:number,
    alt:number,
    wifi_ssid:string,
    aprs_pri_sec:string,
    aprs_symbol:string,
    gps_on:boolean,
    bme_on:boolean,
    bmp_on:boolean,
    gw_on:boolean,
    display_off:boolean,
    button_on:boolean,
    track_on:boolean,
    bat_volt:number,
    bat_perc:number,
    hw:string,
    mod:string,
    fw_ver:string,
    tx_pwr:number,
    frequency:number,
    comment: string,
    onewire_on:boolean,
    onewire_pin:number,
    lps33_on:boolean,
    mesh_on:boolean,
    bme680_on:boolean,
    mcu811_on:boolean,
    node_utc_offset:number
}

// Mheard Interface
export interface MheardType {
    mh_timestamp:number,
    mh_nodecall:string,
    mh_callSign:string,
    mh_date:string,
    mh_time:string,
    mh_rssi:number,
    mh_hw:string,
    mh_snr:number,
    mh_distance:number,
    mh_pl: number,
    mh_mesh: number,
    mh_ncnt:number,
    mh_hm:number,       // SNR in dB with which the station heard us, MH_NA if the node did not send it
    mh_gw:number,       // 1 = station is a gateway
    mh_role:string,     // 'S' super node, 'N' needed, 'R' redundant, "" = unknown
    mh_ex:number,
    mh_nb:number
}

// "not available" marker for numeric Mheard values the node did not send (RSSI, SNR, HM).
// 0 is a valid dBm / dB value, so it can not be the default.
export const MH_NA = -999;

// gpsdata interface
// DG{"TYP":"G","LAT":48.23804855,"LON":16.31670952,"ALT":244,"SAT":0,"SFIX":false,"HDOP":0,"RATE":1200,"NEXT":1195,"DIST":0,"DIRn":0,"DIRo":0,"DATE":"2024-01-27 12:10:22"}
export interface GpsData {
    TYP: string,
    LAT: number,
    LON: number,
    ALT: number,
    SAT: number,
    SFIX: boolean,
    HDOP: number,
    RATE: number,
    NEXT: number,
    DIST: number,
    DIRn: number,
    DIRo: number,
    DATE: string
}

// wx sensor data interface
/**
 * wdoc["TYP"] = "W";
            wdoc["TEMP"] = meshcom_settings.node_temp;
            wdoc["TOFFI"] = meshcom_settings.node_tempi_off;
            wdoc["TOUT"] = meshcom_settings.node_temp2;
            wdoc["TOFFO"] = meshcom_settings.node_tempo_off;
            wdoc["HUM"] = meshcom_settings.node_hum;
            wdoc["PRES"] = meshcom_settings.node_press;
            wdoc["QNH"] = meshcom_settings.node_press_asl;
            wdoc["ALT"] = meshcom_settings.node_press_alt;
            wdoc["GAS"] = meshcom_settings.node_gas_res;
            wdoc["CO2"] = meshcom_settings.node_co2;
            wdoc["VBUS"] = meshcom_settings.node_vbus;
            wdoc["VSHUNT"] = meshcom_settings.node_vshunt;
            wdoc["VAMP"] = meshcom_settings.node_vcurrent;
            wdoc["VPOW"] = meshcom_settings.node_vpower;
 */
export interface WxData {
    TYP: string,
    TEMP: number,
    TOFFI: number,
    TOUT: number,
    TOFFO: number,
    HUM: number,
    PRES: number,
    QNH: number,
    ALT: number,
    GAS: number,
    CO2: number,
    VBUS: number,
    VSHUNT: number,
    VAMP: number,
    VPOW: number,
    // live values, only while the sensor is on and has a sample (fw 4.41a): absent = no value
    UVI?: number,   // UV index mean (LTR390, --uv on)
    WSPD?: number,  // wind speed mean in km/h (--wind on)
    WGST?: number,  // wind gust in km/h (--wind on)
    // validity bit masks of newer firmware, see utils/SensorValid.ts. Absent on older firmware
    VOK?: number,
    VBAD?: number
}


// info msg interface
/**
 * idoc["TYP"] = "I";
            idoc["FWVER"] = fwver;
            idoc["CALL"] = meshcom_settings.node_call;
            idoc["ID"] = _GW_ID;
            idoc["HWID"] = BOARD_HARDWARE;
            idoc["MAXV"] = meshcom_settings.node_maxv;
            idoc["ATXT"] = meshcom_settings.node_atxt;
            idoc["BLE"] = (bBLElong ? "long" : "short");
            idoc["BATP"] = global_proz;
            idoc["BATV"] = global_batt/1000.0;
            idoc["GCB0"] = meshcom_settings.node_gcb[0];
            idoc["GCB1"] = meshcom_settings.node_gcb[1];
            idoc["GCB2"] = meshcom_settings.node_gcb[2];
            idoc["GCB3"] = meshcom_settings.node_gcb[3];
            idoc["GCB4"] = meshcom_settings.node_gcb[4];
            idoc["GCB5"] = meshcom_settings.node_gcb[5];
            idoc["CTRY"] = ctrycode;
            idoc["BOOST"] = bBOOSTEDGAIN;
            idoc["BPIN"] = meshcom_settings.bt_code;

 */
export interface InfoData {
    TYP: string,
    FWVER: string,
    CALL: string,
    ID: string,
    HWID: number,
    MAXV: number,
    BLE: string,
    BATP: number,
    BATV: number,
    "GCB0": number,
    "GCB1": number,
    "GCB2": number,
    "GCB3": number,
    "GCB4": number,
    "GCB5": number,
    "CTRY": string,
    BOOST: boolean,
    BPIN: number
}

// Node Info S1 interface (second info json)
/**
 * idoc1["TYP"] = "IS1";
            idoc1["BDATE"] = bdate;     // build date "YYYYMMDD-HHMMSS"
 */
export interface InfoDataS1 {
    TYP: string,
    BDATE: string
}

// Node Info S2 interface (third info json, battery charge state)
/**
 * idoc2["TYP"] = "IS2";
 * idoc2["CHG"] = "no battery" | "charging" | "full" | "discharging";
 * idoc2["CHGMA"] = signed mA, + into the battery, - out of it
 * Only sent by boards with a PMU that knows the state (T-Beam variants). CHGMA is missing where the PMU
 * has no current measurement (T-Beam Supreme, AXP2101) or the read failed.
 */
export interface InfoDataS2 {
    TYP: string,
    CHG: string,
    CHGMA?: number
}


// sensor settings interface
/**
 * sensdoc["TYP"] = "SE";
        sensdoc["BME"] = bBMEON;
        sensdoc["BMP"] = bBMPON;
        sensdoc["BMP3"] = bBMP3ON;
        sensdoc["BMP3F"] = bmp3_found;
        sensdoc["AHT"] = bAHT20ON;
        sensdoc["AHTF"] = aht20_found;
        sensdoc["BMXF"] = bmx_found;
        sensdoc["680"] = bBME680ON;
        sensdoc["680F"] = bme680_found;
        sensdoc["811"] = bMCU811ON;
        sensdoc["811F"] = mcu811_found;
        sensdoc["SS"] = bSOFTSERON;
        sensdoc["LPS33"] = bLPS33;
        sensdoc["OW"] = bONEWIRE;
        sensdoc["OWPIN"] = meshcom_settings.node_owgpio;
        sensdoc["OWF"] = one_found;
        sensdoc["USERPIN"] = ibt;
        sensdoc["INA"] = bINA226ON;
        sensdoc["INAF"] = ina226_found;
 */
export interface SensorSettings {
    TYP: string,
    BME: boolean,
    BMP: boolean,
    BMP3: boolean,
    BMP3F: boolean,
    AHT: boolean,
    AHTF: boolean,
    BMXF: boolean,
    "680": boolean,
    "680F": boolean,
    "811": boolean,
    "811F": boolean,
    SS: boolean,
    LPS33: boolean,
    OW: boolean,
    OWPIN: number,
    OWF: boolean,
    USERPIN: number
}


// sensor settings additional interface
/**
 *         sensdoc1["TYP"] = "S1";
        sensdoc1["INA226"] = ina226_found;
        sensdoc1["SHUNT"] = meshcom_settings.node_shunt;
        sensdoc1["IMAX"] = meshcom_settings.node_imax;
        sensdoc1["SAMP"] = meshcom_settings.node_isamp;
        sensdoc1["SHT"] = bSHT21ON;
        sensdoc1["SHTF"] = sht21_found;
        sensdoc1["226"] = bINA226ON;
        sensdoc1["226F"] = ina226_found;
 */
export interface SensorSettingsS1 {
    TYP: string,
    INA226: boolean,
    SHUNT: number,
    IMAX: number,
    SAMP: number,
    SHT: boolean,
    SHTF: boolean,
    "226": boolean,
    "226F": boolean,
    // UV sensor (LTR390) and anemometer, only ESP32 nodes send these keys (also without a sensor attached)
    UV?: boolean,    // --uv on/off
    UVF?: boolean,   // UV sensor found
    WIND?: boolean,  // --wind on/off
    WINDP?: number,  // GPIO of the anemometer (--windpin), 0 = none
    WINDC?: number,  // anemometer calibration in km/h per Hz (--windcal), fw 4.41a
    // INA226 values in the position beacon (--ina226 tx), only builds with the INA226, fw 4.41a
    "226TX"?: boolean
}

// wifi settings interface
/**
 * swdoc["TYP"] = "SW";
 * swdoc["SSID"] = cBLEName;
    swdoc["IP"] = meshcom_settings.node_ip;
    swdoc["GW"] = meshcom_settings.node_gw;     // IP GW Address
    swdoc["AP"] = bWIFIAP;
    swdoc["DNS"] = meshcom_settings.node_dns;
    swdoc["SUB"] = meshcom_settings.node_subnet;

 */
export interface WifiSettings {
    TYP: string,
    SSID: string,
    IP: string,
    GW: string,
    AP: boolean,
    DNS: string,
    SUB: string,
    // AppLink (fw 4.40a+, boards with AppLink): AppLink on, node password set. Missing on older firmware
    AL?: number,
    ALPW?: number
}

// wifi settings 2nd interface
/**
 * swdoc2["TYP"] = "S2";
        swdoc2["OWNIP"] = meshcom_settings.node_ownip;
        swdoc2["OWNGW"] = meshcom_settings.node_owngw;
        swdoc2["OWNMS"] = meshcom_settings.node_ownms;
        swdoc2["OWNDNS"] = meshcom_settings.node_owndns;
        swdoc2["OWNNTP"] = meshcom_settings.node_ownntp;
        swdoc2["EUDP"] = bEXTUDP;
        swdoc2["EUDPIP"] = meshcom_settings.node_extern;
        swdoc2["TXPOW"] = meshcom_settings.node_wifi_power;
 */
export interface WifiSettings2 {
    TYP: string,
    OWNIP: string,
    OWNGW: string,
    OWNMS: string,
    OWNDNS: string,
    OWNNTP: string,
    EUDP: boolean,
    EUDPIP: string,
    TXPOW: number
}

// Node Settings interface
/**
 * nsetdoc["TYP"] = "SN";
    nsetdoc["GW"] = bGATEWAY;
    nsetdoc["WS"] = bWEBSERVER;
    nsetdoc["DISP"] =  bDisplayOff;
    nsetdoc["BTN"] = bButtonCheck;
    nsetdoc["MSH"] = bMESH;
    nsetdoc["GPS"] = bGPSON;
    nsetdoc["TRACK"] = bDisplayTrack;
    nsetdoc["UTCOF"] = meshcom_settings.node_utcoff;
    nsetdoc["TXP"] = meshcom_settings.node_power;
    nsetdoc["MQRG"] = node_qrg;
    nsetdoc["MSF"] = meshcom_settings.node_sf;
    nsetdoc["MCR"] = meshcom_settings.node_cr;
    nsetdoc["MBW"] = meshcom_settings.node_bw;
    nsetdoc["GWNPOS"] = bGATEWAY_NOPOS;
    nsetdoc["NOALL"] = bNoMSGtoALL;
    nsetdoc["GWS"] = meshcom_settings.node_gwsrv;
 * nsetdoc["NOPMOTHER"], ["BLED"], ["CHGLED"] (newer firmware). BLED / CHGLED are left out if that LED is not fitted.
 */
export interface NodeSettings {
    TYP: string,
    GW: boolean,
    WS: boolean,
    DISP: boolean,
    BTN: boolean,
    MSH: boolean,
    GPS: boolean,
    TRACK: boolean,
    UTCOF: number,
    TXP: number,
    MQRG: number,
    MSF: number,
    MCR: number,
    MBW: number,
    GWNPOS: boolean,
    NOALL: boolean,
    GWS: string,
    NOPMOTHER?: boolean, // no foreign direct messages to the EXTUDP peer, missing = firmware without this setting
    BLED?: boolean,      // board LED on, missing = no board LED
    CHGLED?: boolean     // true = charge LED follows charging, false = dark, missing = no charge LED
}

// Node Settings additional interface
/**
 * nsetdoc1["TYP"] = "SN1";
    nsetdoc1["VIA"] = bVIA;
    nsetdoc1["VIACALL"] = meshcom_settings.node_via;
    nsetdoc1["WSPWD"] = meshcom_settings.node_webpwd;
    nsetdoc1["ASYM"] = bGPSAutosymbol;
 * nsetdoc1["TZ"] = meshcom_settings.node_tz;
 * nsetdoc1["MHOP"], ["MTU"], ["VOLT"], ["NCON"], ["KISS"] (newer firmware), ["BLEDS"], ["BEEP"] (also in SN2)
 * WSPWD and ASYM moved from SN to SN1, missing with older firmware. TZ only with newer firmware (--settz)
 */
export interface NodeSettingsS1 {
    TYP: string,
    VIA: boolean,
    VIACALL: string,
    WSPWD?: string,
    ASYM?: boolean,
    TZ?: string,    // POSIX time zone rule, "" = no rule (fixed UTC offset), missing = firmware without time zone support
    MHOP?: number,  // text hop limit (--maxhop)
    MTU?: number,   // network MTU (--mtu)
    VOLT?: boolean, // true = display shows the battery voltage, false = percent
    NCON?: boolean, // net console on, missing = not in the firmware build
    KISS?: number,  // KISS/TCP bit mask: 1 on, 2 TX, 4 RxMeta, 8 Auth, missing = not in the firmware build
    MWAKE?: boolean, // a message wakes a display that is switched off (--msgwake), missing = older firmware
    LEDNF?: string, // LEDs not fitted, e.g. "CHGLED". Not used, SN leaves out BLED / CHGLED for them anyway
    BLEDS?: boolean, // board LED mode while BLED is on: true = steady, false = flash, missing = unknown / no board LED
    BEEP?: boolean, // beeper on (--beep on/off), missing = board without beeper
    POSPRE?: number // position precision, enum of --posprec (utils/PosPrecision.ts), only from SN2 (fw 4.41a)
}

// Third node settings json (fw 4.41a). Repeats keys of SN and SN1 that may be dropped there when SN / SN1
// run into the BLE size limit, and carries BEEP for all boards with a beeper. Sent right after SN1.
// {"TYP":"SN2","GWS":"","BLED":true,"CHGLED":true,"BLEDS":false,"NCON":false,"KISS":0,"BEEP":false}
// Every key is optional: a key is missing if the board or build does not have the feature.
export interface NodeSettingsS2 {
    TYP: string,
    GWS?: string,
    BLED?: boolean,
    CHGLED?: boolean,
    BLEDS?: boolean,
    LEDNF?: string,
    NCON?: boolean,
    KISS?: number,
    BEEP?: boolean,
    POSPRE?: number // position precision (--posprec), enum, 0 = exact
}

// APRS Settings interface 
/**
 * aprsdoc["TYP"] = "SA";
    aprsdoc["ATXT"] = meshcom_settings.node_atxt;
    aprsdoc["SYMID"] = symid;
    aprsdoc["SYMCD"] = symcd;
    aprsdoc["NAME"] = meshcom_settings.node_name;
 */
export interface AprsSettings {
    TYP: string,
    ATXT: string,
    SYMID: string,
    SYMCD: string,
    NAME: string
}

// Mheard interface
// {"TYP":"MH","CALL":"OE1MOJ-1","DATE":"2026-04-28","TIME":"19:47:06","PLT":58,"HW":3,"MOD":136,"RSSI":-91,"SNR":-1,"DIST":1.8,"PL":3,"MESH":1,"NCNT":7,
//  "AGE":2,"HM":-3,"ROLE":"N","EX":1,"NB":4,"GW":0,"VIA":0}
// Newer firmware omits what it does not know: PLT, MOD, RSSI, PL, MESH (direct station without detail slot),
// SNR and HM (unknown), ROLE (not direct). Older firmware sends none of the last 7 fields.
export interface Mheard {
    TYP: string,
    CALL: string,
    DATE: string,
    TIME: string,
    PLT?: number,
    HW: number,
    MOD?: number,
    RSSI?: number,
    SNR?: number,
    DIST?: number,
    PL?: number,
    MESH?: number,
    NCNT?: number,
    AGE?: number,
    HM?: number,
    ROLE?: string,
    EX?: number,
    NB?: number,
    GW?: number,
    VIA?: number
}

// Config sent from Node Finish message
// {"TYP":"CONFFIN"}
export interface Conf {
    TYP: string
}

// Chat filter settings interface
export interface ChatFilterSettingsType {
    chat_filter_dm_grp: number,
    chat_filter_dm: number,
    chat_filter_grp: number,
    chat_filter_grp_num1: number,
    chat_filter_grp_num2: number,
    chat_filter_grp_num3: number,
    chat_filter_call_sign: string
}
// a node the app reached over the LAN (AppLink), stored in the LanNodes table
export interface LanNode {
    host: string,       // address (IP)
    call: string,       // callsign from the login challenge, "" if not known
    password: string,   // node password (--passwd)
    lastSeen: number    // last successful login, ms epoch
}
