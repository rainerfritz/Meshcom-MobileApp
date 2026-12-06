import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { IonButton, IonProgressBar } from '@ionic/react';
import ReconnectStore from '../store/ReconnectStore';
import AutoReconnectManager from '../utils/AutoReconnectManager';
import { reconnectStatusText } from '../utils/ReconnectText';
import LanLinkStore, { lanLinkControl } from '../store/LanLinkStore';
import { lanRetryText } from '../transport/applink/LanText';
import './ReconnectBanner.css';

// Mounted once at the app root (App.tsx). Shows the state of the auto reconnect cycle on every tab,
// with a button to cancel it. It does not block the page.
const ReconnectBanner: React.FC = () => {
  const st = ReconnectStore.useState(s => s);
  const lan = LanLinkStore.useState(s => s);

  // the LAN banner counts down to the next try: re-render every second while it shows
  const [now, setNow] = useState<number>(Date.now());
  useEffect(() => {
    if (!lan.reconnecting) return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [lan.reconnecting]);
  const navigate = useNavigate();

  // Cold start with a connection that was up: the reconnect cycle lives on the Connect tab (scan and connect), whatever page
  // the webview was reloaded on. Going there is a no-op if the Connect tab is open already.
  useEffect(() => {
    if (st.coldStartPending) navigate("/connect");
  }, [st.coldStartPending]);

  // AppLink (LAN): the link was lost, the app connects again by itself
  if (lan.reconnecting && st.state === 'idle') {
    return (
      <div className="rec-banner" role="status" aria-live="polite">
        <div className="rec-card">
          <div className="rec-title">Reconnecting over LAN</div>
          <div className="rec-text">{lanRetryText(lan.label, lan.nextTryAt, lan.attempt, now)}</div>
          <IonProgressBar type="indeterminate"></IonProgressBar>
          <IonButton className="rec-cancel" size="small" fill="outline" color="danger"
            onClick={() => lanLinkControl.cancel?.()}>
            Cancel
          </IonButton>
        </div>
      </div>
    );
  }

  if (st.state === 'idle') return null;

  return (
    <div className="rec-banner" role="status" aria-live="polite">
      <div className="rec-card">
        <div className="rec-title">Auto reconnect</div>
        <div className="rec-text">{reconnectStatusText(st)}</div>
        <IonProgressBar type="indeterminate" className={st.state === 'weak' ? 'rec-weak' : ''}></IonProgressBar>
        <IonButton className="rec-cancel" size="small" fill="outline" color="danger"
          onClick={() => AutoReconnectManager.getInstance().cancel()}>
          Cancel
        </IonButton>
      </div>
    </div>
  );
};

export default ReconnectBanner;
