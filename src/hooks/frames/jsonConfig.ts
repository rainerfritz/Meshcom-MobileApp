// Handlers of the node config JSONs (TYP I, IS1, IS2, SE, SW, S2, SN, SN1, SN2, S1, SA) of a 0x44 frame.
// The JSON is already normalized, fields the firmware left out hold the store default.

import ConfigStore from '../../store/ConfStore';
import ShouldConfStore from '../../store/ShouldConfNode';
import {aprs_pri_symbols} from '../../store/AprsSymbols';
import {hwName} from '../../store/HwTable';
import SensorSettingsStore from '../../store/SensorSettings';
import { SensorSettings, WifiSettings, InfoData, NodeSettings, AprsSettings, SensorSettingsS1, WifiSettings2, NodeSettingsS1, NodeSettingsS2, InfoDataS1, InfoDataS2 } from '../../utils/AppInterfaces';
import { splitSn2 } from '../../utils/NodeSettingsS2';
import ConfigObject from '../../utils/ConfigObject';
import NodeInfoStore from '../../store/NodeInfoStore';
import WifiSettingsStore from '../../store/WifiSettings';
import NodeSettingsStore from '../../store/NodeSettingsStore';
import LogS from '../../utils/LogService';
import AprsSettingsStore from '../../store/AprSettingsStore';
import NodeSettingsStoreS1 from '../../store/NodeSettingsStoreS1';
import NodeInfoStoreS1 from '../../store/NodeInfoStoreS1';
import NodeInfoStoreS2 from '../../store/NodeInfoStoreS2';
import SensorSettingsS1Store from '../../store/SensorSettingsS1';
import WifiSettingsStore2 from '../../store/WiFiSettings2';
import { JsonContext, JsonData } from "./jsonContext";

// TYP I: node info
export const handleInfo = (json_data: JsonData, ctx: JsonContext) => {

        LogS.log(0, "NodeInfo Data received!");
        const info_data = json_data as unknown as InfoData;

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
        ctx.nodeCallRef.current = callsign;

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

};

// TYP IS1: node info S1
export const handleInfoS1 = (json_data: JsonData) => {
        //{"TYP":"IS1","BDATE":"20260925-110603"}
        LogS.log(0, "NodeInfo S1 Data received!");

        const info_data_s1 = json_data as unknown as InfoDataS1;

        console.log("Build Date: " + info_data_s1.BDATE);

        // update node info S1 store
        NodeInfoStoreS1.update(s => {
            s.infoDataS1 = info_data_s1;
        });

};

// TYP IS2: node info S2
export const handleInfoS2 = (json_data: JsonData) => {
        //{"TYP":"IS2","CHG":"charging","CHGMA":312}
        LogS.log(0, "NodeInfo S2 Data received!");

        const info_data_s2 = json_data as unknown as InfoDataS2;

        console.log("Charge state: " + info_data_s2.CHG + " " + info_data_s2.CHGMA);

        NodeInfoStoreS2.update(s => {
            s.infoDataS2 = info_data_s2;
        });

};

// TYP SE: sensor settings
export const handleSensorSettings = (json_data: JsonData) => {
        LogS.log(0, "Sensor Settings received!");

        const sensor_settings = json_data as unknown as SensorSettings;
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


};

// TYP SW: wifi settings
export const handleWifiSettings = (json_data: JsonData) => {
        LogS.log(0, "Wifi Settings received!");
        //{"TYP":"SW", "SSID":"string up to 30 chars?", "IP":"192.168.1.123", "GW":"192.168.1.1", "DNS":"192.168.1.1", "SUB":"255.255.255.0"}

        const wifi_settings = json_data as unknown as WifiSettings;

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

};

// TYP S2: wifi settings 2
export const handleWifiSettings2 = (json_data: JsonData) => {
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
        const wifi_settings_2 = json_data as unknown as WifiSettings2;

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
};

// TYP SN: node settings
export const handleNodeSettings = (json_data: JsonData) => {
        //{"TYP":"SN","GW":false,"DISP":true,"BTN":false,"MSH":true,"GPS":false,"TRACK":false,"UTCOF":28.2730,"TXP":22,
        //"MQRG":433.175,"MSF":11,"MCR":6,"MBW":250,"GWNPOS":false}

        LogS.log(0, "Node Settings received!");

        const node_settings = json_data as unknown as NodeSettings;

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

};

// TYP SN1: node settings S1
export const handleNodeSettingsS1 = (json_data: JsonData) => {
        //{"TYP":"SN1","VIA":true,"VIACALL":"OE1KFR-12","WSPWD":"","ASYM":false,"TZ":"CET-1CEST,M3.5.0,M10.5.0/3"}
        LogS.log(0, "Node Settings S1 received!");

        const node_settings_s1 = json_data as unknown as NodeSettingsS1;

        console.log("VIA: " + node_settings_s1.VIA);
        console.log("VIACALL: " + node_settings_s1.VIACALL);

        // update nodesettings S1 store
        NodeSettingsStoreS1.update(s => {
            s.nodeSettingsS1 = node_settings_s1;
        });

};

// TYP SN2: node settings S2
export const handleNodeSettingsS2 = (json_data: JsonData) => {
        //{"TYP":"SN2","GWS":"","BLED":true,"CHGLED":true,"BLEDS":false,"NCON":false,"KISS":0,"BEEP":false}
        // comes right after SN1, its keys are merged into the SN and SN1 stores
        LogS.log(0, "Node Settings S2 received!");

        const parts = splitSn2(json_data as unknown as NodeSettingsS2);

        NodeSettingsStore.update(s => {
            Object.assign(s.nodeSettings, parts.sn);
        });
        NodeSettingsStoreS1.update(s => {
            Object.assign(s.nodeSettingsS1, parts.s1);
        });

};

// TYP S1: sensor settings S1
export const handleSensorSettingsS1 = (json_data: JsonData) => {
        LogS.log(0, "Sensor Settings S1 received!");
        // update the SensorSettingsS1Store with the new settings

        const sensor_settings_s1 = json_data as unknown as SensorSettingsS1;
        console.log("Sensor Settings S1: " + JSON.stringify(sensor_settings_s1));
        console.log("INA226: " + sensor_settings_s1.INA226);
        console.log("SHUNT: " + sensor_settings_s1.SHUNT);
        console.log("IMAX: " + sensor_settings_s1.IMAX);
        console.log("SAMP: " + sensor_settings_s1.SAMP);

        SensorSettingsS1Store.update(s => {
            s.sensorSettingsS1 = sensor_settings_s1;
        });
};

// TYP SA: APRS settings
export const handleAprsSettings = (json_data: JsonData) => {
        //{"TYP":"SA","ATXT":"none","SYMID":"/","SYMCD":"#"}
        LogS.log(0, "APRS Settings received!");

        const aprs_settings = json_data as unknown as AprsSettings;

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

};
