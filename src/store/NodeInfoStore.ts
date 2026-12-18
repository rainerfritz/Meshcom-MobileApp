// Node Info Store

import {Store} from "pullstate";

import {InfoData} from "../utils/AppInterfaces";

export const defaultInfoData:InfoData = {
    TYP: "I",
    FWVER: "0.0.0",
    CALL: "XX",
    ID: "00",
    HWID: 0,
    MAXV: 0,
    BLE: "none",
    BATP: 0,
    BATV: 0,
    GCB0: 0,
    GCB1: 0,
    GCB2: 0,
    GCB3: 0,
    GCB4: 0,
    GCB5: 0,
    CTRY: "none",
    BOOST: false,
    BPIN: 0
}

const NodeInfoStore = new Store({
    infoData: defaultInfoData
});

export default NodeInfoStore