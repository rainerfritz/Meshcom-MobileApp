// 0x40 acknowledge frame (msg_type 0x41) for a text message we sent.

import DatabaseService from '../../DBservices/DataBaseService';
import LogS from '../../utils/LogService';
import { convBARRtoStr } from "./bytes";
import { FrameContext } from "./context";

export const parseAckFrame = (ctx: FrameContext, msgID: number): void => {
    const { msg, msg_len } = ctx;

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
};
