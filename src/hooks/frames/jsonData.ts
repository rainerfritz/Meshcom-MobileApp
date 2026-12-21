// Handlers of the data JSONs (TYP G, W, MH, CONFFIN, AL) of a 0x44 frame.

import ConfigStore from '../../store/ConfStore';
import {hwName} from '../../store/HwTable';
import GpsDataStore from '../../store/GpsData';
import { mapMheard } from '../../utils/MheardMap';
import WxDataStore from '../../store/WxData';
import { PosType, MheardType, WxData, GpsData, Mheard } from '../../utils/AppInterfaces';
import ConfigObject from '../../utils/ConfigObject';
import DatabaseService from '../../DBservices/DataBaseService';
import BleConfigFinish from '../../store/BLEConfFin';
import WifiSettingsStore from '../../store/WifiSettings';
import { parseAlJson } from '../../transport/applink/AppLinkStatus';
import LogS from '../../utils/LogService';
import { JsonContext, JsonData } from "./jsonContext";

const POS_DECIMALS = 4;

// TYP G: own GPS position
export const handleGps = async (json_data: JsonData, ctx: JsonContext) => {

        LogS.log(0, "GPS Data received!");
        const gps_data = json_data as unknown as GpsData;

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
        console.log("MHANDLER: Update Own Position in DB Callsign: " + ctx.nodeCallRef.current)
        let db_pos = null;
        db_pos = await DatabaseService.getPos(ctx.nodeCallRef.current).then((pos: PosType | null) => {
            if (pos !== null && pos !== undefined) {
                console.log("MHANDLER: Own Position found in DB: " + JSON.stringify(pos));
                return pos;
            } else {
                console.log("MHandler: Own Position not found in DB! Adding Raw Position!")
                const newOwnPos: PosType = {
                    timestamp: ctx.now_timestamp,
                    callSign: ctx.nodeCallRef.current,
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

};

// TYP W: weather values, also written to the own position in the DB
export const handleWx = async (json_data: JsonData, ctx: JsonContext) => {

        LogS.log(0, "WX Data received!");
        const wx_data = json_data as unknown as WxData;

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
        console.log("MHANDLER: Update Own Position WX Measurements in DB Callsign: " + ctx.nodeCallRef.current);
        let db_pos = null;
        db_pos = await DatabaseService.getPos(ctx.nodeCallRef.current).then((pos: PosType | null) => {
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

};

// TYP MH: mheard entry, returned to the caller to store
export const handleMheard = (json_data: JsonData, ctx: JsonContext): MheardType | undefined => {
        // D{"TYP":"MH","CALL":"OE1KFR-2","DATE":"2023-01-01","TIME":"00:00:41","PLT":33,"HW":10,"MOD":3,"RSSI":-44,"SNR":6}
        console.log("Mheard received!");

        const mheard = json_data as unknown as Mheard;

        console.log("Mheard Call: " + mheard.CALL);

        if (mheard.CALL === "XX0XXX-00") return;

        if (ctx.nodeCallRef.current === "") {
            console.log("MHANDLER: Node Call not set yet!");
            return;
        }

        if(mheard.CALL === ctx.nodeCallRef.current){
            console.log("MHANDLER: Warning! Mheard Call is own Node Call!");
            return;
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
        const new_mheard:MheardType = mapMheard(mheard, ctx.nodeCallRef.current, ctx.now_timestamp, hwName(mheard.HW));

        return (new_mheard);
};

// TYP CONFFIN: config sync of the node is finished
export const handleConfFin = (json_data: JsonData, ctx: JsonContext) => {
        LogS.log(0, "Config Finished received!");
        // set the config finished flag in the store. If the watchdog runs it sets the flag
        // itself as soon as the config is complete
        if (!ctx.wdHandlesConfFin) {
            BleConfigFinish.update(s => {
                s.BleConfFin = Date.now();
            });
        }

};

// TYP AL: answer to --applink [on|off]
export const handleAppLink = (json_data: JsonData) => {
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
};
