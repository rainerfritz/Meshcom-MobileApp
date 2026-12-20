import { Navigate, Route } from 'react-router-dom';
import {
  IonApp,
  IonIcon,
  IonRouterOutlet,
  IonTabBar,
  IonTabButton,
  IonTabs,
  setupIonicReact
} from '@ionic/react';
import { IonReactRouter } from '@ionic/react-router';
import { chatboxEllipses, bluetooth, settings, globe, move, informationCircleOutline } from 'ionicons/icons';
import Tab1 from './pages/Connect';
import Tab2 from './pages/Settings';
import Tab3 from './pages/Chat';
import Mheard from './pages/Mheard';
import Info from './pages/Info';
import Map from './pages/Map';
import BleDiscoAlert from './components/BleDiscoAlert';
import ReconnectBanner from './components/ReconnectBanner';

/* Core CSS required for Ionic components to work properly */
import '@ionic/react/css/core.css';

/* Basic CSS for apps built with Ionic */
import '@ionic/react/css/normalize.css';
import '@ionic/react/css/structure.css';
import '@ionic/react/css/typography.css';

/* Optional CSS utils that can be commented out */
import '@ionic/react/css/padding.css';
import '@ionic/react/css/float-elements.css';
import '@ionic/react/css/text-alignment.css';
import '@ionic/react/css/text-transformation.css';
import '@ionic/react/css/flex-utils.css';
import '@ionic/react/css/display.css';

/**
 * Ionic Dark Mode
 * -----------------------------------------------------
 * For more info, please see:
 * https://ionicframework.com/docs/theming/dark-mode
 */

/* import '@ionic/react/css/palettes/dark.always.css'; */
/* import '@ionic/react/css/palettes/dark.class.css'; */
import '@ionic/react/css/palettes/dark.system.css';

/* Theme variables */
import './theme/variables.css';
import './theme/modern.css';

// AppState Fore-Background
import AppActiveState from './store/AppActive';
import { useEffect } from 'react';
import { App } from '@capacitor/app';

import DataBaseService from './DBservices/DataBaseService';
import ChatUnseenStore from './store/ChatUnseenStore';
import ChatViewStore from './store/ChatViewStore';
import { Capacitor, SystemBars, SystemBarsStyle } from '@capacitor/core';
import NodeInfoStore from './store/NodeInfoStore';
import Mc5Store from './store/Mc5Store';
import Mc5Keys from './pages/Mc5Keys';
import { SignNotices } from './components/mc5/SignNotices';
import { loadSignSwitch } from './mc5/signSwitch';
import DatabaseService from './DBservices/DataBaseService';
import ReconnectStore from './store/ReconnectStore';
import LanLinkStore from './store/LanLinkStore';
import { APP_SETTING_AUTO_RECONNECT, APP_SETTING_LAST_DEVICE, APP_SETTING_WAS_CONNECTED } from './utils/AppSettingKeys';
import { coldStartDue } from './utils/AutoReconnectManager';
import LogS from './utils/LogService';
import PageErrorBoundary from './components/PageErrorBoundary';
import { initForegroundService } from './utils/ForegroundServiceManager';



setupIonicReact();

const Appl: React.FC = () => {

    // any channel with an unseen message shows a badge dot on the Chat tab icon
    // only channels listed on the Chat page count: "ALL", "DM" and the groups of the currently connected node,
    // otherwise a flag left over from a group of a previously connected node could never be cleared
    const unseenFlags = ChatUnseenStore.useState(s => s.unseenFlags);
    const nodeGroups = NodeInfoStore.useState(s => [s.infoData.GCB0, s.infoData.GCB1, s.infoData.GCB2, s.infoData.GCB3, s.infoData.GCB4, s.infoData.GCB5].join(','));
    const visibleChatKeys = ["ALL", "DM", ...nodeGroups.split(',').filter(g => g !== '0' && g !== '')];
    // an image, voice message or file nobody has looked at yet (MeshCom 5)
    const hasUnseenObject = Mc5Store.useState(s => s.objects.some(o => o.direction === 1 && !o.seen && !DatabaseService.isBlocked(o.peer.toUpperCase(), "DM")));
    const hasUnseenChat = hasUnseenObject || visibleChatKeys.some(k => unseenFlags[k]);

    // a chat is open on the Chat tab: no router swipe back, the swipe goes back to the chat list
    const inChatView = ChatViewStore.useState(s => s.inChatView);

  // Android: colour of the status bar and navigation bar icons follows the theme the app really shows
  // (the CSS colour scheme), not the device setting. Otherwise the icons can be white on the light theme.
  useEffect(() => {
    if (Capacitor.getPlatform() !== 'android') return;
    const scheme = window.matchMedia('(prefers-color-scheme: dark)');
    const applyBarStyle = () => {
      SystemBars.setStyle({ style: scheme.matches ? SystemBarsStyle.Dark : SystemBarsStyle.Light })
        .catch(err => console.log('SystemBars style not set: ' + err));
    };
    applyBarStyle();
    scheme.addEventListener('change', applyBarStyle);
    return () => scheme.removeEventListener('change', applyBarStyle);
  }, []);

  // set initial app is axctive state and add event listener
  useEffect(() => {

    // init DB
    const initDB = async () => {
      console.log('Initializing Database');
      await DataBaseService.initializeDatabase();
      // the LAN card may have read its saved nodes before the DB (and the LanNodes table) was ready: reload them
      LanLinkStore.update(s => { s.savedVersion++; });

      loadSignSwitch().catch(() => undefined);

      // auto reconnect setting and the last node. Off, unless the user switched it on
      try {
        const autoRec = await DataBaseService.getAppSetting(APP_SETTING_AUTO_RECONNECT);
        const lastDev = await DataBaseService.getAppSetting(APP_SETTING_LAST_DEVICE);
        const wasConn = await DataBaseService.getAppSetting(APP_SETTING_WAS_CONNECTED);
        const coldStart = coldStartDue(autoRec === '1', lastDev ?? "", wasConn);
        ReconnectStore.update(s => {
          s.enabled = autoRec === '1';
          s.lastDeviceId = lastDev ?? "";
          s.coldStartPending = coldStart;
        });
        LogS.log(0, "[RECONNECT] auto reconnect is " + (autoRec === '1' ? "on" : "off") + ", last node: " + (lastDev ?? "none")
          + ", connection was up at app end: " + (wasConn === '1'));
        if (coldStart) {
          LogS.log(0, "[RECONNECT] cold start: a connection was up when the app ended, the Connect tab starts the cycle");
        }
      } catch (error) {
        LogS.log(1, "[RECONNECT] could not load the auto reconnect setting: " + error);
      }
    };
    // call init DB
    initDB();
    // android: foreground service with a notification while a node is connected
    initForegroundService();
    
    // check wether app is in background or not
    App.addListener('appStateChange', ({ isActive }) => {
      console.log('App state changed. Is active?', isActive);
      // update config in store state
      const newAppstate = isActive;
      AppActiveState.update(s => {
        s.active = newAppstate;
      });
    });
  }, []);


  return (

    <IonApp>
    <IonReactRouter>
      <BleDiscoAlert />
      <ReconnectBanner />
      <SignNotices />
      <IonTabs>
        <IonRouterOutlet swipeGesture={Capacitor.getPlatform() === 'ios' && !inChatView}>
          <Route path="/connect" element={<PageErrorBoundary name="Connect"><Tab1 /></PageErrorBoundary>} />
          <Route path="/settings" element={<PageErrorBoundary name="Settings"><Tab2 /></PageErrorBoundary>} />
          <Route path="/chat" element={<PageErrorBoundary name="Chat"><Tab3 /></PageErrorBoundary>} />
          <Route path="/map" element={<PageErrorBoundary name="Map"><Map /></PageErrorBoundary>} />
          <Route path="/mheard" element={<PageErrorBoundary name="MHeard"><Mheard /></PageErrorBoundary>} />
          <Route path="/info" element={<PageErrorBoundary name="Info"><Info /></PageErrorBoundary>} />
          <Route path="/mc5keys" element={<PageErrorBoundary name="Signature keys"><Mc5Keys /></PageErrorBoundary>} />
          <Route path="/" element={<Navigate to="/connect" replace />} />
        </IonRouterOutlet>
        <IonTabBar slot="bottom">
          <IonTabButton tab="tab1" href="/connect">
            <IonIcon aria-hidden="true" icon={bluetooth} />
          </IonTabButton>
          <IonTabButton tab="tab2" href="/settings">
            <IonIcon aria-hidden="true" icon={settings} />
          </IonTabButton>
          <IonTabButton tab="info" href="/info">
            <IonIcon aria-hidden="true" icon={informationCircleOutline} />
          </IonTabButton>
          <IonTabButton tab="tab3" href="/chat">
            <IonIcon aria-hidden="true" icon={chatboxEllipses} />
            {hasUnseenChat && (
              <span style={{
                position: 'absolute',
                top: '4px',
                right: 'calc(50% - 22px)',
                width: '16px',
                height: '16px',
                borderRadius: '50%',
                backgroundColor: '#2dd36f',
                border: '2px solid var(--ion-tab-bar-background, #000)',
                boxShadow: '0 0 2px rgba(0,0,0,0.6)'
              }} />
            )}
          </IonTabButton>
          <IonTabButton tab="map" href="/map">
            <IonIcon aria-hidden="true" icon={globe} />
          </IonTabButton>
          <IonTabButton tab="mheard" href="/mheard">
            <IonIcon aria-hidden="true" icon={move} />
          </IonTabButton>
          
        </IonTabBar>
      </IonTabs>
    </IonReactRouter>
  </IonApp>

)};

export default Appl;
