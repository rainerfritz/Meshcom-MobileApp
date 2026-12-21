
  /**
 * Messages to and from the phone need to have flag if it is a Text, Pos Msg or it is a configuration
 * Text/Pos flag: 0x40
 * Config Flag: 0x80
 * Mheard Flag: 0x91
 * Data Flag: 0x44 -> GPS Info -> WX-Info -> JSON String starts with:
 * G - GPS
 * W - WX
 * 
 * Config Message Parameters: Callsign, Lat, Lon, altitude
 * Text/Pos Msg Format from Node:
 * LENGTH 1B - FLAG 1B - MSG xB
 * Config Format from Node:
 * LENGTH 1B - FLAG 1B - LENCALL 1B - Callsign - LAT 8B(Double) - LON 8B(Double) - ALT 4B(INT) - 1B SSID_Length - Wifi_SSID - 1B Wifi_PWD - Wifi_PWD 
 * - 1B APRS_PRIM_SEC - 1B APRS_SYMBOL - 4B SettingsMask - 1B HW-ID - 1B MOD-ID - 1B FW-Vers - 1B TX Pwr - 4B Frequency - 1B Comment Length - Comment - 0x00
 * 
 * FW-Vers is deprecated 
 * 
 * Pos APRS Message:
 * 055 ! !00007570 05 OE1KFR-12>*!4823.68N/01631.60E& 100 /A=200 09C0
 * 
 * Text APRS Msg:
 * 022 : !4A157992 85 OE1KFR>*:Test 0493
 * 
 * Dok: https://icssw.org/meshcom-2-0-protokoll/
*/

import { format } from "date-fns";
import { useRef } from 'react';
import ConfigSyncWatchdog from '../utils/ConfigSyncWatchdog';
import LogS from '../utils/LogService';
import { convSTRtoARR, convBARRtoStr } from './frames/bytes';
import { FrameContext } from './frames/context';
import { parseFrame40 } from './frames/frame40';
import { parseOldConfigFrame } from './frames/configFrame';
import { parseJsonFrame } from './frames/jsonFrame';


export function useMSG() {


    // If you introduce a new message flag, add it to phoncommands.cpp in the sendToPhone() function in the node firmware!

    // Position we store from POS JSON from Node. Needed for mheard distance etc.
    /*const latitude_ref = useRef<number>(0.0);
    const longitude_ref = useRef<number>(0.0);
    const altitude_ref = useRef<number>(0);*/
    const node_call_ref = useRef<string>("");


    const parseMsg = async (msg:DataView) => {

        // any frame from the node shows the config sync is still alive
        ConfigSyncWatchdog.getInstance().noteActivity();

        // 0x00 at the end of msg indicates msg end!
        const msg_len = msg.byteLength;
        console.log("MSG Len: " + msg_len);
        const msgflag = msg.getUint8(0);
        console.log("MSG Flag: " + msgflag);

        // get current time and date
        const now_obj = new Date();
        const now_timestamp = now_obj.getTime();
        console.log("Timestamp Now: " + now_timestamp);

        const date_now = format(now_obj, "yyyy-MM-dd");
        const time = format(now_obj, "HH:mm:ss");
        console.log("Date - Time: " + date_now + " - " + time);

        // the frame modules get the ref itself, so they always read the current callsign
        const ctx: FrameContext = { msg, msg_len, nodeCallRef: node_call_ref, now_timestamp, time };

        switch (msgflag) {

            case 0x40:
                return parseFrame40(ctx);

            case 0x80:
                parseOldConfigFrame();
                break;

            case 0x44:
                return await parseJsonFrame(ctx);

            default:
                LogS.log(1, "Msg Flag did not match!");
        }
    }

    // forget the callsign of the last node (on disconnect), so a following connection never uses it
    const resetNodeCall = () => {
        node_call_ref.current = "";
    }

    return {
        parseMsg,
        convSTRtoARR,
        convBARRtoStr,
        resetNodeCall
    }
}
