// The switch "sign messages", kept over an app restart.
import DatabaseService from "../DBservices/DataBaseService";
import Mc5Store, { updateMc5 } from "../store/Mc5Store";
import { APP_SETTING_MC5_SIGN } from "../utils/AppSettingKeys";

const show = (on: boolean): void => updateMc5((s) => (s.sign === on ? s : { ...s, sign: on }));

export function setSignSwitch(on: boolean): void {
  show(on);
  void DatabaseService.setAppSetting(APP_SETTING_MC5_SIGN, on ? "1" : "0");
}

/** Once the main database is open. */
export async function loadSignSwitch(): Promise<void> {
  if (Mc5Store.getRawState().sign) return; // the user was faster
  show((await DatabaseService.getAppSetting(APP_SETTING_MC5_SIGN)) === "1");
}
