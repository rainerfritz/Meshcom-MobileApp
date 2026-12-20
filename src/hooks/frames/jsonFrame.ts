// 0x44 data frame: Data Identifier Byte "D" followed by a JSON string. Parses, normalizes and dispatches on TYP.

import { normalizeNodeJson } from '../../utils/NodeJson';
import ConfigSyncWatchdog from '../../utils/ConfigSyncWatchdog';
import LogS from '../../utils/LogService';
import { MheardType } from '../../utils/AppInterfaces';
import { convBARRtoStr } from "./bytes";
import { FrameContext } from "./context";
import { JsonContext, JsonData } from "./jsonContext";
import { handleInfo, handleInfoS1, handleInfoS2, handleSensorSettings, handleWifiSettings, handleWifiSettings2, handleNodeSettings, handleNodeSettingsS1, handleNodeSettingsS2, handleSensorSettingsS1, handleAprsSettings } from "./jsonConfig";
import { handleGps, handleWx, handleMheard, handleConfFin, handleAppLink } from "./jsonData";

// Data Message from Node
/**
 * GPS Data
 * DG{"TYP":"G","LAT":48.23804855,"LON":16.31670952,"ALT":244,"SAT":0,"SFIX":false,"HDOP":0,"RATE":1200,"NEXT":1049,"DIST":0,
 * "DIRn":0,"DIRo":0,"DATE":"2024-01-28 19:50:21"}
 * 
 * WX Data
 * DW{"TYP":"W","TEMP":21.5437355,"TOUT":19.9375,"HUM":52.65787888,"PRES":1007.27002,"QNH":1036.137817,"ALT":49,"GAS":41.37799835,"CO2":0}
 * 
 * Info Data:
 * DI{"TYP":"I","FWVER":"C 4.29 d","CALL":"OE1KFR-2","ID":3215539008,"HWID":10,"MAXV":4.239999771,"ATXT":"","BLE":"short","BATP":0,"BATV":1.86}
 * 
 */

// returns the mheard entry to store, undefined for all other types
export const parseJsonFrame = async (ctx: FrameContext): Promise<MheardType | undefined> => {
    const { msg, msg_len } = ctx;

    // if a message starts with P or W we got gps info or wx info from node
    console.log("Data Msg received");

    // GPSData, WxData, InfoData Message from Node "G", "W", "I"
    const msg_type = String.fromCharCode(msg.getUint8(1));

    // get the message from dataview as string
    const txt_arr: number[] = [];

    for (let i = 0; i < msg_len; i++) {
        //read till 0x00 byte in APRS msg
        if (msg.getUint8(i) === 0) break;
        txt_arr[i] = msg.getUint8(i);
    }

    const msg_text_ = convBARRtoStr(txt_arr);
    // convert to string
    console.log("Data Msg: " + msg_text_);

    let json_str = "";

    // remove the Data Identifier Byte
    json_str = msg_text_.slice(1, msg_text_.length);


    //console.log("JSON String: " + json_str);

    switch (msg_type){

        case "{": {
            if (!json_str.endsWith("}")) {
                LogS.log(0, "ERROR: JSON String does not end with }");
                console.log("JSON String: " + json_str);
                return;
            }

            console.log("Json Data received!");
            /**{"TYP":"SE","BME":false,"BMP":false,"680":true,"811":false,"LPS33":false,"OW":false,"OWPIN":4} */

            // There should always be a field "TYP" which gives us the type of the json data
            let json_raw: unknown;
            try {
                json_raw = JSON.parse(json_str);
            } catch (e) {
                LogS.log(1, "ERROR: JSON parse failed: " + e + " - " + json_str);
                return;
            }
            if (json_raw === null || typeof json_raw !== "object" || Array.isArray(json_raw)) {
                LogS.log(1, "ERROR: JSON is not an object: " + json_str);
                return;
            }

            // fields the firmware left out (or sent with a wrong type) get the store default,
            // so no page reads undefined (e.g. a missing QNH crashed the Info page)
            const normalized = normalizeNodeJson(json_raw as Record<string, unknown>);
            if (normalized.fixed.length > 0) {
                LogS.log(1, "JSON " + String(normalized.data.TYP) + " incomplete, defaults used for: " + normalized.fixed.join(", "));
            }
            const json_data: JsonData = normalized.data;

            const json_type = json_data.TYP as string;
            console.log("Json Type: " + json_type);

            // the config sync watchdog tracks which config JSONs arrived. While it runs it
            // also decides when the config is finished (CONFFIN and all config JSONs there)
            const syncWd = ConfigSyncWatchdog.getInstance();
            const wdHandlesConfFin = json_type === "CONFFIN" && syncWd.isRunning();
            syncWd.noteType(json_type, json_data.FWVER as string | undefined);

            const jctx: JsonContext = {nodeCallRef: ctx.nodeCallRef, now_timestamp: ctx.now_timestamp, wdHandlesConfFin};

            switch (json_type) {

                case "G": {
                    await handleGps(json_data, jctx);
                    break;
                }

                case "W": {
                    await handleWx(json_data, jctx);
                    break;
                }

                case "I": {
                    handleInfo(json_data, jctx);
                    break;
                }

                case "IS1": {
                    handleInfoS1(json_data);
                    break;
                }

                case "IS2": {
                    handleInfoS2(json_data);
                    break;
                }

                case "SE": {
                    handleSensorSettings(json_data);
                    break;
                }

                case "SW": {
                    handleWifiSettings(json_data);
                    break;
                }

                case "S2": {
                    handleWifiSettings2(json_data);
                    break;
                }

                case "SN": {
                    handleNodeSettings(json_data);
                    break;
                }

                case "SN1": {
                    handleNodeSettingsS1(json_data);
                    break;
                }

                case "SN2": {
                    handleNodeSettingsS2(json_data);
                    break;
                }

                case "SA": {
                    handleAprsSettings(json_data);
                    break;
                }

                case "MH": {
                    return handleMheard(json_data, jctx);
                }

                case "S1": {
                    handleSensorSettingsS1(json_data);
                    break;
                }

                case "CONFFIN": {
                    handleConfFin(json_data, jctx);
                    break;
                }

                case "AL": {
                    handleAppLink(json_data);
                    break;
                }

                default:
                    LogS.log(1, "Json Type did not match: " + json_type);
            }
            break;
        }

        default:
            LogS.log(1, "Data Msg Type did not match: " + msg_type);
    }
};
