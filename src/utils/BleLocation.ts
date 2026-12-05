import { Capacitor } from '@capacitor/core';
import { Device } from '@capacitor/device';

/**
 * Does a BLE scan on this phone need the location services switched on?
 *
 * Android 12 (API 31) and newer: no. The app declares BLUETOOTH_SCAN with neverForLocation and initializes the BLE
 * plugin with androidNeverForLocation, so neither the location permission nor the location services are used for BLE.
 * Android 11 and older: yes. The scan needs the location permission and the location services switched on, otherwise
 * it returns no results without an error.
 * iOS: never.
 */
export const ANDROID_S_API = 31;

/** pure rule, tested */
export const bleNeedsLocation = (platform: string, androidSdk: number | undefined): boolean => {
  if (platform !== 'android') return false;
  // unknown version: assume an old phone, the check only costs a look at the location services
  if (androidSdk === undefined) return true;
  return androidSdk < ANDROID_S_API;
};

let cached: boolean | null = null;

export const bleNeedsLocationOnThisPhone = async (): Promise<boolean> => {
  if (cached !== null) return cached;
  const platform = Capacitor.getPlatform();
  let sdk: number | undefined;
  if (platform === 'android') {
    try {
      sdk = (await Device.getInfo()).androidSDKVersion;
    } catch {
      sdk = undefined;
    }
  }
  cached = bleNeedsLocation(platform, sdk);
  return cached;
};
