import { Capacitor } from '@capacitor/core';
import { ForegroundService, Importance, ServiceType } from '@capawesome-team/capacitor-android-foreground-service';
import BLEconnStore from '../store/BLEconnected';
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
 * The service starts when ble_connected turns true and stops when it turns false. The notification shows that the
 * app runs and offers Disconnect and Exit (handled in Connect.tsx).
 */

const NOTIFICATION_ID = 4711;
const CHANNEL_ID = 'meshcom_connection';

// connectedDevice is not in the plugin's ServiceType enum, the plugin passes the number on to startForeground()
const SERVICE_TYPE_CONNECTED_DEVICE = 16 as ServiceType;

export const FGS_BUTTON_DISCONNECT = 1;
export const FGS_BUTTON_EXIT = 2;

let running = false;
let channelCreated = false;

const start = async () => {
  if (running) return;
  running = true;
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
    await ForegroundService.startForegroundService({
      id: NOTIFICATION_ID,
      title: 'MeshCom connected',
      body: 'Connected to the node, messages are received in the background',
      smallIcon: 'meshcom_logo_32x32_transp_gray',
      notificationChannelId: CHANNEL_ID,
      serviceType: SERVICE_TYPE_CONNECTED_DEVICE,
      silent: true,
      buttons: [
        { id: FGS_BUTTON_DISCONNECT, title: 'Disconnect' },
        { id: FGS_BUTTON_EXIT, title: 'Exit' },
      ],
    });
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

/** call once at app start: follows the BLE connection state */
export const initForegroundService = () => {
  if (Capacitor.getPlatform() !== 'android') return;
  BLEconnStore.subscribe(
    (s) => s.ble_connected,
    (connected) => {
      if (connected) start();
      else stop();
    }
  );
};
