import {createSelector} from 'reselect';
import type DevIDStore from './DevIDstore';
import type MsgStore from './MsgStore';
import type PosiStore from './PosiStore';
import type ConfigStore from './ConfStore';
import type ShouldConfStore from './ShouldConfNode';
import type RedirectChatStore from './RedirectChat';
import type PlatformStore from './PlatformStore';
import type AppActiveState from './AppActive';
import type MhStore from './MheardStore';
import type GpsDataStore from './GpsData';
import type WxDataStore from './WxData';
import type ScanI2CStore from './ScanI2CStore';
import type SensorSettingsStore from './SensorSettings';
import type BLEconnStore from './BLEconnected';
import type NodeInfoStore from './NodeInfoStore';
import type BleConfigFinish from './BLEConfFin';
import type WifiSettingsStore from './WifiSettings';

// state shape of a pullstate Store, so each selector is typed against its own store
type StateOf<T> = T extends { getRawState(): infer U } ? U : never;

// get selectors
export const getDevID = createSelector((state: StateOf<typeof DevIDStore>) => state, state => state.devID);

export const getMsgStore = createSelector((state: StateOf<typeof MsgStore>) => state, state => state.msgArr);

export const getPosiStore = createSelector((state: StateOf<typeof PosiStore>) => state, state => state.posArr);

export const getConfigStore = createSelector((state: StateOf<typeof ConfigStore>) => state, state => state.config);

export const getShouldConfStore = createSelector((state: StateOf<typeof ShouldConfStore>) => state, state => state.shouldConf);

export const getRedirChatStore = createSelector((state: StateOf<typeof RedirectChatStore>) => state, state => state.redirChat);

export const getPlatformStore = createSelector((state: StateOf<typeof PlatformStore>) => state, state => state.platformState);

export const getAppActiveState = createSelector((state: StateOf<typeof AppActiveState>) => state, state => state.active);

export const getMheards = createSelector((state: StateOf<typeof MhStore>) => state, state => state.mhArr);

export const getGpsData = createSelector((state: StateOf<typeof GpsDataStore>) => state, state => state.gpsData);

export const getWxData = createSelector((state: StateOf<typeof WxDataStore>) => state, state => state.wxData);

export const getScanResult = createSelector((state: StateOf<typeof ScanI2CStore>) => state, state => state.scanresult);

export const getSensorSettings = createSelector((state: StateOf<typeof SensorSettingsStore>) => state, state => state.sensorSettings);

export const getBLEconnStore = createSelector((state: StateOf<typeof BLEconnStore>) => state, state => state.ble_connected);

export const getDiscoAlertRequestCount = createSelector((state: StateOf<typeof BLEconnStore>) => state, state => state.discoAlertRequestCount);

export const getNodeInfoStore = createSelector((state: StateOf<typeof NodeInfoStore>) => state, state => state.infoData);

export const getBleConfFinish = createSelector((state: StateOf<typeof BleConfigFinish>) => state, state => state.BleConfFin);

export const getWifiSettings = createSelector((state: StateOf<typeof WifiSettingsStore>) => state, state => state.wifiSettings);
