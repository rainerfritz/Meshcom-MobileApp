// Node Info S2 Pullstate Store (third node info json, battery charge state)

import {Store} from "pullstate";

import {InfoDataS2} from "../utils/AppInterfaces";

// TYP "" = not received from the node (board without a PMU that reports the charge state),
// set to "IS2" when the node sends it. The Info page shows the charge state only then.
export const defaultInfoDataS2:InfoDataS2 = {
    TYP: "",
    CHG: ""
}

const NodeInfoStoreS2 = new Store({
    infoDataS2: defaultInfoDataS2
});

export default NodeInfoStoreS2
