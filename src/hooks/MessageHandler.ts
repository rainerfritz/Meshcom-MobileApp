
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


//import {useStorage, PosType, MsgType, ConfType, MheardType} from './UseStorage';
import ConfigStore from '../store/ConfStore';
import ShouldConfStore from '../store/ShouldConfNode';
import {aprs_char_table, aprs_pri_symbols} from '../store/AprsSymbols';
import {hwName} from '../store/HwTable';
import { format } from "date-fns";
import { parsePositionPayload, readFrameTrailer, readMsgId, readNodeTimestampMs, decodeFlags } from "../utils/AprsParser";
import { isForeignDm } from "../utils/MsgFilter";
import { stripPnSuffix } from "../utils/PnRetry";
import GpsDataStore from '../store/GpsData';
import { mapMheard } from '../utils/MheardMap';
import { normalizeNodeJson } from '../utils/NodeJson';
import WxDataStore from '../store/WxData';
//import AprsCmtStore from '../store/AprsCmtStore';
import ScanI2CStore from '../store/ScanI2CStore';
import SensorSettingsStore from '../store/SensorSettings';
import { useRef } from 'react';
import { PosType, MsgType, ConfType, MheardType, SensorSettings, WxData, GpsData, WifiSettings, InfoData, NodeSettings, AprsSettings, Mheard, SensorSettingsS1, WifiSettings2, NodeSettingsS1, NodeSettingsS2, InfoDataS1, InfoDataS2 } from '../utils/AppInterfaces';
import { splitSn2 } from '../utils/NodeSettingsS2';
import ConfigObject from '../utils/ConfigObject';
import DatabaseService from '../DBservices/DataBaseService';
import NodeInfoStore from '../store/NodeInfoStore';
import BleConfigFinish from '../store/BLEConfFin';
import ConfigSyncWatchdog from '../utils/ConfigSyncWatchdog';
import UpdateFW from '../store/UpdtFW';
import WifiSettingsStore from '../store/WifiSettings';
import { parseAlJson } from '../transport/applink/AppLinkStatus';
import MheardStaticStore from '../utils/MheardStaticStore';
import NodeSettingsStore from '../store/NodeSettingsStore';
import LogS from '../utils/LogService';
import AprsSettingsStore from '../store/AprSettingsStore';
import NodeSettingsStoreS1 from '../store/NodeSettingsStoreS1';
import NodeInfoStoreS1 from '../store/NodeInfoStoreS1';
import NodeInfoStoreS2 from '../store/NodeInfoStoreS2';
import SensorSettingsS1Store from '../store/SensorSettingsS1';
import WifiSettingsStore2 from '../store/WiFiSettings2';


export function useMSG() {


    // If you introduce a new message flag, add it to phoncommands.cpp in the sendToPhone() function in the node firmware!

    // Position we store from POS JSON from Node. Needed for mheard distance etc.
    /*const latitude_ref = useRef<number>(0.0);
    const longitude_ref = useRef<number>(0.0);
    const altitude_ref = useRef<number>(0);*/
    const node_call_ref = useRef<string>("");
    const POS_DECIMALS = 4;


    const parseMsg = async (msg:DataView) => {

        // any frame from the node shows the config sync is still alive
        ConfigSyncWatchdog.getInstance().noteActivity();

        // 0x00 at the end of msg indicates msg end!
        const msg_len = msg.byteLength;
        console.log("MSG Len: " + msg_len);
        const msgflag = msg.getUint8(0);
        console.log("MSG Flag: " + msgflag);
        let via_str = " ";

        // get current time and date
        const now_obj = new Date();
        let now_timestamp = now_obj.getTime();
        console.log("Timestamp Now: " + now_timestamp);

        const date_now = format(now_obj, "yyyy-MM-dd");
        let time = format(now_obj, "HH:mm:ss");
        console.log("Date - Time: " + date_now + " - " + time);



        switch (msgflag) {

            case 0x40: {
                // first byte indicates Text or Pos Msg
                // : = Text
                // ! = Pos
                // length 1B - Msg ID 1B - Text
                // 068 : !4A1579EF 85 OE1KFR>*:Hab es schon gefunden. In die Spec schauen hilft ) 1483
                // MsgID from Node after sending TxtMsg: 14 A0 41 70 70 20 2D 3E 20 4E 6F 64 65 20 2D 3E 20 41 70 70

                const msg_type = msg.getUint8(1);
                let call_len = 0;
                const call_offset = 7; // 8th byte 
                const text_offset_call = 4; // 4th byte after callsign ends
                let text_offset = 0;
                let from_callsign_ = "";
                let to_callsign_ = "";
                // msg_id is written little-endian on the wire (wire-format §1.1)
                const msgID = readMsgId(msg, 2);
                console.log("MSGID: " + msgID);
                let route_calls = false;
                let isDM_ = 0;    // flag broadcast or DM message
                const dm_callsign_start = 0;  // start position of DM call in message
                let dm_callsign = "";
                const dm_call_arr: number[] = [];     // buffer for DM callsign
                let timestamp_node = 0;
                let isGrpMsg_ = 0;
                let grpNum_ = 0;
                
                // if txt or pos msg extract callsign
                const call_arr: number[] = [];

                // if we have a via message with more than one callsign, store it here
                // msg could be: 048 ! x040AA66D 04 0 OE1KFR-2,OE1KFR-1>*!4814.28N/01619.00E# 0 /A=242 0969
                // if we have a * after the > indicates it is a broadcast message, Callsingstring >* is broadcast
                // Direct Message example: 
                // 034 : x00025236 05 0 OE1KFR-4>OE1KFR-2:Test HW:09 MOD:03 FCS:06FD V:0E
                // instead of >* we have >CALLSIGN:

                const route_arr: number[] = [];


                if(msg_type === 58 || msg_type === 33){

                    // from callsign extraction
                    for (let i = 0; i < msg_len; i++) {
                        //stop if > or colon sign comes and store index to call len
                        // ascci 62 = > and ascii 44 = ,

                        
                        if(msg.getUint8(i + call_offset) === 62){

                            call_len = i - 1;
                            break;
                        }

                        if(msg.getUint8(i + call_offset) === 44) {

                            route_calls = true;
                            //console.log("Msg has route info");

                            call_len = i - 1;
                            break;
                        }

                        call_arr[i] = msg.getUint8(i + call_offset);
                        
                    }

                    //console.log("Call Len: " + call_len);
                    from_callsign_ = convBARRtoStr(call_arr);
                    console.log("From Call: " + from_callsign_);

    
                    text_offset = call_offset + text_offset_call + call_len;
                    //console.log("Text Offset: " + text_offset);

                    // if we have colon, we got a via message with additional callsigns as route
                    if(route_calls){
                        //console.log("Getting all callsigns");

                        for (let i = 0; i < msg_len; i++) {

                            if(msg.getUint8(i + call_offset) === 62){

                                call_len = i - 1;
                                text_offset = call_offset + text_offset_call + call_len;
                                //console.log("Text Offset Route: " + text_offset);

                                break;
                            }

                            route_arr[i] = msg.getUint8(i + call_offset);
                        }

                        const route_callstr = convBARRtoStr(route_arr);
                        //console.log("Route Calls str: " + route_callstr);

                        const route_call_arr = route_callstr.split(",");
                        const route_call_cnt = route_call_arr.length;
                        //console.log(route_call_cnt + " Calls in route");

                        // assemble the via string
                        
                        for(let j=0; j<route_call_cnt; j++){

                            if(j < (route_call_cnt - 1)){
                                via_str += route_call_arr[j] + " > ";
                            } else {
                                via_str += route_call_arr[j];
                            }
                        }

                        console.log("Route Calls: " + via_str);
                    }

                    // get the destination callsign if we have a direct message. After destCallsign we have a : stop there
                    // check if it is broadcast or DM
                    // ASCII Decimal 42 = *
                    /**
                     * Since 4.35p July 11 there is a new VIA function which routes messages over a specific node. 
                     * A Group message is also a DM but to a number instead of a callsign. 
                     * New format: OE1KFR-7>OE1KFR-1,9:test       (group via OE1KFR-1)
                     *             OE1KFR-7>OE1KFR-1,OE1KFR-2:hello (DM via OE1KFR-1)
                     *             OE1KFR-7>OE1KFR-1,*:hello       (broadcast via OE1KFR-1)
                     * Old format: OE1KFR>*:Test                   (broadcast, no via)
                     *             OE1KFR-4>OE1KFR-2:Test          (DM, no via)
                     * The last routing element before ':' / '!' determines the message type.
                     * Intermediate via nodes are ignored.
                     */

                    // Absolute byte position of '>' (right after from-callsign)
                    const gt_abs_pos = call_offset + call_len + 1;

                    // Search for the message separator after '>':
                    // msg_type 58 (':') for text, 33 ('!') for pos
                    let sep_pos = -1;
                    for (let i = gt_abs_pos + 1; i < msg_len; i++) {
                        if (msg.getUint8(i) === msg_type) {
                            sep_pos = i;
                            break;
                        }
                    }

                    if (sep_pos !== -1) {
                        // Text/pos data starts right after the separator
                        text_offset = sep_pos + 1;

                        // Find the last ',' between '>' and the separator.
                        // The element after it is the final routing target.
                        let last_sep_pos = gt_abs_pos;
                        for (let i = gt_abs_pos + 1; i < sep_pos; i++) {
                            if (msg.getUint8(i) === 44) { // ','
                                last_sep_pos = i;
                            }
                        }

                        // Extract the final routing element
                        const last_elem_arr: number[] = [];
                        let elem_idx = 0;
                        for (let i = last_sep_pos + 1; i < sep_pos; i++) {
                            last_elem_arr[elem_idx++] = msg.getUint8(i);
                        }
                        const last_elem_str = convBARRtoStr(last_elem_arr);
                        console.log("Last routing element: " + last_elem_str);

                        if (last_elem_str === "*") {
                            isDM_ = 0;
                            console.log("Broadcast Message received");
                        } else {
                            isDM_ = 1;
                            dm_callsign = last_elem_str;
                            to_callsign_ = dm_callsign;
                            console.log("DM Dest. Callsign: " + dm_callsign);

                            // A pure number means group message
                            if (!isNaN(+dm_callsign) && dm_callsign.trim() !== "") {
                                isGrpMsg_ = 1;
                                grpNum_ = +dm_callsign;
                                console.log("Group Message Nr: " + grpNum_);
                            }
                        }
                    } else {
                        // Separator not found – treat as broadcast (should not normally occur)
                        isDM_ = 0;
                        console.log("Broadcast Message received (separator not found, fallback)");
                    }

                    // node-supplied unix timestamp (BLE notification trailer, wire-format §4.3).
                    // Read for every 0x40 text/pos frame, not only when a via path is present.
                    const node_timestamp_ms = readNodeTimestampMs(msg);
                    if (node_timestamp_ms !== null) {
                        console.log("Node Unix Time: " + node_timestamp_ms);
                        timestamp_node = node_timestamp_ms;
                    } else {
                        console.log("Node Time not valid! Using current time!");
                    }
                }


                // Textmessage
                if (msg_type === 58) {

                    console.log("Text Msg received");

                    // check if it needs to notify. new connect buffer gets sent from node and we dont't want to notify for them
                    // byte index 6 is the flags byte (wire-format §1.2); app_offline (0x20) is set by
                    // a gateway when re-emitting a server frame, which is when we suppress the notify
                    const frame_flags = decodeFlags(msg.getUint8(6));
                    LogS.log(0, `Frame Flags: maxHop=${frame_flags.maxHop} mesh=${frame_flags.mesh} appOffline=${frame_flags.appOffline} track=${frame_flags.track} server=${frame_flags.server}`);

                    let notify_ = 1;

                    if(frame_flags.appOffline){

                        notify_ = 0;
                        console.log("Message wants notify");

                    }

                    //get text
                    const txt_arr: number[] = [];

                    
                    for (let i = 0; i < msg_len; i++) {
                        //read till 0x00 byte in APRS msg
                        if (msg.getUint8(i + text_offset) === 0) break;
                        txt_arr[i] = msg.getUint8(i + text_offset);
                    }

                    let msg_text_ = convBARRtoStr(txt_arr);
                    
                    console.log("Msg Text: " + msg_text_);

                    // ignore the timestamp messages
                    if(msg_text_.startsWith("{CET}")){
                        console.log("Discarding Timestamp Message from Lora Network Server!");
                        return
                    }

                    // if the message starts with [I2C- we got a I2C scan result from node
                    if(msg_text_.startsWith("[I2C-")){
                        console.log("I2C Scan Result received: " + msg_text_);

                        // update ScanI2CStore
                        ScanI2CStore.update(s => {s.scanresult = msg_text_});

                        return;
                    }

                    // Battery values
                    let bat_volt_ = 0.0;
                    let bat_perc_ = 0.0;

                    // if a message starts with -- we got a command ack from node which was triggered by a textcommand or serial command
                    if(msg_text_.startsWith("--")){

                        console.log("CMD Ack received: " + msg_text_);

                        // split up to cmd and value
                        const cmd_str_arr:string [] = msg_text_.split(" "); 

                        // commands from phone we don't show in chat
                        let show_msg = true;

                        switch (cmd_str_arr[0]){

                            case "--gateway": {
                                if(cmd_str_arr[1] === "on"){
                                    ConfigStore.update(s => {s.config.gw_on = true});
                                } else {
                                    ConfigStore.update(s => {s.config.gw_on = false});
                                } 
                                show_msg = false;
                                break;
                            }

                            case "--bme": {
                                if(cmd_str_arr[1] === "on"){
                                    ConfigStore.update(s => {s.config.bme_on = true});
                                } else {
                                    ConfigStore.update(s => {s.config.bme_on = false});
                                } 
                                show_msg = false;
                                break;
                            }

                            case "--bmp": {
                                if(cmd_str_arr[1] === "on"){
                                    ConfigStore.update(s => {s.config.bmp_on = true});
                                } else {
                                    ConfigStore.update(s => {s.config.bmp_on = false});
                                } 
                                show_msg = false;
                                break;
                            }

                            case "--bmx": {
                                if(cmd_str_arr[1] === "on"){
                                    ConfigStore.update(s => {s.config.bmp_on = true});
                                } else {
                                    ConfigStore.update(s => {s.config.bmp_on = false});
                                    ConfigStore.update(s => {s.config.bme_on = false});
                                } 
                                show_msg = false;
                                break;
                            }

                            case "--gps": {
                                if(cmd_str_arr[1] === "on"){
                                    ConfigStore.update(s => {s.config.gps_on = true});
                                } else {
                                    ConfigStore.update(s => {s.config.gps_on = false});
                                } 
                                show_msg = false;
                                break;
                            }

                            case "--display": {
                                if(cmd_str_arr[1] === "off"){
                                    ConfigStore.update(s => {s.config.display_off = true});
                                } else {
                                    ConfigStore.update(s => {s.config.display_off = false});
                                } 
                                show_msg = false;
                                break;
                            }

                            case "--button": {
                                if(cmd_str_arr[1] === "on"){
                                    ConfigStore.update(s => {s.config.button_on = true});
                                } else {
                                    ConfigStore.update(s => {s.config.button_on = false});
                                } 
                                show_msg = false;
                                break;
                            }

                            case "--track": {
                                if(cmd_str_arr[1] === "on"){
                                    ConfigStore.update(s => {s.config.track_on = true});
                                } else {
                                    ConfigStore.update(s => {s.config.track_on = false});
                                } 
                                show_msg = false;
                                break;
                            }

                            case "--BAT": {
                                console.log("BAT Info received");
                                // —BAT 9.99 999 first value voltag, second percentage

                                bat_volt_ = +cmd_str_arr[1];
                                bat_perc_ = +cmd_str_arr[2];
                                console.log("BAT Volt: " + bat_volt_);
                                console.log("BAT: " + bat_perc_ + "%");

                                // update config
                                ConfigStore.update(s => {
                                    s.config.bat_volt = bat_volt_;
                                    s.config.bat_perc = bat_perc_;
                                });


                                show_msg = false;
                                break;
                            }

                            case "--txpower": {
                                const tx_pwr_ = +cmd_str_arr[1];

                                if(tx_pwr_ >= 1 && tx_pwr_ <= 30){
                                    ConfigStore.update(s => {s.config.tx_pwr = tx_pwr_});
                                } else {
                                    console.log("Wrong TX-Pwr Value!");
                                }

                                show_msg = false;
                                break;
                            }

                            /*case "--atxt": {
                                let aprs_cmt = cmd_str_arr[1];
                                console.log("-Mhandler APRS Comment: " + aprs_cmt);

                                if(aprs_cmt !== "none" && aprs_cmt.length > 0){
                                    AprsCmtStore.update(s => {s.aprsCmt = aprs_cmt});
                                }

                                show_msg = false;
                                break;
                            }*/

                            case "--onewire": {
                                if(cmd_str_arr[1] === "on"){
                                    ConfigStore.update(s => {s.config.onewire_on = true});
                                } else {
                                    ConfigStore.update(s => {s.config.onewire_on = false});
                                } 
                                show_msg = false;
                                break;
                            }

                            case "--lps33": {
                                if(cmd_str_arr[1] === "on"){
                                    ConfigStore.update(s => {s.config.lps33_on = true});
                                } else {
                                    ConfigStore.update(s => {s.config.lps33_on = false});
                                } 
                                show_msg = false;
                                break;
                            }

                            case "--mesh": {
                                if(cmd_str_arr[1] === "on"){
                                    ConfigStore.update(s => {s.config.mesh_on = true});
                                } else {
                                    ConfigStore.update(s => {s.config.mesh_on = false});
                                } 
                                show_msg = false;
                                break;
                            }

                            case "--680": {
                                if(cmd_str_arr[1] === "on"){
                                    ConfigStore.update(s => {s.config.bme680_on = true});
                                } else {
                                    ConfigStore.update(s => {s.config.bme680_on = false});
                                } 
                                show_msg = false;
                                break;
                            }

                            case "--811": {
                                if(cmd_str_arr[1] === "on"){
                                    ConfigStore.update(s => {s.config.mcu811_on = true});
                                } else {
                                    ConfigStore.update(s => {s.config.mcu811_on = false});
                                } 
                                show_msg = false;
                                break;
                            }

                            case "--utcoff": {
                                const utcoff_ = +cmd_str_arr[1];
                                console.log("UTC Offset: " + utcoff_);
                                if(utcoff_ >= -15 && utcoff_ <= 30){
                                    ConfigStore.update(s => {s.config.node_utc_offset = utcoff_});
                                } else {
                                    console.log("Wrong UTC Offset Value!");
                                }

                                show_msg = false;
                                break;
                            }

                            default: console.log("CMD Message Ack not known!");
                        }
                        if(!show_msg) return;
                    }

                    // if the message is a DM remove {number at end
                    if(msg_text_.includes("{") && isDM_ === 1. && from_callsign_ === node_call_ref.current){
                        // only the trailing {NNN the node appended, a "{" inside the text stays
                        msg_text_ = stripPnSuffix(msg_text_);
                    }

                    // set the time if it is a valid time
                    if(timestamp_node !== 0){
                        now_timestamp = timestamp_node;
                        time = format(timestamp_node, "HH:mm:ss");
                    }

                    // a gateway also passes relayed server frames between third parties to the phone - no DM chat entry / notification for those
                    if(isForeignDm(from_callsign_, to_callsign_, node_call_ref.current, isDM_, isGrpMsg_)){
                        LogS.log(0, `Discarding DM not addressed to us: ${from_callsign_} > ${to_callsign_} (own ${node_call_ref.current})`);
                        return;
                    }

                    // add it to DB
                    if(from_callsign_ !== "response"){

                        const newMsgDB: MsgType = {
                            timestamp:now_timestamp,
                            msgNr:msgID,
                            msgTime:time,
                            fromCall: from_callsign_,
                            toCall: to_callsign_,
                            msgTXT: msg_text_,
                            via: via_str,
                            ack:0,
                            ackCall:"",
                            isDM: isDM_,
                            isGrpMsg: isGrpMsg_,
                            grpNum: grpNum_,
                            notify:notify_
                        }

                        return (newMsgDB);
                    }
                }

                // Posmessage
                if (msg_type === 33){

                    console.log("Pos Msg received");

                    // ! xAE48D54D 05 1 0 9V1LH-1,OE1KBC-12>*!0122.64N/10356.52E#/B=005/A=000161/P=1004.9/H=40.2/T=28.9/Q=1005.4 HW:04 MOD:03 FCS:15D5 FW:17 LH:09
                    // Postext: 4711.55N/01444.60E_MeshCom Zeltweg /B=089/A=002451  -> Message with a comment

                    //get text
                    const pos_arr:number[] = [];

                    // HW id of the originating node, byte right after the 0x00 payload terminator (wire-format §1.1)
                    let hw_id = 0;
                    let zero_index = -1;

                    for(let i=0; i< (msg_len); i++){

                        if((msg.getUint8(i + text_offset)) === 0) {
                            zero_index = i + text_offset;
                            hw_id = msg.getUint8(zero_index + 1);
                            break;
                        }

                        pos_arr[i] = msg.getUint8(i + text_offset);

                    }

                    const hw_str = hwName(hw_id);
                    console.log("HW String: " + hw_str);

                    // MOD/FCS/FW/LASTHW/FW-sub trailer, parsed but not (yet) stored on PosType - see task 4
                    if (zero_index !== -1) {
                        const trailer = readFrameTrailer(msg, zero_index);
                        if (trailer) {
                            LogS.log(0, `Pos Msg Trailer: MOD ${trailer.mod} FCS 0x${trailer.fcs.toString(16)} FW ${trailer.fw ?? "n/a"} LastHW ${trailer.lastHw ?? "n/a"} FWSub ${trailer.fwSub ?? "n/a"}`);
                        }
                    }

                    const pos_text_ = convBARRtoStr(pos_arr);
                    console.log("Postext: " + pos_text_);

                    const parsed_pos = parsePositionPayload(pos_text_);

                    if (parsed_pos === null) {
                        LogS.log(1, "Discarding Pos Msg! Could not parse position payload: " + pos_text_);
                        break;
                    }

                    // avoid 0.0 / 0.0 POS
                    if (parsed_pos.lat === 0.0 && parsed_pos.lon === 0.0) break;

                    console.log("Pos Msg Latitude: " + parsed_pos.lat);
                    console.log("Pos Msg Longitude: " + parsed_pos.lon);

                    // map ParsedPosition onto PosType, preserving the app's existing UI conventions:
                    // bat stays a string ("N.A." when absent/0), temps default to 999 when absent, groups joined with ",", alt in metres.
                    const bat_str = (parsed_pos.bat === undefined || parsed_pos.bat === 0) ? "N.A." : String(parsed_pos.bat);
                    const groups_str = parsed_pos.groups !== undefined ? parsed_pos.groups.join(",") : "";

                    // check for valid lat lon value
                    if (parsed_pos.lat !== 0.0 && parsed_pos.lon !== 0.0) {

                        //add update pos in DB
                        const newPosDB: PosType = {
                            timestamp:now_timestamp,
                            callSign: from_callsign_,
                            lat: parsed_pos.lat,
                            lon: parsed_pos.lon,
                            alt: parsed_pos.alt ?? 0,
                            bat: bat_str,
                            hw: hw_str,
                            pressure: parsed_pos.pressure ?? 0,
                            temperature: parsed_pos.temperature ?? 999,
                            humidity: parsed_pos.humidity ?? 0,
                            qnh: parsed_pos.qnh ?? 0,
                            comment: parsed_pos.comment,
                            name: parsed_pos.name,
                            temp_2: parsed_pos.temp2 ?? 999,
                            gas_res: parsed_pos.gasRes ?? 0,
                            co2: parsed_pos.co2 ?? 0,
                            alt_press: parsed_pos.altPress ?? 0,
                            neighbour_count: parsed_pos.neighbourCount ?? 0,
                            groups: groups_str,
                            symbol_table: parsed_pos.symbolTable,
                            symbol: parsed_pos.symbol,
                            din: parsed_pos.din,
                            vbus: parsed_pos.vbus,
                            vcurrent: parsed_pos.vcurrent,
                        }

                        LogS.log(0, `Pos Msg from ${from_callsign_} via ${via_str}: Lat ${parsed_pos.lat} Lon ${parsed_pos.lon} Alt ${newPosDB.alt}m`);
                        return (newPosDB);

                    } else {
                        LogS.log(1, "Discarding Pos Msg! Lat or Long not provided.")
                    }
                }

                // acknowledge from node for txtmsg - sends back msgID
                // we have two ack states. 1 -> ack from node | 2 -> ack from gateway
                if (msg_type === 0x41){
                    console.log("Txt Msg Acknowledge from node, frame len: " + msg_len);

                    const ack_state = msg.getUint8(6);
                    console.log("Ack State: " + ack_state);

                    // optional attribution: callsign of the station that acked, see ack_attribution.h
                    // byte 7 (n) == 0 means old format (frame ends after byte 6), no attribution present
                    let ack_call = "";
                    if (msg_len > 7) {
                        const ack_call_len = msg.getUint8(7);
                        console.log("Ack Call Len (raw byte): " + ack_call_len);

                        if (ack_call_len > 0 && msg_len >= 8 + ack_call_len) {
                            const ack_call_arr: number[] = [];
                            for (let i = 0; i < ack_call_len; i++) {
                                ack_call_arr[i] = msg.getUint8(8 + i);
                            }
                            ack_call = convBARRtoStr(ack_call_arr);
                            console.log("Ack Call decoded: " + ack_call);
                        } else if (ack_call_len > 0) {
                            LogS.log(1, `Ack frame too short for claimed call length: msg_len=${msg_len}, ack_call_len=${ack_call_len}`);
                        } else {
                            console.log("Ack Call: none (old format / unknown)");
                        }
                    } else {
                        console.log("Ack Call: not present (frame has no attribution byte)");
                    }

                    console.log(`Ack Summary -> msgID: ${msgID}, state: ${ack_state}, call: '${ack_call}'`);

                    // Handle Acknowledge of Text Msg
                    DatabaseService.ackTxtMsg(msgID, ack_state, ack_call);
                }

                break;
            }

            case 0x80: {

                //console.log("OLD Config Msg received");

                /*
                LENGTH 2B - FLAG 1B - LENCALL 1B - Callsign - LAT 8B(Double) - LON 8B(Double) - ALT 4B(INT) - 1B SSID_Length - Wifi_SSID - 1B Wifi_PWD - Wifi_PWD 
                - 1B APRS_PRIM_SEC - 1B APRS_SYMBOL - 4B SettingsMask - 1B HW-ID - 1B MOD-ID - 1B FW_Version - 1B Comment Length - Comment - 4B Settingsbyte2 - 0x00
                */

                break;
            }

            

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


            case 0x44:  {
                // if a message starts with P or W we got gps info or wx info from node
                console.log("Data Msg received");

                // print the whole message
                const msg_text = "";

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
                        // eslint-disable-next-line @typescript-eslint/no-explicit-any
                        const json_data: any = normalized.data;

                        const json_type = json_data.TYP;
                        console.log("Json Type: " + json_type);

                        // the config sync watchdog tracks which config JSONs arrived. While it runs it
                        // also decides when the config is finished (CONFFIN and all config JSONs there)
                        const syncWd = ConfigSyncWatchdog.getInstance();
                        const wdHandlesConfFin = json_type === "CONFFIN" && syncWd.isRunning();
                        syncWd.noteType(json_type, json_data.FWVER);

                        switch (json_type) {

                            case "G": {

                                LogS.log(0, "GPS Data received!");
                                const gps_data: GpsData = json_data;

                                // PRINT ALL GPS DATA
                                const lat = gps_data.LAT;
                                console.log("Lat: " + lat);
                                const lon = gps_data.LON;
                                console.log("Lon: " + lon);
                                const alt = gps_data.ALT;
                                console.log("Alt: " + alt);
                                const sat = gps_data.SAT;
                                console.log("Sat: " + sat);
                                const sfix = gps_data.SFIX;
                                console.log("Sfix: " + sfix);
                                const DateTime_gps = gps_data.DATE;
                                console.log("DateTime: " + DateTime_gps);
                                //const utc_offset = gps_data.UTCOFF;
                                //console.log("UTC Offset: " + utc_offset);

                                // set the position in the references
                                /*latitude_ref.current = lat;
                                longitude_ref.current = lon;
                                altitude_ref.current = alt;*/


                                // set the static config object
                                ConfigObject.setOwnPosition(gps_data);

                                // update config store
                                ConfigStore.update(s => {
                                    s.config.lat = +gps_data.LAT.toFixed(POS_DECIMALS);
                                    s.config.lon = +gps_data.LON.toFixed(POS_DECIMALS);
                                    s.config.alt = gps_data.ALT;
                                });

                                //update own position in the positions DB
                                console.log("MHANDLER: Update Own Position in DB Callsign: " + node_call_ref.current)
                                let db_pos = null;
                                db_pos = await DatabaseService.getPos(node_call_ref.current).then((pos: PosType | null) => {
                                    if (pos !== null && pos !== undefined) {
                                        console.log("MHANDLER: Own Position found in DB: " + JSON.stringify(pos));
                                        return pos;
                                    } else {
                                        console.log("MHandler: Own Position not found in DB! Adding Raw Position!")
                                        const newOwnPos: PosType = {
                                            timestamp: now_timestamp,
                                            callSign: node_call_ref.current,
                                            lat: +gps_data.LAT.toFixed(POS_DECIMALS),
                                            lon: +gps_data.LON.toFixed(POS_DECIMALS),
                                            alt: gps_data.ALT,
                                            bat: "0",
                                            hw: "0",
                                            pressure: 0,
                                            temperature: 0,
                                            humidity: 0,
                                            qnh: 0,
                                            comment: " ",
                                            temp_2: 0,
                                            co2: 0,
                                            alt_press: 0,
                                            gas_res: 0,
                                            neighbour_count: 0,
                                            groups: " ",
                                            symbol_table: "",
                                            symbol: ""
                                        }
                                        return newOwnPos;
                                    }
                                });
                                
                                const curr_call = ConfigObject.getConf().CALL;

                                if(db_pos !== null && db_pos !== undefined && curr_call !== "" && curr_call !== "XX0XXX-00"){
                                    console.log("MHANDLER: Update Position in DB");
                                    db_pos.lat = +gps_data.LAT.toFixed(POS_DECIMALS);
                                    db_pos.lon = +gps_data.LON.toFixed(POS_DECIMALS);
                                    db_pos.alt = gps_data.ALT;

                                    await DatabaseService.writePos(db_pos);
                                }

                                GpsDataStore.update(s => {
                                    s.gpsData = gps_data;
                                });

                                break;
                            }

                            case "W": {

                                LogS.log(0, "WX Data received!");
                                const wx_data: WxData = json_data;

                                const temp = wx_data.TEMP;
                                console.log("Temp: " + temp);
                                console.log("TOUT: " + wx_data.TOUT);
                                console.log("HUM: " + wx_data.HUM);
                                console.log("PRES: " + wx_data.PRES);
                                console.log("QNH: " + wx_data.QNH); 

                                WxDataStore.update(s => {
                                    s.wxData = wx_data;
                                });

                                // update wxdata in own position in db -> needed by the map
                                console.log("MHANDLER: Update Own Position WX Measurements in DB Callsign: " + node_call_ref.current);
                                let db_pos = null;
                                db_pos = await DatabaseService.getPos(node_call_ref.current).then((pos: PosType | null) => {
                                    if (pos !== null && pos !== undefined) {
                                        console.log("MHANDLER: Own Position found in DB: " + JSON.stringify(pos));
                                        pos.temperature = +wx_data.TEMP.toFixed(1);
                                        pos.humidity = +wx_data.HUM.toFixed(1);
                                        pos.pressure = +wx_data.PRES.toFixed(2);
                                        pos.qnh = +wx_data.QNH.toFixed(2);
                                        pos.alt_press = +wx_data.ALT.toFixed(0);
                                        pos.gas_res = +wx_data.GAS.toFixed(1);
                                        pos.co2 = +wx_data.CO2.toFixed(1);
                                        return pos;
                                    }
                                });

                                if(db_pos !== null && db_pos !== undefined){
                                    console.log("MHANDLER: Update Position in DB");
                                    await DatabaseService.writePos(db_pos);
                                }

                                break;
                            }

                            case "I": {

                                LogS.log(0, "NodeInfo Data received!");
                                const info_data: InfoData = json_data;

                                // update infodata in ConfigObject
                                // needed for connect Page
                                ConfigObject.setConf(info_data);

                                // update Node Info Store
                                NodeInfoStore.update(s => {
                                    s.infoData = info_data;
                                });

                                const callsign = info_data.CALL;
                                LogS.log(0, "Node Callsign: " + callsign);
                                // update callsign ref
                                node_call_ref.current = callsign;

                                // show set baseconfig alert on unset node
                                if (callsign === "" || callsign === "XX0XXX-00") {
                                    console.log("Mhandler - Callsign not set!");
                                    //redirect to settings tab
                                    ShouldConfStore.update(s => {
                                        s.shouldConf = true;
                                    });
                                }

                                const fw_vers = info_data.FWVER;
                                console.log("FW Version: " + fw_vers);

                                // ID is currently not used
                                const id = info_data.ID;
                                console.log("ID: " + id);

                                const ble_short_long = info_data.BLE;
                                console.log("BLE short/long: " + ble_short_long);

                                const hw_id = info_data.HWID;
                                console.log("HW ID: " + hw_id);

                                const max_v = info_data.MAXV;
                                console.log("Max Voltage: " + max_v);

                                const batt_perc = info_data.BATP;
                                console.log("Battery Percentage: " + batt_perc);
                                const batt_volt = +info_data.BATV.toFixed(2);
                                console.log("Battery Voltage: " + batt_volt);

                                // update config store
                                ConfigStore.update(s => {
                                    s.config.callSign = callsign;
                                    s.config.fw_ver = fw_vers;
                                    s.config.hw = hwName(hw_id);
                                    s.config.bat_perc = batt_perc;
                                    s.config.bat_volt = batt_volt;
                                });

                                break;

                            }

                            case "IS1": {
                                //{"TYP":"IS1","BDATE":"20260925-110603"}
                                LogS.log(0, "NodeInfo S1 Data received!");

                                const info_data_s1:InfoDataS1 = json_data;

                                console.log("Build Date: " + info_data_s1.BDATE);

                                // update node info S1 store
                                NodeInfoStoreS1.update(s => {
                                    s.infoDataS1 = info_data_s1;
                                });

                                break;
                            }

                            case "IS2": {
                                //{"TYP":"IS2","CHG":"charging","CHGMA":312}
                                LogS.log(0, "NodeInfo S2 Data received!");

                                const info_data_s2:InfoDataS2 = json_data;

                                console.log("Charge state: " + info_data_s2.CHG + " " + info_data_s2.CHGMA);

                                NodeInfoStoreS2.update(s => {
                                    s.infoDataS2 = info_data_s2;
                                });

                                break;
                            }

                            case "SE": {
                                LogS.log(0, "Sensor Settings received!");

                                const sensor_settings:SensorSettings = json_data;
                                console.log("Sensor Settings: " + JSON.stringify(sensor_settings));

                                console.log("BME680: " + sensor_settings[680]);
                                console.log("BMP280: " + sensor_settings.BMP);
                                console.log("BME280: " + sensor_settings.BME);
                                console.log("Onewire: " + sensor_settings.OW);
                                console.log("Onewire Pin: " + sensor_settings.OWPIN);
                                console.log("LPS33: " + sensor_settings.LPS33);
                                console.log("MCU811: " + sensor_settings[811]);

                                // update config store
                                ConfigStore.update(s => {
                                    s.config.onewire_pin = sensor_settings.OWPIN;
                                    s.config.onewire_on = sensor_settings.OW;
                                    s.config.lps33_on = sensor_settings.LPS33;
                                    s.config.bme680_on = sensor_settings[680];
                                    s.config.mcu811_on = sensor_settings[811];
                                    s.config.bme_on = sensor_settings.BME;
                                    s.config.bmp_on = sensor_settings.BMP;
                                });

                                SensorSettingsStore.update(s => {
                                    s.sensorSettings = sensor_settings;
                                });


                                break;
                            }

                            case "SW": {
                                LogS.log(0, "Wifi Settings received!");
                                //{"TYP":"SW", "SSID":"string up to 30 chars?", "IP":"192.168.1.123", "GW":"192.168.1.1", "DNS":"192.168.1.1", "SUB":"255.255.255.0"}

                                const wifi_settings:WifiSettings = json_data;

                                console.log("Wifi SSID: " + wifi_settings.SSID);
                                console.log("Wifi IP: " + wifi_settings.IP);
                                console.log("Wifi GW: " + wifi_settings.GW);
                                console.log("Wifi DNS: " + wifi_settings.DNS);
                                console.log("Wifi SUB: " + wifi_settings.SUB);
                                console.log("Wifi AP: " + wifi_settings.AP);

                                // update config store
                                WifiSettingsStore.update(s => {
                                    s.wifiSettings = wifi_settings;
                                });

                                ConfigStore.update(s => {
                                    s.config.wifi_ssid = wifi_settings.SSID;
                                });

                                break;
                            }

                            case "S2": {
                                LogS.log(0, "Wifi Settings 2 received!");
                                /**
                                    TYP: string,
                                    OWNIP: string,
                                    OWNGW: string,
                                    OWNMS: string,
                                    OWNDNS: string,
                                    EUDP: boolean,
                                    EUDPIP: string,
                                    TXPOW: number
                                */
                                const wifi_settings_2:WifiSettings2 = json_data;
                                
                                console.log("Wifi Own IP: " + wifi_settings_2.OWNIP);
                                console.log("Wifi Own GW: " + wifi_settings_2.OWNGW);
                                console.log("Wifi Own MS: " + wifi_settings_2.OWNMS);
                                console.log("Wifi Own DNS: " + wifi_settings_2.OWNDNS);
                                console.log("Wifi EUDP: " + wifi_settings_2.EUDP);
                                console.log("Wifi EUDP IP: " + wifi_settings_2.EUDPIP);
                                console.log("Wifi TX Power: " + wifi_settings_2.TXPOW);

                                // update wifi settings 2 store
                                WifiSettingsStore2.update(s => {
                                    s.wifiSettings2 = wifi_settings_2;
                                });
                                break;
                            }

                            case "SN": {
                                //{"TYP":"SN","GW":false,"DISP":true,"BTN":false,"MSH":true,"GPS":false,"TRACK":false,"UTCOF":28.2730,"TXP":22,
                                //"MQRG":433.175,"MSF":11,"MCR":6,"MBW":250,"GWNPOS":false}

                                LogS.log(0, "Node Settings received!");

                                const node_settings:NodeSettings = json_data;

                                console.log("GW: " + node_settings.GW);
                                console.log("WS: " + node_settings.WS);
                                console.log("DISP: " + node_settings.DISP);
                                console.log("BTN: " + node_settings.BTN);
                                console.log("MSH: " + node_settings.MSH);
                                console.log("GPS: " + node_settings.GPS);
                                console.log("TRACK: " + node_settings.TRACK);
                                console.log("UTCOF: " + node_settings.UTCOF.toFixed(1));
                                console.log("TXP: " + node_settings.TXP);
                                console.log("MQRG: " + node_settings.MQRG);
                                console.log("MSF: " + node_settings.MSF);
                                console.log("GWNPOS: " + node_settings.GWNPOS);

                                // update config store
                                ConfigStore.update(s => {
                                    s.config.gw_on = node_settings.GW;
                                    s.config.display_off = node_settings.DISP;
                                    s.config.button_on = node_settings.BTN;
                                    s.config.mesh_on = node_settings.MSH;
                                    s.config.gps_on = node_settings.GPS;
                                    s.config.track_on = node_settings.TRACK;
                                    s.config.node_utc_offset = +node_settings.UTCOF.toFixed(1);
                                    s.config.tx_pwr = node_settings.TXP;
                                    s.config.frequency = +node_settings.MQRG.toFixed(3);
                                });

                                // update nodesettings store
                                NodeSettingsStore.update(s => {
                                    s.nodeSettings = node_settings;
                                });

                                break;
                            }

                            case "SN1": {
                                //{"TYP":"SN1","VIA":true,"VIACALL":"OE1KFR-12","WSPWD":"","ASYM":false,"TZ":"CET-1CEST,M3.5.0,M10.5.0/3"}
                                LogS.log(0, "Node Settings S1 received!");

                                const node_settings_s1:NodeSettingsS1 = json_data;

                                console.log("VIA: " + node_settings_s1.VIA);
                                console.log("VIACALL: " + node_settings_s1.VIACALL);

                                // update nodesettings S1 store
                                NodeSettingsStoreS1.update(s => {
                                    s.nodeSettingsS1 = node_settings_s1;
                                });

                                break;
                            }

                            case "SN2": {
                                //{"TYP":"SN2","GWS":"","BLED":true,"CHGLED":true,"BLEDS":false,"NCON":false,"KISS":0,"BEEP":false}
                                // comes right after SN1, its keys are merged into the SN and SN1 stores
                                LogS.log(0, "Node Settings S2 received!");

                                const parts = splitSn2(json_data as NodeSettingsS2);

                                NodeSettingsStore.update(s => {
                                    Object.assign(s.nodeSettings, parts.sn);
                                });
                                NodeSettingsStoreS1.update(s => {
                                    Object.assign(s.nodeSettingsS1, parts.s1);
                                });

                                break;
                            }

                            case "SA": {
                                //{"TYP":"SA","ATXT":"none","SYMID":"/","SYMCD":"#"}
                                LogS.log(0, "APRS Settings received!");

                                const aprs_settings:AprsSettings = json_data;

                                console.log("APRS Comment: " + aprs_settings.ATXT);
                                console.log("APRS Symbol ID: " + aprs_settings.SYMID);
                                console.log("APRS Symbol Char: " + aprs_settings.SYMCD);
                                console.log("APRS Name: " + aprs_settings.NAME);

                                // get the symbol name from the symbol char
                                let aprs_symbol_name = "";
                                //get aprs symbol name
                                if (aprs_settings.SYMID === "/" || aprs_settings.SYMID === "\\") {
                                    aprs_pri_symbols.forEach(element => {
                                        if (element.s_char.includes(aprs_settings.SYMCD) && element.s_group === aprs_settings.SYMID) {
                                            aprs_symbol_name = element.s_name
                                        }
                                    });
                                }

                                if(aprs_symbol_name === ""){
                                    console.log("APRS Symbol not found in Symbol Table!");
                                    aprs_symbol_name = aprs_settings.SYMCD;
                                }

                                console.log("APRS Sym Name: " + aprs_symbol_name);

                                // update config store
                                ConfigStore.update(s => {
                                    s.config.aprs_pri_sec = aprs_settings.SYMID;
                                    s.config.aprs_symbol = aprs_symbol_name;
                                });

                                // update aprs comment store
                                /*AprsCmtStore.update(s => {
                                    s.aprsCmt = aprs_settings.ATXT;
                                });*/

                                // update aprs settings store
                                AprsSettingsStore.update(s => {
                                    s.aprsSettings = aprs_settings;
                                });

                                break;
                            }

                            case "MH": {
                                // D{"TYP":"MH","CALL":"OE1KFR-2","DATE":"2023-01-01","TIME":"00:00:41","PLT":33,"HW":10,"MOD":3,"RSSI":-44,"SNR":6}
                                console.log("Mheard received!");

                                const mheard:Mheard = json_data;

                                console.log("Mheard Call: " + mheard.CALL);

                                if (mheard.CALL === "XX0XXX-00") break;

                                if (node_call_ref.current === "") {
                                    console.log("MHANDLER: Node Call not set yet!");
                                    break;
                                }

                                if(mheard.CALL === node_call_ref.current){
                                    console.log("MHANDLER: Warning! Mheard Call is own Node Call!");
                                    break;
                                }

                                // if distance is not set from node, check if position is cached in MheardStaticStore and calc distance
                                /*let calced_dist = 0;

                                if(mheard.DIST === 0){
                                    const cachedPos = MheardStaticStore.getCachedPos(mheard.CALL);
                                    if(cachedPos.length === 1){
                                        console.log("MHANDLER: Mheard Cached Position found for: " + mheard.CALL);
                                        console.log("MHANDLER: Mheard Cached Pos: " + JSON.stringify(cachedPos));
                                        // calculate distance
                                        calced_dist = calcDistance(cachedPos[0]);
                                        console.log("MHANDLER: Mheard Calced Distance: " + calced_dist);
                                    }
                                    if (cachedPos.length === 0){
                                        console.log("MHANDLER: Mheard no Cached Position found for: " + mheard.CALL);
                                        // get it from the DB
                                        await DatabaseService.getPos(mheard.CALL).then((pos: PosType | null) => {
                                            if (pos !== null && pos !== undefined) {
                                                MheardStaticStore.setCachedPos(pos);
                                                // calculate distance
                                                calced_dist = calcDistance(pos);
                                                console.log("MHANDLER: Mheard Calced Distance: " + calced_dist);
                                            } else {
                                                console.log("MHANDLER: Mheard Position not found in DB!");
                                            }
                                        });
                                    }
                                }

                                if (calced_dist !== 0 && mheard.DIST === 0) {
                                    mheard.DIST = calced_dist;
                                }*/

                                // fields the node leaves out get their defaults in mapMheard
                                const new_mheard:MheardType = mapMheard(mheard, node_call_ref.current, now_timestamp, hwName(mheard.HW));

                                return (new_mheard);
                            }

                            case "S1": {
                                LogS.log(0, "Sensor Settings S1 received!");
                                // update the SensorSettingsS1Store with the new settings

                                const sensor_settings_s1:SensorSettingsS1 = json_data;
                                console.log("Sensor Settings S1: " + JSON.stringify(sensor_settings_s1));
                                console.log("INA226: " + sensor_settings_s1.INA226);
                                console.log("SHUNT: " + sensor_settings_s1.SHUNT);
                                console.log("IMAX: " + sensor_settings_s1.IMAX);
                                console.log("SAMP: " + sensor_settings_s1.SAMP);

                                SensorSettingsS1Store.update(s => {
                                    s.sensorSettingsS1 = sensor_settings_s1;
                                });
                                break;
                            }

                            case "CONFFIN": {
                                LogS.log(0, "Config Finished received!");
                                // set the config finished flag in the store. If the watchdog runs it sets the flag
                                // itself as soon as the config is complete
                                if (!wdHandlesConfFin) {
                                    BleConfigFinish.update(s => {
                                        s.BleConfFin = Date.now();
                                    });
                                }

                                break;
                            }

                            case "AL": {
                                // answer to --applink [on|off]: {"TYP":"AL","ON":0|1,"IP":"..","PORT":8002,"PW":0|1,"SES":0|1}
                                const al = parseAlJson(json_data);
                                LogS.log(0, "AppLink status received: " + JSON.stringify(json_data));
                                if (al) {
                                    WifiSettingsStore.update(s => {
                                        s.alStatus = al;
                                        s.wifiSettings.AL = al.on ? 1 : 0;
                                        s.wifiSettings.ALPW = al.pw ? 1 : 0;
                                    });
                                }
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
                break;
            }
            default:
                LogS.log(1, "Msg Flag did not match!");
        }
    }


    // convert string to ascii (number) array for sending to node
    const convSTRtoARR = (str:string): number[] => {
        const ascii_arr: number[] = [];
        for (let i = 0; i < str.length; i++) {
            ascii_arr[i] = str.charCodeAt(i);
        }
        return ascii_arr;
    }


    // convert byte array to string
    const convBARRtoStr = (arr: number[]): string => {
        const str = String.fromCharCode.apply(null, arr);
        const arr_len = arr.length;
        // bad design to copy the array. change the number arrays above to Uint8array
        const textbuff = new Uint8Array(arr_len);

        for(let i=0; i<arr_len; i++){
            textbuff[i] = arr[i];
        }

        const str_dec = new TextDecoder();
        const dec_txt_msg = str_dec.decode(textbuff);
        return dec_txt_msg;
    }

    // calculate the distance between two nodes if the node does not provide the distance
    const calcDistance = (pos:PosType): number => {

        // get the own position
        const own_lat = ConfigObject.getOwnPosition().LAT;
        const own_lon = ConfigObject.getOwnPosition().LON;

        if (own_lat === 0 || own_lon === 0) {
            console.log("MHANDLER: Own Position not set!");
            return 0;
        }

        // calculate the distance
        const radlat1 = Math.PI * pos.lat / 180;
        const radlat2 = Math.PI * own_lat / 180;
        const theta = pos.lon - own_lon;
        const radtheta = Math.PI * theta / 180;
        let distance = Math.sin(radlat1) * Math.sin(radlat2) + Math.cos(radlat1) * Math.cos(radlat2) * Math.cos(radtheta);
        if (distance > 1) {
            distance = 1;
        }
        distance = Math.acos(distance);
        distance = distance * 180 / Math.PI;
        distance = distance * 60 * 1.1515;
        distance = distance * 1.609344;

        distance = Math.round(distance * 100) / 100;

        return distance;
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