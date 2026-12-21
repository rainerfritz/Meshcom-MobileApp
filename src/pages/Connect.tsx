import { IonButton, IonContent, IonHeader, IonPage, IonTitle, IonToolbar,
  IonAlert, useIonViewDidEnter, isPlatform, IonLoading, IonModal,
IonButtons, IonItem, IonLabel, IonInput, IonIcon, IonText,
IonToggle, IonSpinner, IonSegment, IonSegmentButton} from '@ionic/react';
import { keyOutline, trashOutline, checkmarkCircle, closeCircle, radioOutline, bluetoothOutline, wifiOutline } from 'ionicons/icons';

import './Connect.css';


import { useEffect, useRef, useState } from 'react';
import { BleClient, ScanResult } from '@capacitor-community/bluetooth-le';
import {useBLE} from '../hooks/BleHandler';
import { useMSG } from '../hooks/MessageHandler';
import { DevIDStore } from '../store';
import { useNavigate, useLocation } from "react-router-dom";
import ShouldConfStore from '../store/ShouldConfNode';
import RedirectChatStore from '../store/RedirectChat';
import PlatformStore from '../store/PlatformStore';
import { LocalNotifications } from '@capacitor/local-notifications';
import ConfigStore from '../store/ConfStore';
import { ConfType } from '../utils/AppInterfaces';
import { AlertCard } from '../components/AlertCard';
import { SignalBars } from '../components/SignalBars';
import { compareBleNodes, bleNodeCallsign } from '../utils/Callsign';
import { advLocalName, meshcomManufacturerName } from '../utils/BleAdvertisement';
import ScanDiagnostics from '../utils/ScanDiagnostics';
import AppActiveState  from '../store/AppActive';
import { App } from '@capacitor/app';
import { ConnectionStatus, Network } from '@capacitor/network';
import { Capacitor, PluginListenerHandle } from '@capacitor/core';
import { ForegroundService } from '@capawesome-team/capacitor-android-foreground-service';
import { FGS_BUTTON_EXIT } from '../utils/ForegroundServiceManager';
import { bleNeedsLocationOnThisPhone } from '../utils/BleLocation';
import { PhonePosResult, phonePosText, nodeHasNoPosition } from '../utils/GeoError';
import ConfigSyncWatchdog, { SyncProgress } from '../utils/ConfigSyncWatchdog';
import { ConfigSyncRetry } from '../components/ConfigSyncRetry';
import TransportStore from '../transport/TransportStore';
import { BleTransport } from '../transport/BleTransport';
import { LanLink, LanEnd, LanNodeInfo, LanState } from '../transport/applink/LanLink';
import { LanNodesView, LanOfferCard } from '../components/AppLinkCard';
import LanLinkStore, { lanLinkControl } from '../store/LanLinkStore';
import { APP_SETTING_APPLINK_AUTO_RECONNECT } from '../utils/AppSettingKeys';
import WifiSettingsStore from '../store/WifiSettings';
import { AlStatus, overLanPlan } from '../transport/applink/AppLinkStatus';
import BLEconnStore from '../store/BLEconnected';
import DatabaseService from '../DBservices/DataBaseService';
import ConfigObject from '../utils/ConfigObject';
import MheardStaticStore from '../utils/MheardStaticStore';
import BleConfigFinish from '../store/BLEConfFin';
import NodeSettingsStoreS1, { defaultNodeSettingsS1 } from '../store/NodeSettingsStoreS1';
import NodeSettingsStore from '../store/NodeSettingsStore';
import SensorSettingsS1Store from '../store/SensorSettingsS1';
import NodeInfoStore from '../store/NodeInfoStore';
import NodeInfoStoreS1, { defaultInfoDataS1 } from '../store/NodeInfoStoreS1';
import NodeInfoStoreS2, { defaultInfoDataS2 } from '../store/NodeInfoStoreS2';
import UpdateFW from '../store/UpdtFW';
import { RECOMMENDED_FW_VERSION, isFwOlderThan } from '../utils/FwVersion';
import { usePhoneGps } from '../utils/PhoneGps';
import DataBaseService from '../DBservices/DataBaseService';
import NotifyMsgState from '../store/NotifyMsg';
import LogS from '../utils/LogService';
import TimeSyncManager from '../utils/TimeSyncService';
import AutoReconnectManager, { ReconnectProbe, advertHits, trimAdvertTimes } from '../utils/AutoReconnectManager';
import ReconnectStore from '../store/ReconnectStore';
import { markConnected } from '../utils/ReconnectPersist';
import PinPromptStore from '../store/PinPromptStore';
import { mc5Frame, mc5HelloSent } from '../mc5/app';
import { isPinRejectDrop, pinRejectText } from '../utils/PinReject';
import { APP_SETTING_AUTO_RECONNECT, APP_SETTING_LAST_DEVICE } from '../utils/AppSettingKeys';



export interface ScanRes {
  devName:string,
  rssi_:string,
  dev_id_:string
}

// internal live scan entry: the smoothed RSSI and when we heard the device last
interface ScanEntry {
  res: ScanRes,
  rssi: number,
  lastSeen: number,
  nameFromMf: boolean,
  recent: number[]   // arrival times of the latest adverts, for the hit rate
}


// message of a caught value, undefined if it carries none
const errMessage = (error: unknown): string | undefined =>
  typeof error === "object" && error !== null && "message" in error && typeof error.message === "string" ? error.message : undefined;

const Tab1: React.FC = () => {


    /**
   * RAK Services and Characteristics:
   * UUID OTA FW Update: 00001530-1212-efde-1523-785feabcd123
   * UUID Nordic BLE UART: 6e400001-b5a3-f393-e0a9-e50e24dcca9e
   * UUID Nordic UART RX Characteristic: 6e400003-b5a3-f393-e0a9-e50e24dcca9e
   * UUID Nordic UART TX Characteristic: 6e400002-b5a3-f393-e0a9-e50e24dcca9e
   * 
   * https://real-world-systems.com/docs/UUIDs.html
   */

  const RAK_BLE_UART_SERVICE = '6e400001-b5a3-f393-e0a9-e50e24dcca9e';
  const RAK_BLE_UART_RXCHAR = '6e400003-b5a3-f393-e0a9-e50e24dcca9e';
  const BLE_CONNECT_TIMEOUT = 15000; // connect timeout of a manual connect
  const REC_CONNECT_TIMEOUT = 10000; // connect timeout inside a reconnect cycle, the node was heard just before
  const ANDROID_GATT_RETRY_DELAY = 1500; // android: pause before the one silent retry of a manual connect that failed with GATT 133
  const ANDROID_POST_SCAN_DELAY = 300; // android: pause between the stop of the scan and the connect, the stack needs a moment to leave the scan
  const SCAN_REFRESH_MS = 1000; // how often the live scan publishes its results to the list
  const SCAN_STALE_MS = 20000; // a device we did not hear for this long leaves the list (some nodes advertise only every few seconds)
  const SCAN_DIAG_MS = 10000; // interval of the [SCAN] diagnostic lines in the log
  const RSSI_SMOOTHING = 0.4; // weight of a new RSSI value, the RSSI of a node jumps by some dB between packets
  const BLE_RECONNECT_DELAY = 2500; // min. ms between a BLE disconnect and the next connect (android needs time to tear down the old connection)
  const TIMESYNC_INTERVAL = 20000; // 20 seconds interval for timesync
  const SYNC_DIALOG_MIN_MS = 2000; // minimum time the config sync dialog stays on screen

  const [scanDevices, setScanDevices] = useState<ScanRes[]>([]);
  const ble_scan_devices = useRef<ScanRes[]>([]); // scan devices ref for reconnect etc.
  const ble_scan_ongoing = useRef<boolean>(false);  // scan ongoing flag, avoid multiple scans at once
  const isAppActive_Ref = useRef<boolean>(false);
  const [connFlag, setConnFlag] = useState<boolean>(false);
  const [connecting, setConnecting] = useState<boolean>(false);  // connect attempt running (until the setup is done or failed)
  const connInProgress = useRef<boolean>(false);  // Flag to avoid multiple connect attempts
  const bleConnT0 = useRef<number | null>(null);  // start time of the last connect attempt (BLE diagnostics)
  const lastBleDiscoTs = useRef<number | null>(null);  // time of the last BLE disconnect, used for the reconnect delay

  // live scan: results are collected in a map by device ID and published to the list once a second
  const scan_map = useRef<Map<string, ScanEntry>>(new Map());
  const scan_running = useRef<boolean>(false);
  const scan_refresh_timer = useRef<number | null>(null);
  const scan_diag = useRef<ScanDiagnostics>(new ScanDiagnostics());  // counts the adverts of the MeshCom nodes
  const scan_diag_timer = useRef<number | null>(null);
  const scan_queue = useRef<Promise<void>>(Promise.resolve());  // start and stop run one after the other
  const [isScanning, setIsScanning] = useState<boolean>(false);
  const showMConly_ref = useRef<boolean>(true);

  // the scan only runs while the Connect tab is shown, see the scan effect
  const location = useLocation();
  const pageActive = location.pathname.replace(/\/+$/, "") === "/connect";
  const pageActive_ref = useRef<boolean>(pageActive);
  pageActive_ref.current = pageActive;


  // store device id
  //const devID_s = useStoreState(DevIDStore, getDevID);
  const [devID_s, setDevIDs] = useState<string>("");

  // AppLink (LAN): the link in use, its state for the LAN card
  const lanLink = useRef<LanLink | null>(null);
  const lanWasUp = useRef<boolean>(false);     // the current LAN link got its first login (markLinkUp was done)
  const lanResumed = useRef<boolean>(false);   // the LAN link came back after a drop: no popups, no redirect
  const lanPwd = useRef<string>("");           // password of the current LAN link, stored with the node after the login
  const lanCall = useRef<string>("");          // callsign from the login challenge
  const [lanState, setLanState] = useState<LanState>("idle");
  const [lanNode, setLanNode] = useState<LanNodeInfo>({});
  const [lanEnd, setLanEnd] = useState<LanEnd | null>(null);
  // address of the node the LAN link is for
  const [lanHost, setLanHost] = useState<string>("");
  // the Connect tab shows the Bluetooth nodes or the nodes over LAN
  const [connView, setConnView] = useState<"ble" | "lan">("ble");
  const connViewRef = useRef<"ble" | "lan">("ble");
  connViewRef.current = connView;
  // auto reconnect of the LAN link: on by default, stored in the DB
  const [lanAutoRec, setLanAutoRec] = useState<boolean>(true);
  const lanAutoRecRef = useRef<boolean>(true);

  //show set config Alert state
  const setConfAl = ShouldConfStore.useState(s => s.shouldConf);
  // popup "node has no position" after the config sync, and the result of taking the phone position from it
  const [shNoPos, setShNoPosState] = useState<boolean>(false);
  const shNoPosRef = useRef<boolean>(false);
  const setShNoPos = (v: boolean) => { shNoPosRef.current = v; setShNoPosState(v); };
  const [noPosResult, setNoPosResult] = useState<PhonePosResult | null>(null);

  //config from sate store
  const config_s:ConfType = ConfigStore.useState(s => s.config);

  // redirect to chat if config is set
  const shRedirChat = RedirectChatStore.useState(s => s.redirChat);

  // remember we loaded on startup settings screen
  const didrun = useRef<boolean>(false);

  // manual disconnect ref to know if we disco ble manually
  const manual_ble_disco  = useRef<boolean>(false);

  // trigger when node finished sending config (Jsons plus Textmessages)
  const nodeConfFin = BleConfigFinish.useState(s => s.BleConfFin);
  // show loading indicator till we get the bleconfig finish state
  const [shLoadConf, setShLoadConf] = useState<boolean>(false);
  // progress of the config sync watchdog, shown while missing config data is requested again
  const [syncProgress, setSyncProgress] = useState<SyncProgress | null>(null);
  // the sync dialog stays at least SYNC_DIALOG_MIN_MS on screen, so the user can read it
  const syncShownAt = useRef<number | null>(null);
  const syncHideTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  // CONFFIN arrived while the app was in the background, we go to the chat when it comes back
  const confFinInBackground = useRef<boolean>(false);

  // auto reconnect. wasConnected: we were fully connected to a node (set after the setup, reset on disconnect).
  // Only the loss of such a connection starts a reconnect cycle, a connect that failed does not.
  const wasConnected = useRef<boolean>(false);
  // the link was lost, or a running cycle was stopped, while the app was in the background: the cycle starts when it comes back
  const pendingReconnect = useRef<boolean>(false);
  // the silent connect used by the reconnect cycle. Replaced on every render, so the callback registered
  // once at mount always calls the current one
  const reconnectConnectFn = useRef<(devID: string) => Promise<boolean>>(async () => false);
  const fgsButtonFn = useRef<(buttonId: number) => Promise<void>>(async () => {});
  const recState = ReconnectStore.useState(s => s.state);
  const recEnabled = ReconnectStore.useState(s => s.enabled);
  const recColdStart = ReconnectStore.useState(s => s.coldStartPending);
  const recResult = ReconnectStore.useState(s => s.lastResult);


  // send and parse message functions
  const {sendDV, sendTxtCmdNode, updateDevID, updateBLEConnected, syncTimestampToDevice} = useBLE();
  const {parseMsg, resetNodeCall} = useMSG();

  // phonegps hook
  const {setCurrPosGPS} = usePhoneGps();

  const navigate = useNavigate();

  // platform detection
  const pltfrm = useRef<string>("");

  // alertcard handling
  const [shAlertCard, setShAlertCard] = useState<boolean>(false);
  const [alHeader, setAlHeader] = useState<string>("");
  const [alMsg, setAlMsg] = useState<string>("");

  // get current AppState
  const isAppActive = AppActiveState.useState(s => s.active);

  // flag that we can notify on new messages. no notify when stored messages are read on ble connect 
  const canNotify = useRef<boolean>(false);


  // Toggle for MC only Devices to filter at BLE scan
  const [showMConly, setShowMConly] = useState<boolean>(true);

  // PIN management modal
  const [shPinModal, setShPinModal] = useState<boolean>(false);
  const pinModalDevice = useRef<ScanRes | null>(null);
  const [pinModalCurrentPin, setPinModalCurrentPin] = useState<string>("");
  const [pinInputVal, setPinInputVal] = useState<string>("");
  // why the PIN dialog was opened by the app (the node did not accept the PIN), null: opened by the user
  const [pinModalReason, setPinModalReason] = useState<string | null>(null);
  // PIN reject detection (utils/PinReject): when the hello went out on this link and whether the node sent anything since
  const helloAt = useRef<number | null>(null);
  const rxSinceHello = useRef<boolean>(false);
  // name of the node of the current BLE link, for the PIN dialog (its scan entry is removed at the connect)
  const connDevName = useRef<string>("");



  // The notification permission request of the mount. Android shows only one permission dialog at a time and
  // denies a second request at once: on a fresh install BleClient.initialize (Nearby devices) failed with
  // "Permission denied" while the notification dialog was open. The scan waits for this request first.
  const notifyPermReq = useRef<Promise<void>>(Promise.resolve());

  // setup local notifications. we need to get permission from user/os first
  const getNotifyPermission = async () => {
    if((await LocalNotifications.requestPermissions()).display === 'granted'){
      LogS.log(0, "Local Notification allowed");
      // create the Android sound channels here too (not only on entering Chat) so they
      // exist as soon as permission is granted, regardless of which tab is opened first
      if (isPlatform('android')) {
        try {
          await LocalNotifications.createChannel({
            id: '1',
            name: 'channel1',
            importance: 4,
            visibility: 1,
            vibration: true,
            sound: 'morse_r.wav'
          });
          await LocalNotifications.createChannel({
            id: 'silent',
            name: 'channel_silent',
            importance: 3,
            visibility: 1,
            vibration: false,
            sound: ''
          });
        } catch (e) {
          LogS.log(0, "Failed to create Android notification channels: " + e);
        }
      }
    }
  }

  // clear notification method
  const clearNotifies = async () => {
    const pendingNotifies = await LocalNotifications.getPending();

    if(pendingNotifies.notifications.length > 0){
      console.log("Pending Notifies: " + pendingNotifies.notifications.length);
      await LocalNotifications.cancel(pendingNotifies);
    }
  }

  // Android 11 and older: the BLE scan needs the location services switched on, else it finds nothing without an error.
  // Android 12 and newer scan without location (neverForLocation), there is nothing to check (see BleLocation.ts).
  const locSettingsOpenedAt = useRef<number>(0);
  const checkLocSettingAndroid = async () => {
    if (!(await bleNeedsLocationOnThisPhone())) return;
    const loc_enabled = await BleClient.isLocationEnabled();
    if (loc_enabled) return;
    LogS.log(1, "Android 11 or older and location services disabled, the BLE scan cannot find nodes");
    // mount and the first scan both check: open the settings only once
    if (Date.now() - locSettingsOpenedAt.current < 10_000) return;
    locSettingsOpenedAt.current = Date.now();
    setAlHeader("Location services needed");
    setAlMsg("On Android 11 and older, Bluetooth can only find nodes while the location services are switched on.");
    setShAlertCard(true);
    await BleClient.openLocationSettings();
  }


  

  // on app mount we ask for local notification permission. Detect platform, DB init and clear old notifications
  useEffect(()=>{

    notifyPermReq.current = getNotifyPermission().catch((e) => {
      LogS.log(1, "Notification permission request failed: " + e);
    });

    // clear old notifications when the app loads
    clearNotifies();

    if(isPlatform('ios')){
      console.log("Running on iOS");
      pltfrm.current = "ios";
    }

    if(isPlatform('android')){
      console.log("Running on Android");
      pltfrm.current = "android";
    }

    if(isPlatform('pwa')){
      console.log("Running on pwa");
      pltfrm.current = "pwa";
    }

    if(isPlatform('mobileweb')){
      console.log("Running on mobileweb");
      pltfrm.current = "mobileweb";
    }

    if(isPlatform('desktop')){
      console.log("Running on desktop");
      pltfrm.current = "desktop";
    }

    // update pullstate platform
    PlatformStore.update(s => {
      s.platformState = pltfrm.current;
    });

    if(pltfrm.current === "android"){
      // check if location services are enabled
      checkLocSettingAndroid();
    }

  }, []);


  // Lifecycle log and the callbacks of the reconnect cycle. The cycle scans and connects through this page,
  // so it needs it mounted. The page is not expected to unmount while the app runs. If it does, the scan and the
  // callbacks are gone and the log line shows when and in which state it happened.
  useEffect(() => {
    LogS.log(0, "[LIFECYCLE] Connect tab mounted");

    AutoReconnectManager.getInstance().register({
      probeFn: (devID) => probeNode(devID),
      connectFn: (devID) => reconnectConnectFn.current(devID),
    });

    // buttons of the foreground service notification (android)
    let fgsListener: PluginListenerHandle | null = null;
    if (Capacitor.getPlatform() === 'android') {
      ForegroundService.addListener('buttonClicked', (ev) => { fgsButtonFn.current(ev.buttonId); })
        .then((h) => { fgsListener = h; });
    }

    return () => {
      LogS.log(1, "[LIFECYCLE] Connect tab UNMOUNTED, connected: " + BLEconnStore.getRawState().ble_connected
        + ", reconnect: " + ReconnectStore.getRawState().state
        + ", scan running: " + scan_running.current
        + ", connect in progress: " + connInProgress.current);
      AutoReconnectManager.getInstance().unregister();
      fgsListener?.remove();
    };
  }, []);


  // A cycle ended without connection: the user got the alert and knows. The marker for the cold start reconnect is
  // cleared, otherwise every app start would search for the node again. It stays set only while nobody saw the link
  // end (the app was killed), or while the cycle still runs / waits for the app to come back.
  useEffect(() => {
    if (recResult !== null) {
      LogS.log(0, "[RECONNECT] cycle ended without connection (" + recResult + "), no reconnect after a cold start");
      markConnected(false);
    }
  }, [recResult]);


  // Cold start: the app was ended while a connection was up (the DB marker says so, App.tsx sets coldStartPending).
  // One reconnect cycle starts here. It does not scan by itself: the cycle only listens to the scan of this page, which the
  // scan effect below starts and stops as always, so the two never overlap. The flag is consumed first, so a re-render
  // or a second mount cannot start the cycle twice.
  useEffect(() => {
    if (!recColdStart || !isAppActive) return;

    ReconnectStore.update(s => {
      s.coldStartPending = false;
    });
    const rs = ReconnectStore.getRawState();
    if (BLEconnStore.getRawState().ble_connected || connInProgress.current) {
      LogS.log(0, "[RECONNECT] cold start: already connected or connecting, no cycle");
      return;
    }
    LogS.log(0, "[RECONNECT] cold start: starting the cycle for " + rs.lastDeviceId);
    AutoReconnectManager.getInstance().start(rs.lastDeviceId);
  }, [recColdStart, isAppActive]);


  // remember the app did run. The scan itself is driven by the scan effect below
  useIonViewDidEnter(() => {
    if (!didrun.current) {
      didrun.current = true;
    }
  });


  // actions when app goes or comes from background
  useEffect(() => {
    // set REF to current state
    isAppActive_Ref.current = isAppActive;
    // the config sync watchdog has a time limit for the background
    ConfigSyncWatchdog.getInstance().setAppActive(isAppActive);

    // the config finished while we were in the background, so the chat redirect was skipped
    if (isAppActive && confFinInBackground.current) {
      confFinInBackground.current = false;
      if (nodeConfFin > 0 && !setConfAl && !shNoPosRef.current) {
        LogS.log(0, "Connect - Config finished in background, redirect to chat");
        navigate("/chat");
      }
    }
    //App did run already and is not fresh started
    if (didrun.current) {
      console.log("Connect - App active: " + isAppActive_Ref.current);
      LogS.log(0, "App active: " + isAppActive_Ref.current);

      // if the app goes to background stop the timesync
      if (!isAppActive_Ref.current) {
        TimeSyncManager.getInstance().stopSync();
        LogS.log(0, "Connect - App in background, stop TimeSync");

        // a reconnect cycle does not run in the background (scan and timers are not reliable there).
        // It starts again when the app comes back
        if (AutoReconnectManager.getInstance().isRunning()) {
          LogS.log(0, "[RECONNECT] app in background, cycle stopped, resumes when the app is active");
          AutoReconnectManager.getInstance().stop();
          pendingReconnect.current = true;
        }
      } else {
        // if the app comes back to foreground we start the timesync again
        // a LAN link paused in the background is not up yet: its TimeSync starts after the config sync
        if (connFlag && lanLink.current?.state !== "paused") {
          LogS.log(0, "Connect - App active and connected, start TimeSync");
          TimeSyncManager.getInstance().startSync(devID_s, TIMESYNC_INTERVAL);
        }

        // the link may have been lost while we were in the background
        resumeReconnect();
      }
    }
  }, [isAppActive]);


  // The app is in the foreground again: start the reconnect cycle if the link was lost in the meantime
  const resumeReconnect = async () => {
    const rs = ReconnectStore.getRawState();
    LogS.log(0, "[LIFECYCLE] app active, connected: " + BLEconnStore.getRawState().ble_connected
      + ", Connect tab mounted, reconnect: " + rs.state + ", enabled: " + rs.enabled
      + ", pending: " + pendingReconnect.current + ", last node: " + rs.lastDeviceId);

    // a LAN link reconnects by itself (LanLink.resumeLink), the BLE checks below do not apply to it
    if (lanLink.current) return;

    if (!rs.enabled || rs.lastDeviceId === "") {
      pendingReconnect.current = false;
      return;
    }

    // Android can freeze the JS while the app is in the background: the disconnect callback then never arrives
    // and the app still thinks it is connected. Ask the system if the node is really connected.
    if (BLEconnStore.getRawState().ble_connected && pltfrm.current === "android") {
      const devID = ConfigObject.getBleDevId();
      try {
        const connected = await BleClient.getConnectedDevices([RAK_BLE_UART_SERVICE]);
        const alive = connected.some((d) => d.deviceId === devID);
        if (!alive) {
          LogS.log(1, "[RECONNECT] app thinks it is connected, but the link is gone. Running the disconnect handling");
          await onDisconnect(devID);
        }
      } catch (error) {
        LogS.log(1, "[RECONNECT] could not check the connected devices: " + error);
      }
      return;
    }

    if (pendingReconnect.current && !BLEconnStore.getRawState().ble_connected && !connInProgress.current) {
      pendingReconnect.current = false;
      AutoReconnectManager.getInstance().start(rs.lastDeviceId);
    }
  }


  // async timeout function for BLE scan
  const sleep = (ms: number) => {
    return new Promise(resolve => setTimeout(resolve, ms));
  }


  /**
   * BLE Library Doc: https://github.com/capacitor-community/bluetooth-le
   */

  // make sure BLE is initialized and usable on the phone before a scan
  const initBleForScan = async () => {
    if (pltfrm.current === "android") {
      await BleClient.initialize({ androidNeverForLocation: true });
    }
    if (pltfrm.current === "ios") {
      await BleClient.initialize();
    }

    // check if BLE is enabled
    const ble_enabled = await BleClient.isEnabled();
    LogS.log(0, "BLE enabled on phone: " + ble_enabled);

    if (!ble_enabled) {
      // alert that BLE is not enabled - iOS comes with alert message, check android
      LogS.log(1, "BLE not enabled on phone!");

      if (pltfrm.current === "android") {
        setAlHeader("Bluetooth is not enabled!");
        setAlMsg("Please enable BT");
        setShAlertCard(true);
      }
    }

    // only Android 11 and older need the location services for the scan
    if (pltfrm.current === "android") {
      await checkLocSettingAndroid();
    }
  }

  // a scan result arrives: update the entry of the device
  const handleScanResult = (result: ScanResult) => {
    scan_diag.current.anyResult();

    const id = result.device.deviceId;
    const old = scan_map.current.get(id);

    // the manufacturer data of a MeshCom node carries its name (key 17229 = "MC"). A node whose local name does not fit
    // into the advert is known only by it, so it is evaluated before the check for a name below
    const mfName = meshcomManufacturerName(result.manufacturerData);

    // only devices with a name are of interest
    let devName = result.device.name;
    if (!devName && pltfrm.current === "android") {
      // android fills device.name from a name cache of the stack, which is empty for some adverts (e.g. right after a
      // GATT connection was closed). Without this the node would count as "not heard" although it is received.
      devName = advLocalName(result.rawAdvertisement) ?? old?.res.devName;
    }
    if (!devName && !mfName) return;

    let blename = mfName ?? devName!.toString();
    let nameFromMf = mfName !== null;
    const ble_rssi = result.rssi ?? -127;

    // an advertisement without manufacturer data must not throw away the callsign we already know
    if (old && old.nameFromMf && !nameFromMf) {
      blename = old.res.devName;
      nameFromMf = true;
    }

    // diagnostics: adverts of MeshCom nodes and of the node we reconnect to
    if (nameFromMf || blename.startsWith("MC-") || id === ReconnectStore.getRawState().lastDeviceId) {
      scan_diag.current.nodeResult(id, blename, Date.now(), ble_rssi, !!result.device.name);
    }

    const rssi = old ? old.rssi + (ble_rssi - old.rssi) * RSSI_SMOOTHING : ble_rssi;

    // arrival times of the latest adverts. Only the window of the hit rate is kept
    const now = Date.now();
    const recent = old ? old.recent : [];
    recent.push(now);
    trimAdvertTimes(recent, now);

    scan_map.current.set(id, {
      res: { devName: blename, rssi_: Math.round(rssi).toString(), dev_id_: id },
      rssi: rssi,
      lastSeen: now,
      nameFromMf: nameFromMf,
      recent: recent
    });
  }

  // publish the collected scan results to the list. Devices we did not hear for a while are dropped
  const refreshScanList = () => {
    const now = Date.now();

    scan_map.current.forEach((entry, id) => {
      if (now - entry.lastSeen > SCAN_STALE_MS) scan_map.current.delete(id);
    });

    const all: ScanRes[] = Array.from(scan_map.current.values()).map((e) => ({ ...e.res, rssi_: Math.round(e.rssi).toString() }));
    // sorted by callsign, so OE1KFR-1 and OE1KFR-2 stand together although the node id in front differs
    all.sort((a, b) => compareBleNodes(a.devName, b.devName));
    ble_scan_devices.current = all;

    // filter if we want to see only MC devices
    setScanDevices(showMConly_ref.current ? all.filter((dev) => dev.devName.startsWith("MC-")) : all);
  }

  // queue a start or stop of the scan, so they never overlap
  const enqueueScan = (task: () => Promise<void>) => {
    scan_queue.current = scan_queue.current.then(task).catch(() => { });
    return scan_queue.current;
  }

  // one [SCAN] line per MeshCom node every SCAN_DIAG_MS: tells when and why a node was not in the list
  const logScanDiag = () => {
    const lastId = ReconnectStore.getRawState().lastDeviceId;
    const watch = lastId !== ""
      ? [{ id: lastId, label: scan_map.current.get(lastId)?.res.devName ?? lastId }]
      : [];
    for (const line of scan_diag.current.report(Date.now(), SCAN_STALE_MS, watch)) {
      LogS.log(0, line);
    }
  }

  // start the scan, it runs until stopLiveScan. Results come in continuously
  const startLiveScan = async () => {
    if (scan_running.current) return;

    LogS.log(0, "Scanning BLE Devices");

    try {
      // no BLE permission request while the notification dialog is still open (see notifyPermReq)
      await notifyPermReq.current;
      await initBleForScan();

      scan_diag.current.start(Date.now());

      await BleClient.requestLEScan(
        {
          services: [],
          optionalServices: [],
          allowDuplicates: true,  // without it iOS reports every device once and the RSSI would never update
        },
        handleScanResult
      );

      scan_running.current = true;
      ble_scan_ongoing.current = true;
      setIsScanning(true);
      refreshScanList();
      scan_refresh_timer.current = window.setInterval(refreshScanList, SCAN_REFRESH_MS);
      if (scan_diag_timer.current !== null) window.clearInterval(scan_diag_timer.current);
      scan_diag_timer.current = window.setInterval(logScanDiag, SCAN_DIAG_MS);

    } catch (error) {
      LogS.log(1, "Error on BLE Scan! " + error);
      // a reconnect cycle cannot hear the node without a scan
      AutoReconnectManager.getInstance().scanFailed();
      setIsScanning(false);
      setAlHeader("Error on BLE Scan!");
      const err_msg = (error as Error).message;
      if(err_msg.includes("Permission")){
        if (await bleNeedsLocationOnThisPhone()) {
          setAlMsg("Please allow Location and enable Location Services and Bluetooth!");
          checkLocSettingAndroid();
        } else {
          setAlMsg(pltfrm.current === "android"
            ? "Please allow Nearby devices for MeshCom and enable Bluetooth!"
            : "Please allow Bluetooth for MeshCom and enable Bluetooth!");
        }
      } else {
        setAlMsg(err_msg);
      }
      setShAlertCard(true);
    }
  }

  // stop the scan. The list keeps its last state
  const stopLiveScan = async () => {
    if (scan_refresh_timer.current !== null) {
      window.clearInterval(scan_refresh_timer.current);
      scan_refresh_timer.current = null;
    }
    if (scan_diag_timer.current !== null) {
      window.clearInterval(scan_diag_timer.current);
      scan_diag_timer.current = null;
    }
    ble_scan_ongoing.current = false;
    setIsScanning(false);

    if (!scan_running.current) return;
    scan_running.current = false;

    try {
      await BleClient.stopLEScan();
      LogS.log(0, "Stopped Scanning");
    } catch (error) {
      LogS.log(1, "Error on stopping the BLE Scan! " + error);
    }
  }


  // What the live scan knows about a node, for the reconnect cycle: how long ago we heard it and how strong (smoothed)
  const probeNode = (devID: string): ReconnectProbe | null => {
    const entry = scan_map.current.get(devID);
    if (!entry) return null;
    const now = Date.now();
    return {
      seenAgoMs: now - entry.lastSeen,
      rssi: entry.rssi,
      hits: advertHits(entry.recent, now),
    };
  }

  // The scan runs whenever no node is connected or being connected, as long as the Connect tab
  // is shown and the app is in the foreground. It stops for the connect and starts again after
  // a failed connect or a disconnect. While a reconnect cycle searches for the node it also runs on every other
  // tab (the page stays mounted in the background of the tab bar).
  // The decision reads only refs and stores, which are always current,
  // because React can merge fast state changes (e.g. a connect that fails at once) into no change at all.
  // A LAN link (also one that is reconnecting or paused in the background) needs no BLE scan, nor does the LAN view
  // (a reconnect cycle that searches for a lost Bluetooth node still scans there).
  const wantScan = () => {
    if (!AppActiveState.getRawState().active
      || BLEconnStore.getRawState().ble_connected
      || connInProgress.current
      || lanLink.current !== null) {
      return false;
    }
    const rec = ReconnectStore.getRawState().state;
    return (pageActive_ref.current && connViewRef.current === "ble") || rec === 'searching' || rec === 'weak';
  }

  const syncScan = () => enqueueScan(async () => {
    const want = wantScan();
    if (want && !scan_running.current) await startLiveScan();
    if (!want && scan_running.current) await stopLiveScan();
  });

  useEffect(() => {
    syncScan();
  }, [pageActive, isAppActive, connFlag, connecting, recState, lanState, connView]);

  // stop the scan when the page goes away
  useEffect(() => {
    return () => {
      LogS.log(1, "[LIFECYCLE] Connect tab unmount cleanup, the scan is stopped");
      enqueueScan(stopLiveScan);
    };
  }, []);


  // open PIN modal for a device
  const openPinModal = async (dev: ScanRes) => {
    pinModalDevice.current = dev;
    await DatabaseService.checkDbConn();
    const existing = await DatabaseService.getBlePin(dev.dev_id_);
    setPinModalCurrentPin(existing ?? "");
    setPinInputVal("");
    setShPinModal(true);
  };

  // save PIN from modal input
  const savePinModal = async () => {
    const dev = pinModalDevice.current;
    if (!dev) return;
    // taken now: closing the dialog below ends the prompt
    const prompted = PinPromptStore.getRawState().deviceId === dev.dev_id_;
    const pin = pinInputVal.trim();
    if (!/^\d{6}$/.test(pin)) {
      setAlHeader("Invalid PIN");
      setAlMsg("PIN must be exactly 6 digits.");
      setShAlertCard(true);
      return;
    }
    if (parseInt(pin, 10) < 100000) {
      setAlHeader("Invalid PIN");
      setAlMsg("PIN must be between 100000 and 999999.");
      setShAlertCard(true);
      return;
    }
    await DatabaseService.checkDbConn();
    await DatabaseService.setBlePin(dev.dev_id_, pin);
    setPinModalCurrentPin(pin);
    setPinInputVal("");
    setShPinModal(false);
    LogS.log(0, "PIN saved for " + dev.devName);
    // the app asked for this PIN after the node dropped the link: connect again with it
    if (prompted) {
      PinPromptStore.update(s => { s.deviceId = null; });
      setPinModalReason(null);
      LogS.log(0, "Connecting again with the new PIN: " + dev.devName);
      await handleBtn(dev.dev_id_);
      return;
    }
    // if currently connected to this device, also send the command to the node
    if (connFlag && devID_s === dev.dev_id_) {
      sendTxtCmdNode("--btcode " + pin);
      LogS.log(0, "Sent --btcode to connected node: " + dev.devName);
    }
  };

  // clear PIN from modal
  const clearPinModal = async () => {
    const dev = pinModalDevice.current;
    if (!dev) return;
    await DatabaseService.checkDbConn();
    await DatabaseService.clearBlePin(dev.dev_id_);
    setPinModalCurrentPin("");
    setPinInputVal("");
    setShPinModal(false);
    LogS.log(0, "PIN cleared for " + dev.devName);
  };

  // the PIN dialog closes: a PIN prompt of the app is over (saved or not)
  const closePinModal = () => {
    setShPinModal(false);
    setPinModalReason(null);
    if (PinPromptStore.getRawState().deviceId !== null) {
      PinPromptStore.update(s => { s.deviceId = null; });
    }
  };

  // the node did not accept the PIN (see onDisconnect): open the PIN dialog on the Connect page once the app is active
  const pinPromptDevice = PinPromptStore.useState(s => s.deviceId);
  useEffect(() => {
    if (pinPromptDevice === null || !isAppActive) return;
    const st = PinPromptStore.getRawState();
    if (location.pathname !== "/connect") navigate("/connect");
    openPinModal({ devName: st.devName, rssi_: "", dev_id_: pinPromptDevice }).then(() => {
      setPinModalReason(pinRejectText(st.pinStored));
    });
  }, [pinPromptDevice, isAppActive]);


  
  // handle the filter toggle for MC only devices
  const handleMConly = (state: boolean) => {
    setShowMConly(state);
    showMConly_ref.current = state;
    // filter if we want to see only MC devices
    if(state){
      const mc_filtered = ble_scan_devices.current.filter((dev) => {
        return dev.devName.startsWith("MC-");
      });
      setScanDevices(mc_filtered);
    } else {
      setScanDevices(ble_scan_devices.current);
    }
  }



  // build the hello message for the node. With a BLE PIN set it carries the PIN hash
  const buildHello = async (devID: string): Promise<DataView> => {

    // Look up stored BLE PIN by device ID
    const storedPin = await DatabaseService.getBlePin(devID);
    const pinToUse = (storedPin && storedPin !== "000000") ? storedPin : null;

    if (pinToUse) {
      // Build 36-byte hello: [35, 0x10, 0x20, 0x30, SHA-256(pin)[0..31]]
      const pinStr = pinToUse.padStart(6, '0');
      const hashBuf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(pinStr));
      const hashBytes = new Uint8Array(hashBuf);
      const buf = new ArrayBuffer(36);
      const v = new DataView(buf);
      v.setUint8(0, 35);   // length marker as firmware expects msg_len >= 35
      v.setUint8(1, 0x10);
      v.setUint8(2, 0x20);
      v.setUint8(3, 0x30);
      hashBytes.forEach((b, i) => v.setUint8(4 + i, b));
      LogS.log(0, "Sending Hello Msg with PIN hash for device: " + devID);
      return v;
    }

    // No PIN — original open hello
    const buf = new ArrayBuffer(4);
    const v = new DataView(buf);
    v.setUint8(0, 4);
    v.setUint8(1, 0x10);
    v.setUint8(2, 0x20);
    v.setUint8(3, 0x30);
    return v;
  }



  // watch the config sync after the hello: request missing config again, fail if it does not come
  const startConfigSyncWatch = (devID: string) => {
    const wd = ConfigSyncWatchdog.getInstance();
    wd.start({
      sendCmd: async (cmd: string) => {
        LogS.log(0, "Config sync - requesting again: " + cmd);
        await sendTxtCmdNode(cmd);
      },
      resendHello: async () => {
        LogS.log(0, "Config sync - nothing received, sending hello again");
        await sendDV(await buildHello(devID), devID);
      },
      onProgress: (p) => {
        if (p.phase === "retry") {
          // the retry dialog replaces the normal loading dialog
          if (syncHideTimer.current) clearTimeout(syncHideTimer.current);
          syncHideTimer.current = null;
          if (syncShownAt.current === null) syncShownAt.current = Date.now();
          setSyncProgress(p);
          setShLoadConf(false);
        } else if (p.phase === "initial") {
          // frames arrive again after the hello was sent once more: keep the open dialog up to date
          if (syncShownAt.current !== null) setSyncProgress(p);
        } else if (p.phase === "done") {
          // the sync ended: after success the dialog shows "done" for the minimum time, otherwise it closes at once
          const shownAt = syncShownAt.current;
          syncShownAt.current = null;
          if (syncHideTimer.current) clearTimeout(syncHideTimer.current);
          syncHideTimer.current = null;
          if (shownAt !== null && p.outcome === "complete") {
            setSyncProgress(p);
            syncHideTimer.current = setTimeout(() => setSyncProgress(null),
              Math.max(SYNC_DIALOG_MIN_MS - (Date.now() - shownAt), 0));
          } else {
            setSyncProgress(null);
          }
        }
      },
      onComplete: () => {
        LogS.log(0, "Config sync - complete");
        BleConfigFinish.update(s => {
          s.BleConfFin = Date.now();
        });
      },
      onFail: (missing: string[]) => {
        LogS.log(1, "Config sync - failed, missing: " + missing.join(", "));
        setShLoadConf(false);
        setAlHeader("Config could not be loaded completely!");
        setAlMsg("Missing from node: " + missing.join(", ") + ". Please connect again.");
        setShAlertCard(true);
        doDisco(devID);
      },
    });
    // started while the app is in the background
    if (!isAppActive_Ref.current) wd.setAppActive(false);
  }

  // user cancels the config sync while missing data is requested again
  const cancelConfigSync = () => {
    LogS.log(0, "Config sync - cancelled by user");
    ConfigSyncWatchdog.getInstance().stop();
    setSyncProgress(null);
    setShLoadConf(false);
    doDisco(ConfigObject.getBleDevId());
  }



  // connect to device
  // auto: the connect of a reconnect cycle. No alerts (the cycle tells the user), shorter timeout.
  // Returns true if the node is connected and the setup is done
  // One frame from the node, whatever link it came over: parse it, store messages and positions, update MHeard
  const onNodeFrame = (value: DataView) => {
    rxSinceHello.current = true;
    if (mc5Frame(value)) return;
    parseMsg(value).then(async (res) => {
      if (res !== undefined && 'msgTXT' in res) {
        // escape all quotation marks
        LogS.log(0,"Connect - Txt Msg: " + res.msgTXT);
        const isNewMsg = await DatabaseService.writeTxtMsg(res, !canNotify.current);  // we need to send a flag if this is during init load on node connection or normal msg for marking segmentbuttons in chat
        // do the notification if from another callsign - not for a duplicate (e.g. a PN retry copy) that was not stored
        const curr_call = ConfigObject.getConf().CALL;
        if (isNewMsg && res.fromCall !== curr_call && (!res.msgTXT.startsWith("--")) && canNotify.current) {
          console.log("Connect: Notification from: " + res.fromCall);
          NotifyMsgState.update(s => {
            s.notifyMsg = res;
          });
        }
      } 
      if (res !== undefined && 'temperature' in res) {
          console.log("Connect: Pos Msg from: " + res.callSign);
          await DatabaseService.writePos(res);
      }
      if (res !== undefined && 'mh_nodecall' in res) {
        console.log("Connect: Mheard Node Call: " + res.mh_nodecall);
        res.mh_nodecall = ConfigObject.getConf().CALL;
        MheardStaticStore.setMhArr(res);
      }

    }).catch((e) => {
      // one bad frame must not end up as an unhandled rejection, the next frames go on as usual
      LogS.log(1, "Connect - error handling node frame: " + e);
    });
  };

  // other links (AppLink over LAN) hand their frames to the same handler; the ref keeps it current
  const onNodeFrameRef = useRef(onNodeFrame);
  onNodeFrameRef.current = onNodeFrame;
  useEffect(() => {
    TransportStore.setFrameSink((f) => onNodeFrameRef.current(f));
    return () => TransportStore.setFrameSink(null);
  }, []);

  const connDev = async (devID: string, auto: boolean = false): Promise<boolean> => {
    try {
      return await connDevAttempt(devID, auto);
    } finally {
      // the attempt is over, a failed one has to bring the scan back
      syncScan();
    }
  }

  // the reconnect cycle connects through this one. It calls the function of the latest render
  reconnectConnectFn.current = (devID: string) => connDev(devID, true);

  const connDevAttempt = async (devID: string, auto: boolean = false): Promise<boolean> => {

    // check if we are already connecting to a device
    if (connInProgress.current) {
      LogS.log(0, "BLE Connect already in Progress!");
      return false;
    }

    // the alert of a failed connect. A reconnect cycle shows its own message at the end instead
    const showAlert = (header: string, msg: string) => {
      if (auto) {
        LogS.log(1, "[RECONNECT] connect attempt failed: " + header + " " + msg);
        return;
      }
      setAlHeader(header);
      setAlMsg(msg);
      setShAlertCard(true);
    }

    // set when the node is connected and the setup is done
    let setupOk = false;

    // a reconnect connect is cancelled when its cycle is no longer running (cancel button, app to background)
    const reconnectCancelled = () => auto && !AutoReconnectManager.getInstance().isRunning();

    connInProgress.current = true;

    // no scan while we connect, it disturbs the connection setup
    const scanWasRunning = scan_running.current;
    await syncScan();

    // BLE diagnostics: log each phase of the connect attempt with the time since start
    bleConnT0.current = Date.now();
    let phase = "start";
    const bleDiag = (msg: string) => {
      LogS.log(0, "[BLE] " + msg + " (+" + (Date.now() - (bleConnT0.current ?? Date.now())) + " ms)");
    };
    const connectTimeout = auto ? REC_CONNECT_TIMEOUT : BLE_CONNECT_TIMEOUT;
    bleDiag("connect attempt start, platform: " + pltfrm.current + ", devID: " + devID + ", timeout: " + connectTimeout + (auto ? ", reconnect cycle" : ""));

    // android: a connect right after the stop of the scan can fail, give the stack a moment
    if (pltfrm.current === "android" && scanWasRunning) {
      await sleep(ANDROID_POST_SCAN_DELAY);
      bleDiag("pause after the scan stop done (" + ANDROID_POST_SCAN_DELAY + " ms)");
    }

    LogS.log(0, "Connecting DeviceID: " + devID);
    setConnecting(true);
    // set devId state here local
    setDevIDs(devID);
    // set devID in ConfigObject
    ConfigObject.setBleDevId(devID);
    // check if the DB is open. Makes new connection and opens DB if not
    try {
      await DatabaseService.checkDbConn();
    } catch (error) {
      LogS.log(1, "Error on DB Connection! " + error);
      showAlert("Error on DB Connection!", (error as Error).message);
    }

    // check if DB state is initialized. A connect right after the app start finds the startup init still running:
    // initializeDatabase then waits for it, so the tables and the stores are ready before the node data comes in
    if(!DataBaseService.isInit || DataBaseService.isInitializing()){
      LogS.log(0, DataBaseService.isInitializing() ? "BLE Connect - DB init still running, waiting for it" : "BLE Connect - DB is not initialized!");
      // try to init DB again
      try {
        await DatabaseService.initializeDatabase();
      } catch (error) {
        LogS.log(1, "BLE Connect - Error on DB Initialization! " + error);
        showAlert("Error on DB Initialization!", (error as Error).message);
      }
    } else {
      LogS.log(0, "BLE Connect - DB initialized!");
    }

    try {
      // The node is disconnected in handleBtn before connDev is called, so no disconnect here.
      // (connFlag is stale in the closure when switching directly to another node.)

      if(pltfrm.current === "android"){
        // give android time to tear down the previous connection, otherwise the next connect can fail with GATT_ERROR
        if(lastBleDiscoTs.current !== null){
          const sinceDisco = Date.now() - lastBleDiscoTs.current;
          if(sinceDisco < BLE_RECONNECT_DELAY){
            const waitMs = BLE_RECONNECT_DELAY - sinceDisco;
            bleDiag("reconnect delay: last disconnect " + sinceDisco + " ms ago, waiting " + waitMs + " ms");
            await sleep(waitMs);
            bleDiag("reconnect delay done");
          } else {
            bleDiag("no reconnect delay needed, last disconnect " + sinceDisco + " ms ago");
          }
        }

        // make a disconnect before connecting when on android. Same options as for the scan: without
        // androidNeverForLocation the plugin also asks for the location permission and fails the connect if denied
        await BleClient.initialize({ androidNeverForLocation: true });
        // A failing disconnect (e.g. "Disconnection timeout." on a closed GATT object left over from a
        // connect timeout) must not block the connect. The plugin closes the old GATT object itself.
        const tDisco = Date.now();
        try {
          await BleClient.disconnect(devID);
          bleDiag("pre-connect disconnect ok (" + (Date.now() - tDisco) + " ms)");
        } catch (error: unknown) {
          bleDiag("pre-connect disconnect failed after " + (Date.now() - tDisco) + " ms: " + errMessage(error) + " - continuing with connect");
        }
      }

      //connect to device
      phase = "connect";
      bleDiag("BleClient.connect called");
      try {
        await BleClient.connect(devID, (deviceId) => onDisconnect(deviceId),{timeout:connectTimeout});
      } catch (error: unknown) {
        // android: status 133 (GATT_ERROR) is the generic "connection setup failed", a second try mostly works.
        // Only the manual connect retries here, a reconnect cycle has its own attempts.
        const gattError133 = String(errMessage(error) ?? "").includes("133");
        if (!(pltfrm.current === "android" && !auto && gattError133)) {
          throw error;
        }
        bleDiag("GATT error 133, one silent retry in " + ANDROID_GATT_RETRY_DELAY + " ms");
        await sleep(ANDROID_GATT_RETRY_DELAY);
        // the disconnect callback of the failed try closed the DB and cleared the connecting state
        await DatabaseService.checkDbConn();
        setConnecting(true);
        bleDiag("BleClient.connect called again");
        await BleClient.connect(devID, (deviceId) => onDisconnect(deviceId),{timeout:connectTimeout});
      }
      bleDiag("link up");

      // the user cancelled the reconnect while the connect was running: the plugin cannot abort a connect, so drop the link again
      if (reconnectCancelled()) {
        bleDiag("reconnect cancelled while connecting, dropping the link");
        try {
          await BleClient.disconnect(devID);
          lastBleDiscoTs.current = Date.now();
        } catch (error) {
          bleDiag("disconnect after cancel failed: " + error);
        }
        setConnecting(false);
        connInProgress.current = false;
        return false;
      }

      //get services of the device
      phase = "getServices";
      const services = await BleClient.getServices(devID);
      bleDiag("services discovered: " + services.length);

      // negotiated MTU as seen by the phone
      try {
        const mtu = await BleClient.getMtu(devID);
        bleDiag("MTU: " + mtu);
      } catch (error) {
        bleDiag("MTU not available: " + error);
      }

      for (const s of services) {
        console.log("Service UUID: " + s.uuid);
        // get characterstics
        for (const charact of s.characteristics) {
          console.log("Characteristic UUID: " + charact.uuid);
          for (const c of charact.descriptors)
            console.log("Descriptor UUID:: " + c.uuid);
        }
      }

      // start notfication service - uart rx
      // check if notifications enabling is successfull. If not we are not connected or pairing was not set
      // or Pairing ran into timeout. There is no pairing check in the library

      phase = "startNotifications";
      await BleClient.startNotifications(
        devID,
        RAK_BLE_UART_SERVICE,
        RAK_BLE_UART_RXCHAR,
        (value) => onNodeFrame(value)).then(async () => {

        phase = "hello";
        bleDiag("notifications started");

        // cancelled during the setup: same as above, but the notifications are running by now
        if (reconnectCancelled()) {
          bleDiag("reconnect cancelled during setup, disconnecting");
          doDisco(devID);
          return;
        }
        LogS.log(0, "Connected to Device: " + devID);

        // update devID in BLE Hook
        updateDevID(devID);

        // the node link in use: sends for this device go over it
        TransportStore.setActive(new BleTransport(devID));

        // we are connected: the loss of this connection starts a reconnect cycle (if enabled).
        // Remember the node for it, in the store and in the DB (survives an app restart)
        wasConnected.current = true;
        AutoReconnectManager.getInstance().clearExpectedDisconnect();

        // the node does not advertise while connected: forget what the scan heard before, so a reconnect after a drop
        // has to hear it again (the scan entries live longer than the connect takes)
        connDevName.current = scan_map.current.get(devID)?.res.devName
          ?? ble_scan_devices.current.find((d) => d.dev_id_ === devID)?.devName ?? devID;
        scan_map.current.delete(devID);
        const lastDevChanged = ReconnectStore.getRawState().lastDeviceId !== devID;
        ReconnectStore.update(s => {
          s.lastDeviceId = devID;
          s.lastResult = null;
        });
        if (lastDevChanged) {
          await DatabaseService.setAppSetting(APP_SETTING_LAST_DEVICE, devID);
        }
        // a connection is up that the user did not disconnect: if the app is ended in the background, the cold start reconnects
        await markConnected(true);

        markLinkUp(devID);

        // finally we send a hello message to the client. It then starts sending data if any
        LogS.log(0, "Sending Hello Msg to Node!");

        const hello_view = await buildHello(devID);
        startConfigSyncWatch(devID);
        helloAt.current = Date.now();
        rxSinceHello.current = false;
        try{
          await sendDV(hello_view, devID);
          phase = "done";
          mc5HelloSent();
          bleDiag("hello sent, setup complete");
        } catch (error) {
          bleDiag("sending hello failed: " + error);
          // if the pairing / bonding process is running on android we get here an error if we try to send data
          // but the hello message is then received on the node
          if(pltfrm.current !== "android"){
            LogS.log(1, "Error on sending Hello Msg: " + error);
            ConfigSyncWatchdog.getInstance().stop();
            showAlert("Error on setting up connection! Remove node from BLE Devices and pair newly!", "Err: " + error);
            setConnecting(false);
            setShLoadConf(false);
            // a reconnect cycle starts clean: the half set up link is dropped, the cycle tries again
            if (auto) doDisco(devID);
          } else {
            mc5HelloSent();
          }
          return;
        }

        // update BLE connected state in BLE Hook
        updateBLEConnected(true);

        setConnecting(false);

        setupOk = true;

      }).catch((error) => {

        LogS.log(1, "Error on Start Notifications! " + error);
        bleDiag("setup failed in phase '" + phase + "': " + error);
        // connection happened so we need to to disconnect
        doDisco(devID);
        // alert user
        showAlert("Error on Connecting to Node!", "Please reconnect to Node!");
      });

      setConnecting(false);

      connInProgress.current = false;

      return setupOk;

    } catch (error: unknown) {

      LogS.log(1,"Error on connect: " + errMessage(error));
      bleDiag("connect failed in phase '" + phase + "': " + errMessage(error));

      const errmsg_str:string = errMessage(error) ?? "";

      setConnecting(false);

      if(errmsg_str.includes("removed pairing")){

        LogS.log(1,"Error Pairing: " + errmsg_str);
        showAlert("Error Pairing! Remove Node from BLE Devices after Erase/Flash", errmsg_str);
        connInProgress.current = false;
        return false;
      }

      if(errmsg_str.includes("timeout")){

        if(config_s.callSign === "XX0XXX-00"){

          LogS.log(1,"Error Connecting: " + errmsg_str);
          showAlert("Error Connection! Remove Node from BLE Devices after Erase/Flash", errmsg_str);
          connInProgress.current = false;
          return false;
        } else {
          LogS.log(1,"Error Connecting: " + errmsg_str);
          showAlert("Error on Connection!", errmsg_str);
          connInProgress.current = false;
          return false;
        }
      }

      // show alert
      showAlert("Error on Connection!", errmsg_str);

      // set connection flag to false
      const newConnState = false;
      setConnFlag(newConnState);

      // set Flag in BLE Hook
      updateBLEConnected(false);

      // update BLE connected state in store
      BLEconnStore.update(s => {
        s.ble_connected = false;
      });

      // set state in store
      DevIDStore.update(s => {
        s.devID = devID;
      });

      connInProgress.current = false;
      return false;
    }
  }



  // ---- node link up / down, shared by BLE and AppLink (LAN) ----

  // the link to the node is up: connection flags and stores, MHeard is sent anew, show the config loading
  const markLinkUp = (id: string) => {
    // a node is connected: the reason of an earlier LAN end is old news
    LanLinkStore.update(s => { s.end = null; s.reconnecting = false; });

    const newConnState = true;
    setConnFlag(newConnState);

    // update BLE connected state in store
    BLEconnStore.update(s => {
      s.ble_connected = newConnState;
    });

    // set state in store
    DevIDStore.update(s => {
      s.devID = id;
    });

    // clear the MHeards - we get them new from the node
    MheardStaticStore.mhArr_s = [];

    // show the conf loading progess
    if(isAppActive)
      setShLoadConf(true);
  };

  // the link is gone: stop what talks to the node and forget its callsign
  const stopLinkServices = () => {
    // stop Timesync Service
    TimeSyncManager.getInstance().stopSync();

    // the config sync is over with the connection
    ConfigSyncWatchdog.getInstance().stop();

    // forget the callsign of this node, so nothing of the next connection is stored under it
    resetNodeCall();
    ConfigObject.resetConf();
  };

  // the link is gone: flags, stores and DB as after a BLE disconnect. manual: the user ended it (no alert)
  const markLinkDown = async (manual: boolean) => {
    const newConnState = false;
    setConnFlag(newConnState);

    // set Flag in BLE Hook
    updateBLEConnected(false);
    // stop the load conf indicator (disco comes always at connect after fresh flash)
    setShLoadConf(false);

    // update BLE connected state in store. manual_disconnect is captured in the SAME update as
    // ble_connected (both derived from manual here, not written separately
    // later) so BleDiscoAlert's effect - which only re-runs when ble_connected actually changes -
    // always sees a consistent snapshot, instead of racing against a later, independently-timed
    // reset of manual_disconnect further down in this function.
    BLEconnStore.update(s => {
      s.ble_connected = false;
      s.manual_disconnect = manual;
    });

    // reset notification flag
    canNotify.current = false;

    setConnecting(false);

    // BLE disconnect was not manually triggered - Reconnect
    console.log("Manual disco state: " + manual);
    if(manual === false) {
      LogS.log(0,"BLE client disconnected without Useraction!");
      // BleDiscoAlert (app root) shows the disconnect alert automatically once
      // BLEconnStore.ble_connected flips false without manual_disconnect being set.

    } else {
      // Manual disconnect was triggered
      // reset config parameter in state
      ConfigStore.update(s => {
        s.config.callSign = "XX";
          s.config.lat = 48.2098;
          s.config.lon = 16.3708;
          s.config.alt = 0;
      });
    }

    // close DB connection
    await DatabaseService.closeConnection();

    // reset ble_conf_finish state
    BleConfigFinish.update(s => {
      s.BleConfFin = 0;
    });

    // reset node settings S1, so a node without SN1 (older firmware) does not show the values of the previous node
    NodeSettingsStoreS1.update(s => {
      s.nodeSettingsS1 = { ...defaultNodeSettingsS1 };
    });

    // forget the SN keys a node only sends if it has the feature, so the next node does not show them before its SN
    NodeSettingsStore.update(s => {
      delete s.nodeSettings.NOPMOTHER;
      delete s.nodeSettings.BLED;
      delete s.nodeSettings.CHGLED;
    });

    // same for the S1 keys only ESP32 nodes send
    SensorSettingsS1Store.update(s => {
      delete s.sensorSettingsS1.UV;
      delete s.sensorSettingsS1.UVF;
      delete s.sensorSettingsS1.WIND;
      delete s.sensorSettingsS1.WINDP;
    });

    // reset node info S1, so the build date of the previous node is not shown
    NodeInfoStoreS1.update(s => {
      s.infoDataS1 = { ...defaultInfoDataS1 };
    });

    // reset node info S2, so the charge state of the previous node is not shown
    NodeInfoStoreS2.update(s => {
      s.infoDataS2 = { ...defaultInfoDataS2 };
    });
  };

  // the view follows the link in use: a LAN link shows the LAN view, a Bluetooth connect the Bluetooth view
  useEffect(() => {
    if (lanState !== "idle") setConnView("lan");
  }, [lanState]);
  useEffect(() => {
    if (connFlag && lanState === "idle") setConnView("ble");
  }, [connFlag]);

  // ---- AppLink: the node over the LAN ----

  // connect to a node over the LAN. Ends a BLE link first: one phone session per node, one link per app
  const lanConnect = async (host: string, pwd: string) => {
    if (lanLink.current) return;
    AutoReconnectManager.getInstance().stop();
    pendingReconnect.current = false;
    if (BLEconnStore.getRawState().ble_connected) {
      LogS.log(0, "[APPLINK] ending the BLE link first");
      await doDisco(ConfigObject.getBleDevId());
      // the disconnect callback closes the DB: let it run before the DB is opened for the LAN link
      await sleep(500);
    }
    try {
      await DatabaseService.checkDbConn();
      if (!DataBaseService.isInit || DataBaseService.isInitializing()) await DatabaseService.initializeDatabase();
    } catch (error) {
      LogS.log(1, "[APPLINK] DB not ready: " + error);
    }
    setLanEnd(null);
    setLanNode({});
    setLanHost(host);
    lanWasUp.current = false;
    lanPwd.current = pwd;
    lanCall.current = "";
    const link: LanLink = new LanLink(host, pwd, {
      onState: (st) => {
        setLanState(st);
        LanLinkStore.update(s => { s.paused = st === "paused"; });
      },
      onNode: (i) => {
        setLanNode((p) => ({ ...p, ...i }));
        if (i.call) {
          lanCall.current = i.call;
          LanLinkStore.update(s => { s.label = i.call!; });
        }
      },
      onLog: (l) => LogS.log(0, "[APPLINK] " + l),
      onRetry: (at, attempt) => LanLinkStore.update(s => { s.nextTryAt = at; s.attempt = attempt; }),
      onFrame: (f) => onNodeFrameRef.current(f),
      onUp: (first) => { void lanLinkUp(link, first); },
      onDown: () => lanLinkSoftDown(),
      onEnd: (end) => { void lanLinkEnd(link, end); },
    });
    link.setAutoReconnect(lanAutoRecRef.current);
    lanLink.current = link;
    lanLinkControl.cancel = () => link.disconnect();
    LanLinkStore.update(s => { s.label = host; s.end = null; s.reconnecting = false; });
    link.connect();
  };

  // logged in (first time or again after a drop): sends go over the link, then the hello as over BLE
  const lanLinkUp = async (link: LanLink, first: boolean) => {
    TransportStore.setActive(link);
    if (first) {
      lanWasUp.current = true;
      // the login worked: keep the node for the list of the LAN card
      DatabaseService.saveLanNode({ host: link.id, call: lanCall.current, password: lanPwd.current, lastSeen: Date.now() })
        .then(() => LanLinkStore.update(s => { s.savedVersion++; }));
      setDevIDs(link.id);
      ConfigObject.setBleDevId(link.id);
      markLinkUp(link.id);
    } else {
      // the node state stayed, the config burst after the hello refreshes it
      lanResumed.current = true;
      MheardStaticStore.mhArr_s = [];
      LanLinkStore.update(s => { s.reconnecting = false; });
      BLEconnStore.update(s => { s.ble_connected = true; });
    }
    LogS.log(0, "Sending Hello Msg to Node!");
    startConfigSyncWatch(link.id);
    try {
      await sendDV(await buildHello(link.id), link.id);
      mc5HelloSent();
    } catch (error) {
      LogS.log(1, "[APPLINK] sending hello failed: " + error);
    }
    if (first) updateBLEConnected(true);
  };

  // the link is gone for now, the LanLink gets it back: keep the node state, stop what talks to the node
  // The pages see "not connected" meanwhile (chat send button, Info and Map stop sending), the banner tells why
  const lanLinkSoftDown = () => {
    TimeSyncManager.getInstance().stopSync();
    ConfigSyncWatchdog.getInstance().stop();
    setShLoadConf(false);
    canNotify.current = false;
    // reconnecting is set BEFORE ble_connected flips, so the disconnect alert stays quiet (as with the BLE reconnect cycle)
    LanLinkStore.update(s => { s.reconnecting = true; });
    BLEconnStore.update(s => {
      s.ble_connected = false;
      s.manual_disconnect = false;
    });
  };

  // the link ended for good: tear the node state down as after a BLE disconnect
  const lanLinkEnd = async (link: LanLink, end: LanEnd) => {
    if (lanLink.current === link) {
      lanLink.current = null;
      lanLinkControl.cancel = null;
    }
    TransportStore.clearIf("lan", link.id);
    setLanEnd(end);
    lanResumed.current = false;
    const wasReconnecting = LanLinkStore.getRawState().reconnecting;
    LanLinkStore.update(s => {
      s.reconnecting = false;
      s.paused = false;
      s.end = end.action === "user" ? null : end;
    });
    // the BLE scan was held back while the LAN link existed
    syncScan();
    if (lanWasUp.current) {
      lanWasUp.current = false;
      stopLinkServices();
      const manual = end.action === "user";
      await markLinkDown(manual);
      // ble_connected was false already while reconnecting, so the alert does not see a change: ask for it
      if (wasReconnecting && !manual) {
        BLEconnStore.update(s => { s.discoAlertRequestCount++; });
      }
    }
  };

  // makes the node connected over BLE ready for the LAN: sets the password if it has none and turns AppLink on.
  // Returns the node address, or an error text in `error`.
  const prepareLan = async (pwd: string): Promise<{ ip: string, error: null } | { ip: null, error: string }> => {
    const plan = overLanPlan(WifiSettingsStore.getRawState().wifiSettings);
    if (!plan.supported) return { ip: null, error: "This node firmware has no AppLink." };
    if (!plan.ip) return { ip: null, error: "The node has no LAN address." };
    let ip = plan.ip;
    if (plan.setPassword) {
      LogS.log(0, "[APPLINK] setting the node password");
      sendTxtCmdNode("--passwd " + pwd);
      await sleep(800);
    }
    if (plan.enable || plan.setPassword) {
      LogS.log(0, "[APPLINK] --applink on");
      const answer = waitForAlStatus(6000);
      sendTxtCmdNode("--applink on");
      const al = await answer;
      if (!al) return { ip: null, error: "The node did not answer to --applink on. Please try again." };
      if (!al.pw) return { ip: null, error: "The node password could not be set." };
      if (!al.on) return { ip: null, error: "The node did not turn AppLink on. On a RAK4631 ext-UDP has to be off (--extudp off)." };
      if (al.ip && al.ip !== "0.0.0.0") ip = al.ip;
    }
    return { ip, error: null };
  };

  // "Use over LAN" for the node connected over BLE: prepare it, then connect over the LAN (that ends the BLE link).
  // Returns an error text, null when the LAN connect started.
  const switchToLan = async (pwd: string): Promise<string | null> => {
    const r = await prepareLan(pwd);
    if (r.error !== null) return r.error;
    await lanConnect(r.ip, pwd);
    return null;
  };

  // "Add to LAN list" for the node connected over BLE: prepare it and store it, the BLE link stays.
  // A password the node already has cannot be checked over BLE: a wrong one shows at the first LAN connect.
  const addToLanList = async (pwd: string): Promise<string | null> => {
    const r = await prepareLan(pwd);
    if (r.error !== null) return r.error;
    const call = NodeInfoStore.getRawState().infoData.CALL;
    LogS.log(0, "[APPLINK] node " + call + " added to the LAN list: " + r.ip);
    await DatabaseService.saveLanNode({ host: r.ip, call: call === "XX" ? "" : call, password: pwd, lastSeen: 0 });
    LanLinkStore.update(s => { s.savedVersion++; });
    return null;
  };

  // the next AL answer of the node ({"TYP":"AL",...}), null after `ms`
  const waitForAlStatus = (ms: number): Promise<AlStatus | null> => new Promise((resolve) => {
    let done = false;
    const unsub = WifiSettingsStore.subscribe(s => s.alStatus, (al) => {
      if (done || !al) return;
      done = true;
      clearTimeout(t);
      unsub();
      resolve(al);
    });
    const t = setTimeout(() => {
      if (done) return;
      done = true;
      unsub();
      resolve(null);
    }, ms);
  });

  // the LAN auto reconnect switch: read once, stored on every change
  useEffect(() => {
    DatabaseService.getAppSetting(APP_SETTING_APPLINK_AUTO_RECONNECT).then((v) => {
      const on = v !== "0";
      lanAutoRecRef.current = on;
      setLanAutoRec(on);
      lanLink.current?.setAutoReconnect(on);
    });
  }, []);

  const handleLanAutoReconnect = async (on: boolean) => {
    if (on === lanAutoRecRef.current) return;
    LogS.log(0, "[APPLINK] auto reconnect " + (on ? "on" : "off"));
    lanAutoRecRef.current = on;
    setLanAutoRec(on);
    lanLink.current?.setAutoReconnect(on);
    await DatabaseService.setAppSetting(APP_SETTING_APPLINK_AUTO_RECONNECT, on ? "1" : "0");
  };

  // background: the LAN link is closed cleanly, back in the foreground it reconnects and resumes
  useEffect(() => {
    const l = lanLink.current;
    if (!l) return;
    if (isAppActive) l.resumeLink();
    else l.pause();
  }, [isAppActive]);

  // phone network: lost drops the LAN session at once (instead of after 45 s without heartbeat), back (or a new
  // WiFi) starts a waiting reconnect now instead of at the end of its backoff
  useEffect(() => {
    let handle: PluginListenerHandle | null = null;
    let removed = false;
    let prev: ConnectionStatus | null = null;
    Network.getStatus().then((st) => { prev = prev ?? st; }).catch(() => { /* plugin missing: no network events */ });
    Network.addListener('networkStatusChange', (st) => {
      const before = prev;
      prev = st;
      const l = lanLink.current;
      if (!l) return;
      if (!st.connected) {
        LogS.log(0, "[APPLINK] phone network lost");
        l.networkLost();
      } else if (!before || !before.connected || (st.connectionType === "wifi" && before.connectionType !== "wifi")) {
        LogS.log(0, "[APPLINK] phone network back (" + st.connectionType + ")");
        l.networkBack();
      }
    }).then((h) => {
      if (removed) h.remove();
      else handle = h;
    }).catch(() => { /* plugin missing */ });
    return () => {
      removed = true;
      handle?.remove();
    };
  }, []);

  // BLE disconnect callback
  async function onDisconnect(deviceId: string) {

    LogS.log(0,"Device disconnected callback from DevID: " + deviceId);
    TransportStore.clearIf("ble", deviceId);
    lastBleDiscoTs.current = Date.now();
    LogS.log(0, "[BLE] disconnect callback, devID: " + deviceId + ", connect in progress: " + connInProgress.current
      + (bleConnT0.current !== null ? ", since connect start: " + (Date.now() - bleConnT0.current) + " ms" : ""));

    stopLinkServices();

    // the node dropped the link right after the hello and sent nothing: most likely it did not accept the BLE PIN.
    // A reconnect cannot fix that, the PIN dialog is opened instead (see the PinPromptStore effect)
    const helloAgo = helloAt.current !== null ? Date.now() - helloAt.current : null;
    const pinReject = wasConnected.current && !manual_ble_disco.current
      && isPinRejectDrop(helloAt.current, rxSinceHello.current, Date.now());
    helloAt.current = null;
    if (pinReject) {
      const pin = await DatabaseService.getBlePin(deviceId);
      const pinStored = pin !== null && pin !== "000000";
      LogS.log(1, "[BLE] node closed the link " + helloAgo + " ms after the hello without sending data, PIN suspected (PIN stored: "
        + (pinStored ? "yes" : "no") + "), no reconnect");
      PinPromptStore.update(s => {
        s.deviceId = deviceId;
        s.devName = connDevName.current || deviceId;
        s.pinStored = pinStored;
      });
      wasConnected.current = false;
      // nothing to reconnect after a cold start either
      await markConnected(false);
    }

    // Auto reconnect: a connection we had fully set up was lost without user action. The cycle is started BEFORE
    // ble_connected flips below, so BleDiscoAlert sees it running and stays quiet while it searches for the node.
    // Failed connects (wasConnected false) and manual disconnects never start one.
    // A disconnect the app asked for (node sent to Deep Sleep or OTA mode) is no loss either: nothing to reconnect, the
    // normal disconnect alert tells it.
    const wasUp = wasConnected.current;
    const disconnectExpected = wasUp && AutoReconnectManager.getInstance().takeExpectedDisconnect();
    if (disconnectExpected) {
      LogS.log(0, "[RECONNECT] the disconnect was expected, no reconnect");
    }
    const connectionLost = wasUp && manual_ble_disco.current === false && !disconnectExpected;
    wasConnected.current = false;
    if (connectionLost) {
      const rec = ReconnectStore.getRawState();
      if (!AppActiveState.getRawState().active) {
        // JS and scan are not reliable in the background: the cycle starts when the app comes back
        if (rec.enabled) {
          LogS.log(0, "[RECONNECT] link lost in the background, cycle starts when the app is active");
          pendingReconnect.current = true;
        }
      } else if (rec.enabled) {
        LogS.log(0, "[RECONNECT] link lost, starting the cycle for " + deviceId);
        AutoReconnectManager.getInstance().start(deviceId);
      } else {
        await markConnected(false);
      }
    } else if (wasUp) {
      // the app saw this disconnect and starts nothing (user or expected disconnect): nothing to reconnect after a cold start
      await markConnected(false);
    }

    await markLinkDown(manual_ble_disco.current);

    // reset manual disco flag (BLEconnStore.manual_disconnect was already captured atomically
    // with ble_connected above; the next onDisconnect() overwrites it fresh, so no reset needed here)
    manual_ble_disco.current = false;
  }








  // disconnect function
  const doDisco = async (devID: string) => {

    // the node is connected over LAN: end that link (its onEnd does the rest)
    if (lanLink.current) {
      lanLink.current.disconnect();
      return;
    }

    ConfigSyncWatchdog.getInstance().stop();
    manual_ble_disco.current = true;
    // the user ends the connection: no reconnect after a cold start. Stored BEFORE the disconnect, because onDisconnect
    // closes the database while the disconnect call is still running and a write after it can get lost
    await markConnected(false);
    // broadcast the manual-disconnect intent so other pages (Chat, Settings) can suppress their own disco alert
    BLEconnStore.update(s => {
      s.manual_disconnect = true;
    });
    console.log("Connect Tab - Manual disco state: " + manual_ble_disco.current);


    try {
      await BleClient.stopNotifications(devID, RAK_BLE_UART_SERVICE, RAK_BLE_UART_RXCHAR);
      await BleClient.disconnect(devID);
      lastBleDiscoTs.current = Date.now();

      const newConnState = false;
      setConnFlag(newConnState);
      // update BLE connected state in BLE Hook
      updateBLEConnected(false);

      // update BLE connected state in store
      BLEconnStore.update(s => {
        s.ble_connected = false;
      });
    } catch (error: unknown) {
      console.error("Error on Disconnect: " + errMessage(error));

      // disconnect attempt failed - onDisconnect() won't fire to reset these, so reset them here
      // to avoid leaving a stuck manual-disconnect flag that would suppress a later real disconnect alert
      manual_ble_disco.current = false;
      BLEconnStore.update(s => {
        s.manual_disconnect = false;
      });

      // convert the error message to string
      const err_msg = (errMessage(error) ?? "").toString();
      // reboot the node if the callsign is not set. BLE Authentication Error. 
      if (config_s.callSign === "XX0XXX-00" || config_s.callSign === "" || err_msg.includes("Authentication")) {
        // alert the user
        setAlHeader("Please set your Callsign if not set!");
        setAlMsg("Rebooting Node to set BLE authentication!");
        setShAlertCard(true);
        console.log("Rebooting Node!");
        sendTxtCmdNode("--reboot");
      } else {
        setAlHeader("Error on Disconnect!");
        setAlMsg(err_msg);
        setShAlertCard(true);
      }
    }
  }

  // buttons of the foreground service notification (android). Assigned on every render so it uses the current doDisco
  fgsButtonFn.current = async (buttonId: number) => {
    LogS.log(0, "[FGS] notification button: " + buttonId);
    if (lanLink.current) {
      // also a LAN link that is reconnecting right now (ble_connected is false then)
      lanLink.current.disconnect();
    } else if (BLEconnStore.getRawState().ble_connected) {
      await doDisco(ConfigObject.getBleDevId());
    }
    if (buttonId === FGS_BUTTON_EXIT) {
      App.exitApp();
    }
  };




  // BLE Config Fin state
  useEffect(() => {
    if (nodeConfFin > 0) {
      console.log("Connect - Node Config Finished!");
      setShLoadConf(false);

      // a LAN link that came back after a drop or the background: the user is where they were, no popups, no redirect
      const resumed = lanResumed.current;
      lanResumed.current = false;

      // unconfigured node: give it a default location from the phone. Silent if the phone has none: the
      // "Unconfigured Node" popup already sends the user to the settings, where "Set Location" explains why it fails
      const unconfigured = !resumed && (config_s.callSign === "XX0XXX-00" || config_s.callSign === "");
      if (unconfigured) {
        LogS.log(0, "Connect - Unconfigured Node, setting initial position from phone");
        setCurrPosGPS().then((r) => LogS.log(0, "Connect - initial position from phone: " + r));
      }
      // configured node without position (0/0): tell the user, on android and iOS
      const noPos = !resumed && nodeHasNoPosition(config_s.callSign, config_s.lat, config_s.lon);
      if (noPos) {
        LogS.log(0, "Connect - Node has no position (0/0)");
        setShNoPos(true);
      }

      // start the TimeSync Manager
      LogS.log(0, "Connect - Starting TimeSyncManager with Timestamp: ");
      TimeSyncManager.getInstance().initialize(syncTimestampToDevice);
      TimeSyncManager.getInstance().startSync(devID_s, TIMESYNC_INTERVAL);

      // set the can notify flag to true
      canNotify.current = true;

      // node runs a firmware older than the app expects - the chat page shows the update hint
      const node_fw = ConfigObject.getConf().FWVER;
      if (isFwOlderThan(node_fw, RECOMMENDED_FW_VERSION)) {
        LogS.log(0, "Connect - Node firmware " + node_fw + " is older than " + RECOMMENDED_FW_VERSION);
        UpdateFW.update(s => {
          s.updatefw = true;
        });
      }

      // redirect to chat
      // not with an open popup: the chat tab would hide it, the popup navigates when it closes
      if (resumed) {
        LogS.log(0, "Connect - LAN link back, config refreshed");
      } else if (isAppActive && !setConfAl && !noPos) {
        navigate("/chat");
      } else if (!isAppActive) {
        // do it when the app comes back
        confFinInBackground.current = true;
      }
    }
  }, [nodeConfFin]);









  // redirect to config page if unset node
  const redirectConfig = () => {
    ShouldConfStore.update(s => {
      s.shouldConf = false;
    });

    if(isAppActive)
      navigate("/settings");
  }




  // redirect to chat when config is set
  useEffect(()=>{
    if (shRedirChat) {
      console.log("Redirecting to Chat");

      if (isAppActive) {
        navigate("/chat");
        RedirectChatStore.update(s => {
          s.redirChat = false;
        });
      }
    }
  }, [shRedirChat]);




  // switch the auto reconnect on or off. The setting is stored in the DB
  const handleAutoReconnect = async (on: boolean) => {
    // the toggle also reports changes that come from the store, nothing to do for those
    if (on === ReconnectStore.getRawState().enabled) return;

    ReconnectStore.update(s => {
      s.enabled = on;
    });
    LogS.log(0, "[RECONNECT] auto reconnect " + (on ? "enabled" : "disabled"));

    if (!on) {
      // a running cycle ends, nothing is waiting for the app to come back
      AutoReconnectManager.getInstance().stop();
      pendingReconnect.current = false;
      // an old marker must not start a cycle after the setting is switched on again later
      await markConnected(false);
    }
    await DatabaseService.setAppSetting(APP_SETTING_AUTO_RECONNECT, on ? '1' : '0');
  }


  // handle connect disconnect on the buttons
  const handleBtn = async (devIDBtn:string) => {
    // the user decides by hand: a running reconnect cycle must not connect on its own at the same time
    AutoReconnectManager.getInstance().stop();
    pendingReconnect.current = false;

    if(!connFlag) {
      await connDev(devIDBtn);
    } else {
      await doDisco(devID_s).then(() => {
        console.log("Disco done at handleBtn!");
        // if user directly switches from a connected node to another one, we connect to the new one
        if(devIDBtn !== devID_s){
          setTimeout(async () => {
            await connDev(devIDBtn);
          }, 1500);
        }
      });
    }
  }




  return (
    <>
      <IonPage>
        <IonHeader>
          <IonToolbar className="mc-toolbar">
            <IonTitle>Devices</IonTitle>
          </IonToolbar>
        </IonHeader>
        <IonContent className="ion-padding mc-page">
          <IonHeader collapse="condense">
            <IonToolbar className="mc-toolbar">
              <IonTitle size="large">Devices</IonTitle>
            </IonToolbar>
          </IonHeader>

          <IonAlert
            isOpen={setConfAl}
            onDidDismiss={() => redirectConfig()}
            header="Unconfigured Node!"
            message="Please set Callsign etc. and scroll to Save Settings button!"
            buttons={[
              {
                text: "OK",
                handler: () => {
                  redirectConfig();
                },
              },
            ]}
          />

          <IonAlert
            isOpen={shNoPos}
            backdropDismiss={false}
            header="Node has no position"
            message="The node has no position set (0/0). Take the position of the phone, or set it by hand in the Settings."
            buttons={[
              { text: "Later", role: "cancel", handler: () => { setShNoPos(false); if (isAppActive) navigate("/chat"); } },
              { text: "Settings", handler: () => { setShNoPos(false); navigate("/settings"); } },
              {
                text: "Phone GPS",
                handler: () => {
                  setShNoPos(false);
                  setCurrPosGPS().then((r) => {
                    LogS.log(0, "Connect - position from phone after no-position popup: " + r);
                    setNoPosResult(r);
                  });
                },
              },
            ]}
          />

          {/* result of "Phone GPS" in the no-position popup, then on to the chat (or the settings to enter it by hand) */}
          <IonAlert
            isOpen={noPosResult !== null}
            header={phonePosText(noPosResult).header}
            message={phonePosText(noPosResult).message}
            buttons={noPosResult === 'ok' ? ['OK'] : [
              { text: "Later", role: "cancel" },
              { text: "Settings", handler: () => { navigate("/settings"); } },
            ]}
            onDidDismiss={(ev) => {
              const toSettings = ev.detail.role !== "cancel" && noPosResult !== 'ok' && ev.detail.role !== "backdrop";
              setNoPosResult(null);
              if (!toSettings && isAppActive) navigate("/chat");
            }}
          />

          <AlertCard
            isOpen={shAlertCard}
            header={alHeader}
            message={alMsg}
            onDismiss={() => setShAlertCard(false)}
          />

          <IonLoading
            isOpen={shLoadConf}
            onDidDismiss={() => setShLoadConf(false)}
            message={'Loading Config from node. Please wait...'}
          />

          <ConfigSyncRetry progress={syncProgress} onCancel={cancelConfigSync} />

          <div className="mc-stack cn-stack">

            <IonSegment className="cn-seg" value={connView}
              onIonChange={(e) => setConnView(e.detail.value === "lan" ? "lan" : "ble")}>
              <IonSegmentButton value="ble" layout="icon-start">
                <IonIcon icon={bluetoothOutline} />
                <IonLabel>Bluetooth</IonLabel>
              </IonSegmentButton>
              <IonSegmentButton value="lan" layout="icon-start">
                <IonIcon icon={wifiOutline} />
                <IonLabel>LAN</IonLabel>
              </IonSegmentButton>
            </IonSegment>

            {connView === "ble" && <>
            <div className="mc-card">
              <div className="mc-card-head mc-split cn-status">
                <div className="mc-title">
                  <span className="mc-icon"><IonIcon icon={bluetoothOutline} /></span>
                  <div>
                    <div className="mc-card-title">Nearby Nodes</div>
                    <div className="cn-state">
                      {connFlag && lanState !== "idle" ? "Connected over LAN"
                        : connFlag ? "Tap the node to disconnect"
                        : connecting ? "Connecting..."
                        : recState === 'searching' ? <><span className="cn-pulse"></span>Searching for the lost node...</>
                        : recState === 'weak' ? "Signal too weak, move closer to the node"
                        : isScanning ? <><span className="cn-pulse"></span>Scanning, tap to connect</> : "Scan paused"}
                    </div>
                  </div>
                </div>
                {/* the two switches stand under each other on the right of the card */}
                <div className="cn-toggles">
                  <IonToggle onIonChange={() => handleMConly(!showMConly)} checked={showMConly} color="primary" aria-label="MeshCom only">MeshCom only</IonToggle>
                  <IonToggle onIonChange={(e) => handleAutoReconnect(e.detail.checked)} checked={recEnabled} color="primary" aria-label="Auto reconnect">Auto reconnect</IonToggle>
                </div>
              </div>
            </div>

            {/* while connecting or connected only the node in use is shown. A tap on the card connects or disconnects */}
            {scanDevices.filter((dev) => !(connFlag || connecting) || dev.dev_id_ === devID_s).map((dev) => {
              const isTarget = dev.dev_id_ === devID_s && (connFlag || connecting);
              const isConnected = isTarget && connFlag;
              const rssi = parseInt(dev.rssi_);
              // the part of the BLE name in front of the callsign, e.g. "MC-1c24"
              const nodeId = bleNodeCallsign(dev.devName) !== dev.devName
                ? dev.devName.slice(0, dev.devName.length - bleNodeCallsign(dev.devName).length - 1) : "";

              return (
                <div className={"mc-card cn-card cn-tap " + (isConnected ? "is-connected" : "")} key={dev.dev_id_}
                  role="button" tabIndex={0}
                  aria-label={(isConnected ? "Connected, tap to disconnect " : "Disconnected, tap to connect ") + dev.devName}
                  onClick={() => { if (!connecting) handleBtn(dev.dev_id_); }}
                  onKeyDown={(e) => { if ((e.key === "Enter" || e.key === " ") && !connecting) handleBtn(dev.dev_id_); }}>
                  <div className="cn-row">
                    {/* the icon shows the connection state: green check connected, red cross disconnected, spinner connecting */}
                    <span className={"cn-state-icon " + (isConnected ? "is-on" : isTarget ? "is-busy" : "is-off")}>
                      {isTarget && !connFlag ? <IonSpinner name="crescent" /> : <IonIcon icon={isConnected ? checkmarkCircle : closeCircle} />}
                    </span>

                    {/* node id small on the left, the callsign big and bold behind it in the same line */}
                    <div className="cn-namebox">
                      <div className="cn-line1">
                        {nodeId && <span className="cn-nodeid">{nodeId}</span>}
                        <span className="mc-card-title cn-name">{bleNodeCallsign(dev.devName)}</span>
                      </div>
                    </div>

                    {isTarget ?
                      <div className={"cn-statetext " + (isConnected ? "is-on" : "is-busy")}>{isConnected ? "Connected" : "Connecting"}</div>
                    :
                      <div className="cn-signal">
                        <span className="cn-rssi">{dev.rssi_} dBm</span>
                        <SignalBars rssi={rssi} />
                      </div>
                    }

                    <IonButton className="cn-key" fill="outline" color="medium" aria-label="BLE PIN"
                      onClick={(e) => { e.stopPropagation(); openPinModal(dev); }}>
                      <IonIcon slot="icon-only" icon={keyOutline}></IonIcon>
                    </IonButton>
                  </div>
                </div>
              );
            })}

            {scanDevices.length === 0 && !connFlag && !connecting &&
              <div className="mc-empty">
                <IonIcon icon={radioOutline} />
                <div>{isScanning ? "Searching for nodes..." : "Scan paused"}</div>
                <div className="cn-hint">Make sure the node is switched on and Bluetooth is enabled.</div>
              </div>
            }

            {/* the node connected over Bluetooth can be used over the LAN, or added to the LAN list */}
            {connFlag && lanState === "idle" &&
              <LanOfferCard onSwitchToLan={switchToLan} onAddToList={addToLanList} />}
            </>}

            {connView === "lan" &&
              <LanNodesView state={lanState} node={lanNode} host={lanHost} end={lanEnd}
                autoReconnect={lanAutoRec} onAutoReconnect={(on) => { void handleLanAutoReconnect(on); }}
                bleUp={connFlag && lanState === "idle"}
                onConnect={(h, p) => { void lanConnect(h, p); }}
                onDisconnect={() => lanLink.current?.disconnect()} />}

          </div>
        </IonContent>

        {/* PIN Management Modal */}
        <IonModal isOpen={shPinModal} onDidDismiss={closePinModal}>
          <IonHeader>
            <IonToolbar className="mc-toolbar">
              <IonTitle>{pinModalDevice.current?.devName}</IonTitle>
              <IonButtons slot="end">
                <IonButton onClick={() => setShPinModal(false)}>Close</IonButton>
              </IonButtons>
            </IonToolbar>
          </IonHeader>
          <IonContent className="ion-padding mc-page">
            <div className="mc-stack"><div className="mc-card">
            {pinModalReason && (
              <IonText color="warning"><p>{pinModalReason}</p></IonText>
            )}
            {pinModalCurrentPin ? (
              <IonText color="medium"><p>Current PIN: <strong>{pinModalCurrentPin}</strong></p></IonText>
            ) : (
              <IonText color="medium"><p>No PIN set — open connection.</p></IonText>
            )}
            <IonItem>
              <IonInput
                label="New PIN (6 digits)"
                labelPlacement="floating"
                type="text"
                inputmode="numeric"
                maxlength={6}
                value={pinInputVal}
                onIonInput={(e) => setPinInputVal(e.detail.value ?? "")}
              />
            </IonItem>
            <div className="pin-modal-btns">
              <IonButton expand="block" color="primary" onClick={savePinModal}>
                <IonIcon slot="start" icon={checkmarkCircle}></IonIcon>
                Save PIN
              </IonButton>
              <IonButton expand="block" color="danger" fill="outline" onClick={clearPinModal} disabled={!pinModalCurrentPin}>
                <IonIcon slot="start" icon={trashOutline}></IonIcon>
                Clear PIN
              </IonButton>
              {(!connFlag || pinModalDevice.current?.dev_id_ !== devID_s) && (
                <IonText color="warning"><p>Node not connected! Pin change only in Phone DB.</p></IonText>
              )}
            </div>
            </div></div>
          </IonContent>
        </IonModal>

      </IonPage>
    </>
  );
};

export default Tab1;
