// Connect tab: the node over the LAN (AppLink) instead of Bluetooth. Address and node password of the
// nodes reached over the LAN are kept in the app DB (LanNodes). The link itself lives in Connect.tsx (LanLink).

import { IonButton, IonIcon, IonInput, IonSpinner, IonToggle } from '@ionic/react';
import { createOutline, searchOutline, trashOutline, wifiOutline } from 'ionicons/icons';
import { useEffect, useRef, useState } from 'react';
import DatabaseService from '../DBservices/DataBaseService';
import { LanNode } from '../utils/AppInterfaces';
import { checkNetPassword } from '../utils/NetPassword';
import { appLinkUrl } from '../transport/applink/AppLinkProtocol';
import { LanEnd, LanNodeInfo, LanState } from '../transport/applink/LanLink';
import { lanEndText, lanStateText } from '../transport/applink/LanText';
import { overLanPlan } from '../transport/applink/AppLinkStatus';
import LanLinkStore from '../store/LanLinkStore';
import WifiSettingsStore from '../store/WifiSettings';
import { FoundLanNode, lanDiscoverySupported, savedNodeFor, startLanDiscovery } from '../transport/applink/LanDiscovery';
import LogS from '../utils/LogService';

// a network search ends by itself after this time
const SEARCH_MS = 15000;

interface Props {
  state: LanState,
  node: LanNodeInfo,
  end: LanEnd | null,
  onConnect: (host: string, pwd: string) => void,
  onDisconnect: () => void,
  autoReconnect: boolean,
  onAutoReconnect: (on: boolean) => void,
  // a node is connected over BLE (and none over LAN): offer to use it over the LAN
  bleUp: boolean,
  // turns AppLink on on the BLE node and connects over the LAN; returns an error text or null
  onSwitchToLan: (pwd: string) => Promise<string | null>,
  // same preparation, but only stores the node in the LAN list (the BLE link stays); returns an error text or null
  onAddToList: (pwd: string) => Promise<string | null>,
}

const ago = (ts: number): string => {
  if (!ts) return "not connected yet";
  const min = Math.round((Date.now() - ts) / 60000);
  if (min < 1) return "just now";
  if (min < 60) return min + " min ago";
  const h = Math.round(min / 60);
  return h < 48 ? h + " h ago" : Math.round(h / 24) + " days ago";
};

export const AppLinkCard: React.FC<Props> = ({ state, node, end, onConnect, onDisconnect, autoReconnect, onAutoReconnect,
  bleUp, onSwitchToLan, onAddToList }) => {
  const [host, setHost] = useState<string>("");
  const [pwd, setPwd] = useState<string>("");
  const [err, setErr] = useState<string>("");
  const [nodes, setNodes] = useState<LanNode[]>([]);
  const [useBusy, setUseBusy] = useState<"" | "use" | "add">("");
  const [info, setInfo] = useState<string>("");
  // the saved node being edited (its address before the edit), and the edit fields
  const [editHost, setEditHost] = useState<string | null>(null);
  const [eHost, setEHost] = useState<string>("");
  const [ePwd, setEPwd] = useState<string>("");
  const [eErr, setEErr] = useState<string>("");
  // mDNS search for nodes on the LAN
  const [searching, setSearching] = useState<boolean>(false);
  const [found, setFound] = useState<FoundLanNode[]>([]);
  const stopSearchRef = useRef<(() => Promise<void>) | null>(null);
  const searchTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const savedVersion = LanLinkStore.useState(s => s.savedVersion);
  const sw = WifiSettingsStore.useState(s => s.wifiSettings);
  const plan = overLanPlan(sw);

  // saved nodes; the last used one fills the fields
  useEffect(() => {
    (async () => {
      const list = await DatabaseService.getLanNodes();
      setNodes(list);
      if (list.length > 0) {
        setHost((h) => h === "" ? list[0].host : h);
        setPwd((p) => p === "" ? list[0].password : p);
      }
    })();
  }, [savedVersion]);

  // "use over LAN": a saved password for that address fills the field
  useEffect(() => {
    if (!bleUp || !plan.ip) return;
    const saved = nodes.find((n) => n.host === plan.ip);
    if (saved) setPwd(saved.password);
  }, [bleUp, plan.ip, nodes]);

  const connectTo = (h: string, p: string) => {
    if (appLinkUrl(h) === null) {
      setErr("Please enter the IP address or the hostname of the node.");
      return;
    }
    const check = checkNetPassword(p);
    if (!check.ok) {
      setErr(check.error);
      return;
    }
    setErr("");
    setInfo("");
    onConnect(h, check.pwd);
  };

  const pick = (n: LanNode) => {
    setHost(n.host);
    setPwd(n.password);
    connectTo(n.host, n.password);
  };

  const stopSearch = async () => {
    if (searchTimer.current) clearTimeout(searchTimer.current);
    searchTimer.current = null;
    const stop = stopSearchRef.current;
    stopSearchRef.current = null;
    setSearching(false);
    if (stop) {
      await stop();
      LogS.log(0, "[APPLINK] mDNS search stopped");
    }
  };

  const startSearch = async () => {
    await stopSearch();
    setErr("");
    setInfo("");
    setFound([]);
    setSearching(true);
    LogS.log(0, "[APPLINK] mDNS search for _meshcom._tcp");
    try {
      stopSearchRef.current = await startLanDiscovery(
        (n) => {
          LogS.log(0, "[APPLINK] mDNS found " + n.name + " " + n.host + " " + n.hw + " " + n.fw);
          setFound((list) => [...list.filter((x) => x.name !== n.name), n]);
        },
        (name) => setFound((list) => list.filter((x) => x.name !== name)),
        (msg) => LogS.log(0, "[APPLINK] " + msg),
      );
      searchTimer.current = setTimeout(() => { void stopSearch(); }, SEARCH_MS);
    } catch (e) {
      LogS.log(1, "[APPLINK] mDNS search failed: " + e);
      setSearching(false);
      setErr("The network search did not start: " + e);
    }
  };

  // the search ends with the card (tab change, LAN link up)
  useEffect(() => () => { void stopSearch(); }, []);
  useEffect(() => {
    if (state !== "idle") void stopSearch();
  }, [state]);

  // a found node: a saved one connects with its password, a new one fills the address and asks for the password
  const pickFound = (f: FoundLanNode) => {
    const saved = savedNodeFor(nodes, f);
    void stopSearch();
    if (saved) {
      pick(saved);
      return;
    }
    setHost(f.host);
    setPwd("");
    setErr("");
    setInfo("Enter the node password (--passwd) for " + (f.call || f.host) + " and tap Connect.");
  };

  const startEdit = (n: LanNode) => {
    setEditHost(n.host);
    setEHost(n.host);
    setEPwd(n.password);
    setEErr("");
  };

  const saveEdit = async () => {
    if (editHost === null) return;
    const h = eHost.trim();
    if (appLinkUrl(h) === null) {
      setEErr("Please enter the IP address or the hostname of the node.");
      return;
    }
    const check = checkNetPassword(ePwd);
    if (!check.ok) {
      setEErr(check.error);
      return;
    }
    await DatabaseService.updateLanNode(editHost, h, check.pwd);
    // the fields above show the edited node
    setHost(h);
    setPwd(check.pwd);
    setEditHost(null);
    setNodes(await DatabaseService.getLanNodes());
  };

  const remove = async (n: LanNode) => {
    await DatabaseService.deleteLanNode(n.host);
    setNodes(await DatabaseService.getLanNodes());
  };

  // "Use over LAN" or "Add to LAN list" for the BLE node
  const prepare = async (what: "use" | "add") => {
    const check = checkNetPassword(pwd);
    if (!check.ok) {
      setErr(check.error);
      return;
    }
    setErr("");
    setInfo("");
    setUseBusy(what);
    const e = await (what === "use" ? onSwitchToLan(check.pwd) : onAddToList(check.pwd));
    setUseBusy("");
    if (e) setErr(e);
    else if (what === "add") setInfo("Added to the LAN list.");
  };

  const busy = state !== "idle";
  const endText = lanEndText(end);
  const nodeText = [node.call, node.fw, node.hw].filter(Boolean).join(" / ");
  const offerUse = bleUp && !busy && plan.supported;
  // found nodes that are already saved show up in the saved list, the found list holds only new ones
  const foundFor = (n: LanNode) => found.find((f) => savedNodeFor([n], f) !== undefined);
  const newFound = found.filter((f) => savedNodeFor(nodes, f) === undefined);

  // the saved LAN nodes; a tap connects (a BLE link ends first)
  const nodeList = !busy && nodes.length > 0 ? (
    <div className="mc-rows">
      {nodes.map((n) => n.host === editHost ? (
        <div key={n.host}>
          <IonInput label={"Address of " + (n.call || n.host)} labelPlacement="stacked" value={eHost}
            inputmode="url" autocapitalize="off" onIonInput={(e) => setEHost(String(e.detail.value ?? ""))} />
          <IonInput label="Node password (--passwd)" labelPlacement="stacked" type="password" value={ePwd}
            onIonInput={(e) => setEPwd(String(e.detail.value ?? ""))} />
          {eErr && <div className="cn-hint">{eErr}</div>}
          <div className="mc-card-actions">
            <IonButton fill="outline" color="medium" onClick={() => setEditHost(null)}>Cancel</IonButton>
            <IonButton disabled={eHost.trim() === "" || ePwd === ""} onClick={() => { void saveEdit(); }}>Save</IonButton>
          </div>
        </div>
      ) : (
        <div className="mc-row" key={n.host}>
          <span className="mc-label cn-tap" role="button" tabIndex={0} onClick={() => pick(n)}
            onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") pick(n); }}
            aria-label={"Connect to " + (n.call || n.host) + " over LAN"}>
            <b>{n.call || n.host}</b>{n.call ? " " + n.host : ""}
          </span>
          <span className="mc-value">
            {(() => { const f = foundFor(n); return f ? (f.hw ? f.hw + ", " : "") + "on the network" : ago(n.lastSeen); })()}
            <IonButton fill="clear" color="medium" size="small" aria-label={"Edit " + (n.call || n.host)}
              onClick={() => startEdit(n)}>
              <IonIcon slot="icon-only" icon={createOutline} />
            </IonButton>
            <IonButton fill="clear" color="medium" size="small" aria-label={"Remove " + (n.call || n.host)}
              onClick={() => { void remove(n); }}>
              <IonIcon slot="icon-only" icon={trashOutline} />
            </IonButton>
          </span>
        </div>
      ))}
    </div>
  ) : null;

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

      {offerUse ? (
        <>
          {plan.ip ? (
            <div className="cn-hint">
              {"This node can be used over the LAN at " + plan.ip + ". "}
              {plan.setPassword ? "It has no password yet: the password you enter is set on the node. "
                : "Enter the node password (--passwd). "}
              {plan.enable ? "AppLink is turned on on the node. " : ""}
              Use over LAN ends the Bluetooth connection, Add to LAN list keeps it.
            </div>
          ) : (
            <div className="cn-hint">The node has no LAN connection. Set up its WiFi in the settings first.</div>
          )}
          {plan.ip && <>
            <IonInput label={plan.setPassword ? "New node password" : "Node password (--passwd)"} labelPlacement="stacked"
              type="password" value={pwd} disabled={useBusy !== ""}
              onIonInput={(e) => setPwd(String(e.detail.value ?? ""))} />
            {(err || info) && <div className="cn-hint">{err || info}</div>}
            <div className="mc-card-actions">
              <IonButton fill="outline" disabled={pwd === "" || useBusy !== ""} onClick={() => { void prepare("add"); }}>
                {useBusy === "add" ? "Adding..." : "Add to LAN list"}
              </IonButton>
              <IonButton disabled={pwd === "" || useBusy !== ""} onClick={() => { void prepare("use"); }}>
                {useBusy === "use" ? "Switching..." : "Use over LAN"}
              </IonButton>
            </div>
          </>}
          {nodeList}
        </>
      ) : (
        <>
          <IonInput label="Node IP address or hostname" labelPlacement="stacked" value={host} disabled={busy}
            placeholder="192.168.1.20" inputmode="url" autocapitalize="off"
            onIonInput={(e) => setHost(String(e.detail.value ?? ""))} />
          <IonInput label="Node password (--passwd)" labelPlacement="stacked" type="password" value={pwd} disabled={busy}
            onIonInput={(e) => setPwd(String(e.detail.value ?? ""))} />
          {(err || info || (!busy && endText)) && <div className="cn-hint">{err || info || endText}</div>}
          <div className="mc-card-actions">
            {!busy && lanDiscoverySupported() &&
              <IonButton fill="outline" onClick={() => { void (searching ? stopSearch() : startSearch()); }}>
                {searching ? <IonSpinner name="crescent" /> : <IonIcon slot="start" icon={searchOutline} />}
                {searching ? "Stop search" : "Search network"}
              </IonButton>}
            {busy
              ? <IonButton color="medium" onClick={onDisconnect}>Disconnect</IonButton>
              : <IonButton disabled={host.trim() === "" || pwd === ""} onClick={() => connectTo(host.trim(), pwd)}>Connect</IonButton>}
          </div>

          {!busy && (searching || newFound.length > 0) && (
            <div className="mc-rows">
              {newFound.length === 0 && <div className="cn-hint">Searching for new nodes with AppLink on...</div>}
              {newFound.map((f) => (
                <div className="mc-row" key={f.name}>
                  <span className="mc-label cn-tap" role="button" tabIndex={0} onClick={() => pickFound(f)}
                    onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") pickFound(f); }}
                    aria-label={"Use " + (f.call || f.host)}>
                    <b>{f.call || f.name}</b>{" " + f.host}
                  </span>
                  <span className="mc-value">{f.hw || "new"}</span>
                </div>
              ))}
            </div>
          )}

          {nodeList}
        </>
      )}
    </div>
  );
};
