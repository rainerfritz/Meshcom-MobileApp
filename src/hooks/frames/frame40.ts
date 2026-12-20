// 0x40: text, position and text acknowledge frames from the node. The first byte after the flag is the msg_type.

import { readMsgId } from "../../utils/AprsParser";
import { MsgType, PosType } from '../../utils/AppInterfaces';
import { FrameContext } from "./context";
import { parseTextHeader } from "./textHeader";
import { parseTextFrame } from "./textFrame";
import { parsePositionFrame } from "./positionFrame";
import { parseAckFrame } from "./ackFrame";

// first byte indicates Text or Pos Msg
// : = Text
// ! = Pos
// length 1B - Msg ID 1B - Text
// 068 : !4A1579EF 85 OE1KFR>*:Hab es schon gefunden. In die Spec schauen hilft ) 1483
// MsgID from Node after sending TxtMsg: 14 A0 41 70 70 20 2D 3E 20 4E 6F 64 65 20 2D 3E 20 41 70 70

export const parseFrame40 = (ctx: FrameContext): MsgType | PosType | undefined => {
    const { msg, msg_len } = ctx;

    const msg_type = msg.getUint8(1);
    // msg_id is written little-endian on the wire (wire-format §1.1)
    const msgID = readMsgId(msg, 2);
    console.log("MSGID: " + msgID);

    const header = parseTextHeader(msg, msg_len, msg_type);

    // Textmessage
    if (msg_type === 58) {
        return parseTextFrame(ctx, header, msgID);
    }

    // Posmessage
    if (msg_type === 33) {
        return parsePositionFrame(ctx, header);
    }

    // acknowledge from node for txtmsg - sends back msgID
    // we have two ack states. 1 -> ack from node | 2 -> ack from gateway
    if (msg_type === 0x41) {
        parseAckFrame(ctx, msgID);
    }

    return undefined;
};
