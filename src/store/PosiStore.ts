import {Store} from "pullstate";
import { PosType } from "../utils/AppInterfaces";


const posArr_:PosType [] = [];

const PosiStore = new Store({
    posArr:posArr_
});

export default PosiStore