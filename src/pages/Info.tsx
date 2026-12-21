
// import components
import { IonButton, IonButtons, IonContent, IonHeader, IonIcon, IonItem, IonLabel, IonList, IonModal, IonPage, IonTitle, IonToast, IonToolbar } from '@ionic/react';
import { locationOutline, thermometerOutline, hardwareChipOutline } from 'ionicons/icons';
import { useLocation } from 'react-router-dom';
import { useStoreState } from 'pullstate';
import { getConfigStore, getGpsData, getSensorSettings, getWxData, getDevID } from '../store/Selectors';
import ConfigStore from '../store/ConfStore';
import { ConfType, GpsData, WxData, SensorSettings, SensorSettingsS1, InfoDataS1, InfoDataS2, NodeSettings } from '../utils/AppInterfaces';
import {useBLE} from '../hooks/BleHandler';
import AppActiveState  from '../store/AppActive';
import { DevIDStore } from '../store';

// import css
import './Info.css';
import GpsDataStore from '../store/GpsData';
import WxDataStore from '../store/WxData';
import { Fragment, useEffect, useRef, useState } from 'react';
import SensorSettingsStore from '../store/SensorSettings';
import NodeSettingsStore from '../store/NodeSettingsStore';
import BLEconnStore from '../store/BLEconnected';
import ConfigObject from '../utils/ConfigObject';
import LogS from '../utils/LogService';
import SensorSettingsS1Store from '../store/SensorSettingsS1';
import NodeInfoStoreS1 from '../store/NodeInfoStoreS1';
import NodeInfoStoreS2 from '../store/NodeInfoStoreS2';
import { Clipboard } from '@capacitor/clipboard';
import { App } from '@capacitor/app';
import { Capacitor } from '@capacitor/core';
import { inaReadings } from '../utils/Ina226';
import { chargeInfo } from '../utils/BatteryCharge';
import { wxLiveRows } from '../utils/WxLive';
import { altInfoText } from '../utils/Altitude';
import { sensorChips, SensorState } from '../utils/SensorChips';
import LicenceNotice from '../components/LicenceNotice';
import Mc5Store, { canUse } from '../store/Mc5Store';
import { Feature } from '../mc5/types';
import { quantityState, Q_TEMP, Q_TOUT, Q_HUM, Q_PRES, Q_QNH, Q_ALT, Q_GAS, Q_CO2, Q_INA226, Q_UVI, Q_WIND } from '../utils/SensorValid';



// create info page
const Info: React.FC = () => {



  //config from sate store
  const config_s:ConfType = useStoreState(ConfigStore, getConfigStore);

  // get GpsData from store
  const gps_s:GpsData = useStoreState(GpsDataStore, getGpsData);

  // get WxData from store
  const wx_s:WxData = useStoreState(WxDataStore, getWxData);

  // node settings (GPS on/off)
  const nodeSettings_s:NodeSettings = useStoreState(NodeSettingsStore, s => s.nodeSettings);

  // Sensor Settings
  const SensorSettings_s:SensorSettings = useStoreState(SensorSettingsStore, getSensorSettings);

  const sensorSettingsS1_s:SensorSettingsS1 = SensorSettingsS1Store.useState(s => s.sensorSettingsS1);

  // node info S1 (build date)
  const infoDataS1_s:InfoDataS1 = NodeInfoStoreS1.useState(s => s.infoDataS1);

  // node info S2 (battery charge state), only sent by boards with a PMU that reports it
  const infoDataS2_s:InfoDataS2 = NodeInfoStoreS2.useState(s => s.infoDataS2);
  const charge = chargeInfo(infoDataS2_s);

  // app active state
  const app_active_s:boolean = AppActiveState.useState(s => s.active);

  // for BLE usage we ned the device ID and the BLE connected state
  useStoreState(DevIDStore, getDevID); // keeps the page subscribed to the device ID (re-renders on change)
  const ble_connected = BLEconnStore.useState(s => s.ble_connected);


  // for updating we need access to BLE
  const {sendTxtCmdNode, updateDevID, updateBLEConnected} = useBLE();

  // update info page with interval when page is active
  // first command 1 s after entering the tab, so the view can render first, then one command every 3.5 s
  const firstUpdateDelay = 1000; // ms
  const updateInterval = 3500; // ms
  const updateTimerRef = useRef<number>(0);
  const firstUpdateRef = useRef<number>(0);

  // update commands to the phone so we get the jsons etc
  const cmds = ["--info", "--pos", "--wx", "--seset"];
  const cmd_index = useRef<number>(0);
  // Whether this tab is the one currently shown. Derived from the router location instead of
  // useIonViewDidEnter/useIonViewWillLeave: those Ionic view lifecycle events never fire in this
  // IonTabs + react-router v6 setup, which is why the update timer used to stay off.
  const location = useLocation();
  const pageActive = location.pathname.replace(/\/+$/, "") === "/info";

  // log window state - the update timer pauses while the log is open
  const [shLog, setShLog] = useState<boolean>(false);
  const [logMsgs, setLogMsgs] = useState<string []>([]);
  const [copyToastMsg, setCopyToastMsg] = useState<string>("");


  // owns the whole update timer lifecycle. Runs with a fresh closure on every relevant change,
  // so it also starts by itself when the node connects while we are already sitting on the page.
  useEffect(() => {
    const callSignOk = config_s.callSign !== "" && config_s.callSign !== "XX0XXX-00";

    if (!pageActive || !app_active_s || !ble_connected || !callSignOk || shLog) {
      console.log('Info Tab: Update Timer off - pageActive:' + pageActive + ' appActive:' + app_active_s
                  + ' bleConnected:' + ble_connected + ' callSignOk:' + callSignOk + ' logOpen:' + shLog);
      clearUpdtTimer();
      return;
    }

    // prime the BLE hook of this component instance with the current values
    console.log("Info Tab: BLE Device ID: " + ConfigObject.getBleDevId());
    updateDevID(ConfigObject.getBleDevId());
    updateBLEConnected(ble_connected);

    console.log('Info Tab: Starting Update Timer');
    startUpdtTimer();

    return () => clearUpdtTimer();
  }, [pageActive, app_active_s, ble_connected, config_s.callSign, shLog]);


  // starts the update timer. The conditions are owned by the effect above.
  const startUpdtTimer = () => {

    // clear timers if they are running
    window.clearTimeout(firstUpdateRef.current);
    window.clearInterval(updateTimerRef.current);

    const sendNextCmd = () => {
      console.log('Info Tab: updateTimer ');
      if(cmd_index.current >= cmds.length) cmd_index.current = 0;
      // send the command via BLE
      sendTxtCmdNode(cmds[cmd_index.current]);
      // update index
      cmd_index.current = (cmd_index.current + 1) % cmds.length;
    };

    // first command after a short delay, then the commands one after the other
    firstUpdateRef.current = window.setTimeout(() => {
      sendNextCmd();
      updateTimerRef.current = window.setInterval(sendNextCmd, updateInterval);
    }, firstUpdateDelay);
  }


  // clear the update timer
  const clearUpdtTimer = () => {
    //console.log('Info Tab: Clearing Update Timer');
    window.clearTimeout(firstUpdateRef.current);
    window.clearInterval(updateTimerRef.current);
    cmd_index.current = 0;
  }

  // handle log window and messages. The update timer pauses/resumes via the shLog dependency
  // of the timer effect above.
  const openLogWindow = () => {
    // present the modal first and fill the list afterwards (onDidPresent), up to 550 entries
    // block the UI long enough that the first tap looked like it did nothing
    setShLog(true);
  }

  // copy the array, LogS mutates its own array in place
  const fillLogMsgs = () => {
    setLogMsgs([...LogS.logs]);
  }

  // copy the whole log to the clipboard, oldest entry first, so users can paste it into a mail
  const copyLogMsgs = async () => {
    let appVersion = "unknown";
    try {
      const info = await App.getInfo();
      appVersion = info.version + " (" + info.build + ")";
    } catch {
      // App.getInfo is not available on web
    }
    const header = "MeshCom App " + appVersion + " - " + Capacitor.getPlatform() + " - " + new Date().toLocaleString();
    const logText = header + "\n\n" + [...LogS.logs].reverse().join("\n");

    try {
      await Clipboard.write({ string: logText });
      setCopyToastMsg("Log copied to clipboard");
    } catch {
      setCopyToastMsg("Copy failed");
    }
  }

  const clearLogMsgs = () => {
    LogS.clearLogs();
    setLogMsgs([]);
  }

  const closeLogWindow = () => {
    setShLog(false);
    setLogMsgs([]);
  }




  // battery meter colour
  const batLevel = config_s.bat_perc <= 15 ? 'is-bad' : config_s.bat_perc <= 30 ? 'is-warn' : '';
  const batWidth = Math.max(0, Math.min(100, config_s.bat_perc));

  // one label/value row
  const row = (label:string, value:React.ReactNode, cls:string = '') => (
    <div className="mc-row">
      <div className="mc-label">{label}</div>
      <div className={"mc-value " + cls}>{value}</div>
    </div>
  );

  // seconds until the next position beat as "5m 20s", below a minute just "42s"
  const fmtNextPos = (sec:number) => {
    const total = Math.max(0, Math.floor(sec));
    const m = Math.floor(total / 60);
    const s = total % 60;
    return m > 0 ? m + "m " + s + "s" : s + "s";
  }

  // gps date arrives as "YYYY-MM-DD HH:MM:SS"
  const [gpsDate, gpsTime] = (gps_s.DATE || "").split(" ");

  // The node reports 0 for a sensor it does not have, so a value of 0 is only shown when an
  // enabled sensor can really deliver it (temperature can be 0 °C)
  const tempSensorOn = SensorSettings_s.BME || SensorSettings_s.BMP || SensorSettings_s.BMP3 || SensorSettings_s[680]
                       || SensorSettings_s.AHT || SensorSettings_s.LPS33;
  const showTemp = tempSensorOn || wx_s.TEMP !== 0;
  const showTout = SensorSettings_s.OW || wx_s.TOUT !== 0;

  // row of a quantity by its validity bit (W.VOK / W.VBAD): value, "—" for a sensor that does not answer, no row
  // without a sensor. Older firmware sends no bits: unknownShow is then the old rule
  const qrow = (label:string, bit:number, unknownShow:boolean, text:string) => {
    switch (quantityState(wx_s, bit)) {
      case "value": return row(label, text);
      case "failed": return row(label, <>— <small className="mc-note">sensor not responding</small></>);
      case "none": return null;
      default: return unknownShow ? row(label, text) : null;
    }
  };
  // UV index and wind: the text is there only if the node sent a sample
  const live = new Map(wxLiveRows(wx_s).map((r) => [r.label, r.value]));
  const liveRows = ([["UV Index", Q_UVI], ["Wind", Q_WIND], ["Gust", Q_WIND]] as const)
    .map(([label, bit]) => [label, bit, live.get(label)] as const);

  // sensor chip: on, off, or enabled but not found on the node
  const chip = (label:string, state:SensorState) => (
    <span className={"mc-chip" + (state === "on" ? " is-on" : state === "missing" ? " is-missing" : "")} key={label}
      title={state === "missing" ? label + " not found" : undefined}>{label}</span>
  );


  const showKeys = Mc5Store.useState(s => canUse(s.status, Feature.proof) || s.keys.own !== null || s.keys.known.length > 0);

  return (
    <IonPage>
      <IonHeader>
        <IonToolbar className="mc-toolbar">
          <IonTitle>Info</IonTitle>
        </IonToolbar>
      </IonHeader>
      <IonContent className="ion-padding mc-page">
        <IonHeader collapse="condense">
          <IonToolbar className="mc-toolbar">
            <IonTitle size="large">Info</IonTitle>
          </IonToolbar>
        </IonHeader>

        <div className="mc-stack">

          <div className="mc-card mc-hero">
            <div className="mc-hero-top">
              <div>
                {charge?.noBattery
                  ? <div className="mc-hero-main mc-hero-text">No Battery</div>
                  : <div className="mc-hero-main">{config_s.bat_perc}<small>%</small></div>}
                <div className="mc-hero-sub">Battery</div>
                {charge && charge.text !== "" && <div className={"mc-hero-charge" + (charge.good ? " is-good" : "")}>{charge.text}</div>}
              </div>
              <div className="mc-stats">
                <div className="mc-stat">
                  <div className="mc-stat-value">{config_s.bat_volt}V</div>
                  <div className="mc-stat-label">Voltage</div>
                </div>
                <div className="mc-stat">
                  <div className="mc-stat-value">{config_s.hw}</div>
                  <div className="mc-stat-label">Hardware</div>
                </div>
              </div>
            </div>
            {!charge?.noBattery && <div className={"mc-meter " + batLevel}><span style={{ width: batWidth + "%" }}></span></div>}
          </div>

          <div className="mc-card">
            <div className="mc-card-head">
              <div className="mc-icon"><IonIcon icon={locationOutline} /></div>
              <div className="mc-card-title">GPS</div>
              <div className="mc-card-actions">
                {nodeSettings_s.GPS
                  ? <span className={"mc-badge " + (gps_s.SFIX ? "is-good" : "is-warn")}>{gps_s.SFIX ? 'Fix' : 'No Fix'}</span>
                  : <span className="mc-badge">OFF</span>}
              </div>
            </div>
            <div className="mc-rows">
              {row("Latitude", gps_s.LAT.toFixed(4) + "°")}
              {row("Longitude", gps_s.LON.toFixed(4) + "°")}
              {row("Altitude", altInfoText(gps_s.ALT))}
              {nodeSettings_s.GPS && row("Satellites", gps_s.SAT)}
              {nodeSettings_s.GPS && row("HDOP", gps_s.HDOP)}
              {row("Next POS", fmtNextPos(gps_s.NEXT))}
              {row("UTC Offset", config_s.node_utc_offset + " h")}
              {row("Date", gpsDate)}
              {row("Time", gpsTime)}
            </div>
          </div>

          <div className="mc-card">
            <div className="mc-card-head">
              <div className="mc-icon"><IonIcon icon={thermometerOutline} /></div>
              <div className="mc-card-title">Sensors</div>
            </div>
            <div className="mc-rows">
              {qrow("Temp", Q_TEMP, showTemp, wx_s.TEMP.toFixed(1) + " °C")}
              {qrow("TOUT", Q_TOUT, showTout, wx_s.TOUT.toFixed(1) + " °C")}
              {qrow("Humidity", Q_HUM, wx_s.HUM !== 0, wx_s.HUM.toFixed(1) + " %")}
              {qrow("Press", Q_PRES, wx_s.PRES !== 0, wx_s.PRES.toFixed(1) + " hPa")}
              {qrow("QNH", Q_QNH, wx_s.QNH !== 0, wx_s.QNH.toFixed(1) + " hPa")}
              {liveRows.map(([label, bit, text]) => <Fragment key={label}>{qrow(label, bit, text !== undefined, text ?? "—")}</Fragment>)}
              {qrow("GasRes", Q_GAS, wx_s.GAS !== 0, wx_s.GAS.toFixed(1) + " kΩ")}
              {qrow("eCO2", Q_CO2, wx_s.CO2 !== 0, wx_s.CO2.toFixed(0) + " ppm")}
              {qrow("Alt Press", Q_ALT, wx_s.PRES !== 0, wx_s.ALT.toFixed(0) + " m")}
              {inaReadings(wx_s).map(([label, text]) => <Fragment key={label}>{qrow(label, Q_INA226, sensorSettingsS1_s.INA226, text)}</Fragment>)}
            </div>
            <div className="mc-section-title">Enabled sensors</div>
            <div className="mc-chips">
              {sensorChips(SensorSettings_s, sensorSettingsS1_s, wx_s).map((c) => chip(c.label, c.state))}
            </div>
            <div className="mc-rows mc-rows-after">
              {row("OneWire Pin", SensorSettings_s.OWPIN)}
            </div>
          </div>

          <div className="mc-card">
            <div className="mc-card-head">
              <div className="mc-icon"><IonIcon icon={hardwareChipOutline} /></div>
              <div className="mc-card-title">Firmware</div>
            </div>
            <div className="mc-rows">
              {row("Version", config_s.fw_ver)}
              {row("Build", infoDataS1_s.BDATE)}
              {row("App Version", "4.31")}
            </div>
          </div>

          <div id="LogBtn">
            <IonButton className="mc-pill" fill='outline' color='primary' onClick={() => openLogWindow()}>Log</IonButton>
          </div>

          {showKeys &&
            <div className="mc-card" style={{ padding: "12px 16px" }}>
              <p>Signatures show that a message really comes from the station it names.</p>
              <IonButton fill="outline" shape="round" size="small" routerLink="/mc5keys">Signature keys</IonButton>
            </div>}

          <div className="mc-card" style={{ padding: "12px 16px" }}>
            <LicenceNotice />
          </div>

        </div>
        <IonModal isOpen={shLog} onDidPresent={fillLogMsgs} onDidDismiss={closeLogWindow}>
          <IonHeader>
            <IonToolbar>
              <IonTitle>LOG</IonTitle>
              <IonButtons slot="start">
                <IonButton onClick={() => clearLogMsgs()}>Clear</IonButton>
              </IonButtons>
              <IonButtons slot="end">
                <IonButton onClick={() => copyLogMsgs()}>Copy</IonButton>
                <IonButton onClick={() => closeLogWindow()}>Close</IonButton>
              </IonButtons>
            </IonToolbar>
          </IonHeader>
          <IonContent className="ion-padding">
            <IonList>
              {logMsgs.map((log, i) => (
                <IonItem key={i}>
                  <IonLabel className="ion-text-wrap">{log}</IonLabel>
                </IonItem>
              ))}
            </IonList>
          </IonContent>
          {/* the modal has no footer: keep the list above the Android navigation bar (edge-to-edge) */}
          <div className="log-safe-bottom" />
          <IonToast
            isOpen={copyToastMsg !== ""}
            message={copyToastMsg}
            duration={2000}
            onDidDismiss={() => setCopyToastMsg("")}
          />
        </IonModal>

      </IonContent>
    </IonPage>
  );
};

export default Info;
