/**
 * Result of taking the phone position for the node.
 *
 * denied:   the app may not use the location (permission refused, on Android "don't ask again" included)
 * disabled: the location services of the phone are switched off
 * error:    anything else (timeout, no fix)
 */
export type PhonePosResult = 'ok' | 'denied' | 'disabled' | 'error';

/**
 * Sort an error of @capacitor/geolocation. The plugin reports codes like OS-PLUG-GLOC-0003 with messages such as
 * "Location permission request was denied." or "Location services are not enabled.", iOS uses similar texts.
 */
export const classifyGeoError = (error: unknown): Exclude<PhonePosResult, 'ok'> => {
  const msg = String((error as { message?: string })?.message ?? error ?? '').toLowerCase();
  if (msg.includes('permission') || (msg.includes('denied') && !msg.includes('enable'))) return 'denied';
  if (msg.includes('not enabled') || msg.includes('disabled') || msg.includes('enable location') || msg.includes('location services')) return 'disabled';
  return 'error';
};

/** popup texts for the result of taking the phone position (Settings button and the no-position popup after a connect) */
export const phonePosText = (r: PhonePosResult | null): { header: string; message: string } => {
  switch (r) {
    case 'ok':
      return { header: 'Location set', message: 'The position of the phone was sent to the node.' };
    case 'denied':
      return {
        header: 'Location not allowed',
        message: 'MeshCom may not use the location of the phone. Allow Location for MeshCom in the app settings, or enter the position by hand in the Settings.',
      };
    case 'disabled':
      return {
        header: 'Location services off',
        message: 'The location services of the phone are switched off. Switch them on, or enter the position by hand in the Settings.',
      };
    case 'error':
      return {
        header: 'No position',
        message: 'The phone could not determine its position. Try again outdoors, or enter the position by hand in the Settings.',
      };
    default:
      return { header: '', message: '' };
  }
};

/** a configured node (callsign set) without position: lat and lon both 0 */
export const nodeHasNoPosition = (callSign: string, lat: number, lon: number): boolean => {
  const unconfigured = callSign === '' || callSign === 'XX0XXX-00';
  return !unconfigured && lat === 0 && lon === 0;
};
