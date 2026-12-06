import { Capacitor } from '@capacitor/core';
import { ForegroundService, Importance, ServiceType } from '@capawesome-team/capacitor-android-foreground-service';
import BLEconnStore from '../store/BLEconnected';
import LanLinkStore from '../store/LanLinkStore';
import LogS from './LogService';

/**
 * Android foreground service while a node is connected.
 *
 * Android freezes a background app after a few seconds and may end it later. A running foreground service with its
 * notification marks the process as in use, so the app process and the BLE connection stay alive. The JS in the
 * WebView still pauses in the background (Chromium pauses the hidden WebView): the BLE data the node sends meanwhile
 * waits in the app process and reaches the MessageHandler when the app comes back to the foreground. Device test
 * 2026-12-05: no data lost while the process stayed alive, no local notifications while the screen was locked.
 *
 * The service runs while a node is connected (ble_connected, over BLE or LAN) and while a lost LAN link reconnects
 * (LanLinkStore.reconnecting): the notification then says so instead of going away and coming back. A stop waits
 * STOP_DELAY_MS, so the short gap between the two flags at a reconnect does not end the service. The notification
 * offers Disconnect and Exit (handled in Connect.tsx).
 */

const NOTIFICATION_ID = 4711;
const CHANNEL_ID = 'meshcom_connection';

// connectedDevice is not in the plugin's ServiceType enum, the plugin passes the number on to startForeground()
const SERVICE_TYPE_CONNECTED_DEVICE = 16 as ServiceType;

export const FGS_BUTTON_DISCONNECT = 1;
export const FGS_BUTTON_EXIT = 2;

// a stop waits this long: a link that is up again meanwhile keeps the service
const STOP_DELAY_MS = 2000;

let running = false;
let channelCreated = false;
type FgsText = 'connected' | 'reconnecting' | 'paused';
let shownText: FgsText = 'connected';
let stopTimer: ReturnType<typeof setTimeout> | null = null;

const TEXTS: Record<FgsText, { title: string, body: string }> = {
  connected: { title: 'MeshCom connected', body: 'Connected to the node, messages are received in the background' },
  reconnecting: { title: 'MeshCom reconnecting', body: 'Connection to the node lost, MeshCom connects again' },
  paused: { title: 'MeshCom paused', body: 'LAN connection paused in the background, it connects again when you open the app' },
};

const notification = (text: FgsText) => ({
  id: NOTIFICATION_ID,
  title: TEXTS[text].title,
  body: TEXTS[text].body,
  smallIcon: 'meshcom_logo_32x32_transp_gray',
  notificationChannelId: CHANNEL_ID,
  serviceType: SERVICE_TYPE_CONNECTED_DEVICE,
  silent: true,
  buttons: [
    { id: FGS_BUTTON_DISCONNECT, title: 'Disconnect' },
    { id: FGS_BUTTON_EXIT, title: 'Exit' },
  ],
});

const start = async (text: FgsText) => {
  if (running) {
    if (text === shownText) return;
    shownText = text;
    try {
      await ForegroundService.updateForegroundService(notification(text));
    } catch (error) {
      LogS.log(1, "[FGS] could not update the notification: " + error);
    }
    return;
  }
  running = true;
  shownText = text;
  try {
    if (!channelCreated) {
      await ForegroundService.createNotificationChannel({
        id: CHANNEL_ID,
        name: 'Connection',
        description: 'Shows that MeshCom is connected to a node',
        importance: Importance.Low,
      });
      channelCreated = true;
    }
    await ForegroundService.startForegroundService(notification(text));
    LogS.log(0, "[FGS] foreground service started");
  } catch (error) {
    running = false;
    LogS.log(1, "[FGS] could not start the foreground service: " + error);
  }
};

const stop = async () => {
  if (!running) return;
  running = false;
  try {
    await ForegroundService.stopForegroundService();
    LogS.log(0, "[FGS] foreground service stopped");
  } catch (error) {
    LogS.log(1, "[FGS] could not stop the foreground service: " + error);
  }
};

const follow = () => {
  const connected = BLEconnStore.getRawState().ble_connected;
  const { reconnecting, paused } = LanLinkStore.getRawState();
  if (connected || reconnecting) {
    if (stopTimer) clearTimeout(stopTimer);
    stopTimer = null;
    start(connected ? 'connected' : paused ? 'paused' : 'reconnecting');
  } else if (running && !stopTimer) {
    stopTimer = setTimeout(() => {
      stopTimer = null;
      if (!BLEconnStore.getRawState().ble_connected && !LanLinkStore.getRawState().reconnecting) stop();
    }, STOP_DELAY_MS);
  }
};

/** call once at app start: follows the node connection (BLE or LAN) and a LAN reconnect */
export const initForegroundService = () => {
  if (Capacitor.getPlatform() !== 'android') return;
  BLEconnStore.subscribe((s) => s.ble_connected, follow);
  LanLinkStore.subscribe((s) => s.reconnecting, follow);
  LanLinkStore.subscribe((s) => s.paused, follow);
};
