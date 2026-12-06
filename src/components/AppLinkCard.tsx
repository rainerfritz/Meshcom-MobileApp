// Connect tab: the node over the LAN (AppLink) instead of Bluetooth. Address and node password of the
// last LAN node are kept in the app DB. The link itself lives in Connect.tsx (LanLink).

import { IonButton, IonIcon, IonInput, IonToggle } from '@ionic/react';
import { wifiOutline } from 'ionicons/icons';
import { useEffect, useState } from 'react';
import DatabaseService from '../DBservices/DataBaseService';
import { APP_SETTING_APPLINK_HOST, APP_SETTING_APPLINK_PWD } from '../utils/AppSettingKeys';
import { checkNetPassword } from '../utils/NetPassword';
import { appLinkUrl } from '../transport/applink/AppLinkProtocol';
import { LanEnd, LanNodeInfo, LanState } from '../transport/applink/LanLink';
import { lanEndText, lanStateText } from '../transport/applink/LanText';

interface Props {
  state: LanState,
  node: LanNodeInfo,
  end: LanEnd | null,
  onConnect: (host: string, pwd: string) => void,
  onDisconnect: () => void,
  autoReconnect: boolean,
  onAutoReconnect: (on: boolean) => void,
}

export const AppLinkCard: React.FC<Props> = ({ state, node, end, onConnect, onDisconnect, autoReconnect, onAutoReconnect }) => {
  const [host, setHost] = useState<string>("");
  const [pwd, setPwd] = useState<string>("");
  const [err, setErr] = useState<string>("");

  useEffect(() => {
    (async () => {
      setHost((await DatabaseService.getAppSetting(APP_SETTING_APPLINK_HOST)) ?? "");
      setPwd((await DatabaseService.getAppSetting(APP_SETTING_APPLINK_PWD)) ?? "");
    })();
  }, []);

  const connect = async () => {
    const h = host.trim();
    if (appLinkUrl(h) === null) {
      setErr("Please enter the IP address of the node.");
      return;
    }
    const check = checkNetPassword(pwd);
    if (!check.ok) {
      setErr(check.error);
      return;
    }
    setErr("");
    await DatabaseService.setAppSetting(APP_SETTING_APPLINK_HOST, h);
    await DatabaseService.setAppSetting(APP_SETTING_APPLINK_PWD, check.pwd);
    onConnect(h, check.pwd);
  };

  const busy = state !== "idle";
  const endText = lanEndText(end);
  const nodeText = [node.call, node.fw, node.hw].filter(Boolean).join(" / ");

  return (
    <div className="mc-card">
      <div className="mc-card-head mc-split cn-status">
        <div className="mc-title">
          <span className="mc-icon"><IonIcon icon={wifiOutline} /></span>
          <div>
            <div className="mc-card-title">Node over LAN</div>
            <div className="cn-state">{lanStateText(state)}{busy && nodeText ? " - " + nodeText : ""}</div>
          </div>
        </div>
        <div className="cn-toggles">
          <IonToggle onIonChange={(e) => onAutoReconnect(e.detail.checked)} checked={autoReconnect} color="primary"
            aria-label="Auto reconnect over LAN">Auto reconnect</IonToggle>
        </div>
      </div>
      <IonInput label="Node IP address" labelPlacement="stacked" value={host} disabled={busy}
        placeholder="192.168.1.20" inputmode="url" autocapitalize="off"
        onIonInput={(e) => setHost(String(e.detail.value ?? ""))} />
      <IonInput label="Node password (--passwd)" labelPlacement="stacked" type="password" value={pwd} disabled={busy}
        onIonInput={(e) => setPwd(String(e.detail.value ?? ""))} />
      {(err || (!busy && endText)) && <div className="cn-hint">{err || endText}</div>}
      <div className="mc-card-actions">
        {busy
          ? <IonButton color="medium" onClick={onDisconnect}>Disconnect</IonButton>
          : <IonButton disabled={host.trim() === "" || pwd === ""} onClick={connect}>Connect</IonButton>}
      </div>
    </div>
  );
};
