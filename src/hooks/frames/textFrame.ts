// 0x40 text frame (msg_type ':'), also answers of the node to text commands.

import { decodeFlags } from "../../utils/AprsParser";
import { format } from "date-fns";
import { isForeignDm } from "../../utils/MsgFilter";
import { stripPnSuffix } from "../../utils/PnRetry";
import ScanI2CStore from '../../store/ScanI2CStore';
import LogS from '../../utils/LogService';
import { MsgType } from '../../utils/AppInterfaces';
import { convBARRtoStr } from "./bytes";
import { applyCmdAnswer } from "./cmdAnswer";
import { FrameContext } from "./context";
import { TextHeader } from "./textHeader";

// returns the message to store, undefined if the frame is only for the stores or is discarded
export const parseTextFrame = (ctx: FrameContext, header: TextHeader, msgID: number): MsgType | undefined => {
    const { msg, msg_len } = ctx;
    const { from_callsign_, to_callsign_, via_str, text_offset, isDM_, isGrpMsg_, grpNum_, timestamp_node } = header;
    let now_timestamp = ctx.now_timestamp;
    let time = ctx.time;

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


    // if a message starts with -- we got a command ack from node which was triggered by a textcommand or serial command
    if(msg_text_.startsWith("--")){
        if(!applyCmdAnswer(msg_text_)) return;
    }

    // if the message is a DM remove {number at end
    if(msg_text_.includes("{") && isDM_ === 1. && from_callsign_ === ctx.nodeCallRef.current){
        // only the trailing {NNN the node appended, a "{" inside the text stays
        msg_text_ = stripPnSuffix(msg_text_);
    }

    // set the time if it is a valid time
    if(timestamp_node !== 0){
        now_timestamp = timestamp_node;
        time = format(timestamp_node, "HH:mm:ss");
    }

    // a gateway also passes relayed server frames between third parties to the phone - no DM chat entry / notification for those
    if(isForeignDm(from_callsign_, to_callsign_, ctx.nodeCallRef.current, isDM_, isGrpMsg_)){
        LogS.log(0, `Discarding DM not addressed to us: ${from_callsign_} > ${to_callsign_} (own ${ctx.nodeCallRef.current})`);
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
};
