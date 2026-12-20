import ChatSettingsStore from '../../store/ChatSettingsStore';
import DatabaseService from '../../DBservices/DataBaseService';
import { APP_SETTING_CHAT_FAV_CALLS } from '../../utils/AppSettingKeys';
import { MIN_CHAR_CALLSIGN } from './chatUtils';

export function useFavCallsigns(favCallsigns: string[]) {
  // store the favourite list in the store and the DB
  const saveFavCallsigns = (list:string[]) => {
    ChatSettingsStore.update(s => { s.favCallsigns = list; });
    DatabaseService.setAppSetting(APP_SETTING_CHAT_FAV_CALLS, list.join(','));
  }

  const addFavCallsign = (call:string) => {
    const c = call.trim().toUpperCase();
    if (c.length < MIN_CHAR_CALLSIGN || favCallsigns.includes(c)) return;
    saveFavCallsigns([...favCallsigns, c].sort((a, b) => a.localeCompare(b, undefined, { numeric: true })));
  }

  const removeFavCallsign = (call:string) => {
    saveFavCallsigns(favCallsigns.filter(c => c !== call));
  }

  return { addFavCallsign, removeFavCallsign };
}
