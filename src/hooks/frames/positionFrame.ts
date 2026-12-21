// 0x40 position frame (msg_type '!').

import { parsePositionPayload, readFrameTrailer } from "../../utils/AprsParser";
import { hwName } from '../../store/HwTable';
import LogS from '../../utils/LogService';
import { PosType } from '../../utils/AppInterfaces';
import { convBARRtoStr } from "./bytes";
import { FrameContext } from "./context";
import { TextHeader } from "./textHeader";

// returns the position to store, undefined if the frame is discarded
export const parsePositionFrame = (ctx: FrameContext, header: TextHeader): PosType | undefined => {
    const { msg, msg_len, now_timestamp } = ctx;
    const { from_callsign_, via_str, text_offset } = header;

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
        return;
    }

    // avoid 0.0 / 0.0 POS
    if (parsed_pos.lat === 0.0 && parsed_pos.lon === 0.0) return;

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
};
