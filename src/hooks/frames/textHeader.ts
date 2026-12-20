// Header of a 0x40 text (:) or position (!) frame: from callsign, via route, destination, group and node timestamp.
// Frame layout: see the comment at the top of MessageHandler.ts.

import { readNodeTimestampMs } from "../../utils/AprsParser";
import { convBARRtoStr } from "./bytes";

export interface TextHeader {
    from_callsign_: string;
    to_callsign_: string;
    via_str: string;
    text_offset: number;
    isDM_: number;
    isGrpMsg_: number;
    grpNum_: number;
    timestamp_node: number;
}

// msg_type 58 (':') or 33 ('!') frames carry the header, for every other type the defaults are returned
export const parseTextHeader = (msg: DataView, msg_len: number, msg_type: number): TextHeader => {
    let via_str = " ";
    let call_len = 0;
    const call_offset = 7; // 8th byte 
    const text_offset_call = 4; // 4th byte after callsign ends
    let text_offset = 0;
    let from_callsign_ = "";
    let to_callsign_ = "";
    let route_calls = false;
    let isDM_ = 0;    // flag broadcast or DM message
    let dm_callsign = "";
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

    return {from_callsign_, to_callsign_, via_str, text_offset, isDM_, isGrpMsg_, grpNum_, timestamp_node};
};
