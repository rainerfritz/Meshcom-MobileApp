// Connect tab: the node over the LAN (AppLink) instead of Bluetooth. Address and node password of the
// nodes reached over the LAN are kept in the app DB (LanNodes). The link itself lives in Connect.tsx (LanLink).
// LanNodesView is the LAN view of the Connect tab, LanOfferCard sits in the Bluetooth view under a connected node.

import { IonButton, IonIcon, IonInput, IonSpinner, IonToggle } from '@ionic/react';
import { addCircle, checkmarkCircle, chevronDown, chevronForward, closeCircle, createOutline, searchOutline, wifiOutline } from 'ionicons/icons';
import { useEffect, useRef, useState } from 'react';
import DatabaseService from '../DBservices/DataBaseService';
import { LanNode } from '../utils/AppInterfaces';
import { checkNetPassword } from '../utils/NetPassword';
import { appLinkUrl } from '../transport/applink/AppLinkProtocol';
import { LanEnd, LanNodeInfo, LanState } from '../transport/applink/LanLink';
import { alBadgeText, alHintText, lanEndText, lanStateText } from '../transport/applink/LanText';
import { overLanPlan, showOverLanOffer } from '../transport/applink/AppLinkStatus';
import NodeInfoStore from '../store/NodeInfoStore';
import LanLinkStore from '../store/LanLinkStore';
import WifiSettingsStore from '../store/WifiSettings';
import { alLoginPossible, FoundLanNode, lanDiscoverySupported, savedNodeFor, startLanDiscovery } from '../transport/applink/LanDiscovery';
import LogS from '../utils/LogService';

// a network search ends by itself after this time
const SEARCH_MS = 15000;
// shown when a search ends by itself without any node. Newer firmware (TXT "al") announces _meshcom._tcp whenever
// the node has a network; older firmware only while the AppLink listener runs (AppLink on and a node password).
// RAK4631 never announces.
export const NOTHING_FOUND_HINT = "No node found. Check that the node is in the same network as the phone. Nodes with "
  + "older firmware show up only with AppLink on (--applink on) and a node password set (--passwd). Easiest: connect "
  + "the node over Bluetooth and tap \"Use over LAN\" on the Connect page: it turns AppLink on and sets a password "
  + "if the node has none. RAK4631 nodes do not show up: add them by address.";

const ago = (ts: number): string => {
  if (!ts) return "new";
  const min = Math.round((Date.now() - ts) / 60000);
  if (min < 1) return "just now";
  if (min < 60) return min + " min ago";
  const h = Math.round(min / 60);
  return h < 48 ? h + " h ago" : Math.round(h / 24) + " days ago";
};

// short state for the bar of the node in use
const barState = (s: LanState): string => {
  switch (s) {
    case "up": return "Connected";
    case "waiting": return "Reconnecting";
    case "paused": return "Paused";
    default: return "Connecting";
  }
};

// the saved LAN nodes, reloaded after every save
const useLanNodes = (): [LanNode[], (l: LanNode[]) => void] => {
  const [nodes, setNodes] = useState<LanNode[]>([]);
  const savedVersion = LanLinkStore.useState(s => s.savedVersion);
  useEffect(() => {
    (async () => setNodes(await DatabaseService.getLanNodes()))();
  }, [savedVersion]);
  return [nodes, setNodes];
};

// ---------------------------------------------------------------------------------------------------------------

interface ViewProps {
  state: LanState,
  node: LanNodeInfo,
  // address of the node in use (while state is not idle)
  host: string,
  end: LanEnd | null,
  onConnect: (host: string, pwd: string) => void,
  onDisconnect: () => void,
  autoReconnect: boolean,
  onAutoReconnect: (on: boolean) => void,
  // a node is connected over Bluetooth: a LAN connect ends that link first
  bleUp: boolean,
}

export const LanNodesView: React.FC<ViewProps> = ({ state, node, host: lanHost, end, onConnect, onDisconnect,
  autoReconnect, onAutoReconnect, bleUp }) => {
  const [host, setHost] = useState<string>("");
  const [pwd, setPwd] = useState<string>("");
  const [err, setErr] = useState<string>("");
  const [info, setInfo] = useState<string>("");
  const [nodes] = useLanNodes();
  // the fields to connect by address are folded away
  const [manualOpen, setManualOpen] = useState<boolean>(false);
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
  // the running search found at least one node (also one that left again)
  const anyFound = useRef<boolean>(false);
  // a found node whose TXT "al" says no login: the first tap only explains, a second tap on the same node goes on
  // (its "al" may be old: iOS reads the TXT record once per search)
  const [alWarned, setAlWarned] = useState<string | null>(null);
  // the node tried anyway after that hint: if it is not reachable, the end text names the reason from the search
  const [alTried, setAlTried] = useState<{ host: string, al: string, who: string } | null>(null);
  // true: the tap was explained; false: go on. host: the address the tap connects to
  const explainAl = (key: string, host: string, f: FoundLanNode | undefined): boolean => {
    if (!f || alLoginPossible(f.al)) {
      setAlTried(null);
      return false;
    }
    if (alWarned === key) {
      setAlTried({ host, al: f.al, who: f.call || f.host });
      return false;
    }
    setAlWarned(key);
    setErr("");
    setInfo(alHintText(f.al, f.call || f.host) + " Tap again to try anyway.");
    return true;
  };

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
    setAlWarned(null);
    setAlTried(null);
    anyFound.current = false;
    setSearching(true);
    LogS.log(0, "[APPLINK] mDNS search for _meshcom._tcp");
    // an error can come before startLanDiscovery returns: then the search ends right after it
    let failed = false;
    try {
      const stop = await startLanDiscovery(
        (n) => {
          LogS.log(0, "[APPLINK] mDNS found " + n.name + " " + n.host + " " + n.hw + " " + n.fw);
          anyFound.current = true;
          setFound((list) => [...list.filter((x) => x.name !== n.name), n]);
        },
        (name) => setFound((list) => list.filter((x) => x.name !== name)),
        (msg) => LogS.log(0, "[APPLINK] " + msg),
        (msg) => {
          LogS.log(1, "[APPLINK] mDNS search failed: " + msg);
          setErr("The network search failed: " + msg);
          failed = true;
          void stopSearch();
        },
      );
      stopSearchRef.current = stop;
      if (failed) {
        void stopSearch();
        return;
      }
      searchTimer.current = setTimeout(() => {
        if (!anyFound.current) setInfo(NOTHING_FOUND_HINT);
        void stopSearch();
      }, SEARCH_MS);
    } catch (e) {
      LogS.log(1, "[APPLINK] mDNS search failed: " + e);
      setSearching(false);
      setErr("The network search did not start: " + e);
    }
  };

  // the search ends with the view (Bluetooth view, tab change) and when a LAN link starts
  useEffect(() => () => { void stopSearch(); }, []);
  useEffect(() => {
    if (state !== "idle") void stopSearch();
  }, [state]);

  // a new found node: its address goes into the fields, the password is asked for
  const pickFound = (f: FoundLanNode) => {
    if (explainAl("found-" + f.name, f.host, f)) return;
    void stopSearch();
    setHost(f.host);
    setPwd("");
    setErr("");
    setManualOpen(true);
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
    setEditHost(null);
    LanLinkStore.update(s => { s.savedVersion++; });
  };

  const remove = async (n: LanNode) => {
    await DatabaseService.deleteLanNode(n.host);
    setEditHost(null);
    // all lists reload (the "Use over LAN" card comes back for a deleted node)
    LanLinkStore.update(s => { s.savedVersion++; });
  };

  const busy = state !== "idle";
  const up = state === "up";
  // not reachable after a tap despite the hint: the search said why
  const endText = end?.action === "unreachable" && alTried && alTried.host === lanHost
    ? "Node not reachable. " + alHintText(alTried.al, alTried.who) : lanEndText(end);
  const nodeText = [node.fw, node.hw].filter(Boolean).join(" / ");
  // found nodes that are already saved are marked in the saved list, the new ones get their own bars
  const foundFor = (n: LanNode) => found.find((f) => savedNodeFor([n], f) !== undefined);
  const newFound = found.filter((f) => savedNodeFor(nodes, f) === undefined);
  const hint = err || info || (!busy ? endText : null);

  const headState = busy ? lanStateText(state) + (nodeText ? " - " + nodeText : "")
    : searching ? <><span className="cn-pulse"></span>Searching the network...</>
    : bleUp ? "Bluetooth is connected, a LAN connect ends it"
    : nodes.length > 0 ? "Tap a node to connect" : "Not connected";

  const tapProps = (label: string, action: () => void) => ({
    role: "button", tabIndex: 0, "aria-label": label,
    onClick: action,
    onKeyDown: (e: React.KeyboardEvent) => { if (e.key === "Enter" || e.key === " ") action(); },
  });

  return (
    <>
      <div className="mc-card cn-form">
        <div className="mc-card-head mc-split cn-status">
          <div className="mc-title">
            <span className="mc-icon"><IonIcon icon={wifiOutline} /></span>
            <div>
              <div className="mc-card-title">Nodes over LAN</div>
              <div className="cn-state">{headState}</div>
            </div>
          </div>
          <div className="cn-toggles">
            <IonToggle className="cn-toggle-stacked" labelPlacement="stacked" onIonChange={(e) => onAutoReconnect(e.detail.checked)}
              checked={autoReconnect} color="primary" aria-label="Auto reconnect over LAN">Auto reconnect</IonToggle>
          </div>
        </div>

        {/* connect by address: folded away, the network search stays visible */}
        {!busy && <>
          <div className="cn-manual-head" role="button" tabIndex={0} aria-expanded={manualOpen}
            onClick={() => setManualOpen(!manualOpen)}
            onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") setManualOpen(!manualOpen); }}>
            <span>Add / connect manually</span>
            <IonIcon icon={manualOpen ? chevronDown : chevronForward} />
          </div>
          {manualOpen && <>
            <IonInput fill="outline" className="cn-input" label="Node IP address or hostname" labelPlacement="stacked" value={host}
              placeholder="192.168.1.20" inputmode="url" autocapitalize="off"
              onIonInput={(e) => setHost(String(e.detail.value ?? ""))} />
            <IonInput fill="outline" className="cn-input" label="Node password (--passwd)" labelPlacement="stacked" type="password" value={pwd}
              onIonInput={(e) => setPwd(String(e.detail.value ?? ""))} />
            <div className="mc-card-actions">
              <IonButton size="small" disabled={host.trim() === "" || pwd === ""} onClick={() => connectTo(host.trim(), pwd)}>Connect</IonButton>
            </div>
          </>}
          {hint && <div className="cn-hint">{hint}</div>}
          {lanDiscoverySupported() &&
            <div className="mc-card-actions">
              <IonButton size="small" fill="outline" onClick={() => { void (searching ? stopSearch() : startSearch()); }}>
                {searching ? <IonSpinner name="crescent" /> : <IonIcon slot="start" icon={searchOutline} />}
                {searching ? "Stop search" : "Search network"}
              </IonButton>
            </div>}
        </>}
      </div>

      {/* while a LAN link exists only its node is shown, a tap ends the link */}
      {busy && (
        <div className={"mc-card cn-card cn-tap " + (up ? "is-connected" : "")}
          {...tapProps((up ? "Connected, tap to disconnect " : "Tap to stop ") + (node.call || lanHost), onDisconnect)}>
          <div className="cn-row">
            <span className={"cn-state-icon " + (up ? "is-on" : "is-busy")}>
              {up ? <IonIcon icon={checkmarkCircle} /> : <IonSpinner name="crescent" />}
            </span>
            <div className="cn-namebox">
              <div className="cn-line1">
                <span className="mc-card-title cn-name">{node.call || lanHost}</span>
                {node.call && <span className="cn-nodeid">{lanHost}</span>}
              </div>
            </div>
            <div className={"cn-statetext " + (up ? "is-on" : "is-busy")}>{barState(state)}</div>
          </div>
        </div>
      )}

      {/* new nodes from the network search: a tap opens the fields above with its address */}
      {!busy && newFound.map((f) => (
        <div className="mc-card cn-card cn-tap" key={"found-" + f.name} {...tapProps("Use " + (f.call || f.host)
          + (alLoginPossible(f.al) ? "" : ", " + alBadgeText(f.al)), () => pickFound(f))}>
          <div className="cn-row">
            <span className={"cn-state-icon " + (alLoginPossible(f.al) ? "is-new" : "is-off")}><IonIcon icon={addCircle} /></span>
            <div className="cn-namebox">
              <div className="cn-line1">
                <span className="mc-card-title cn-name">{f.call || f.name}</span>
                <span className="cn-nodeid">{f.host}</span>
              </div>
            </div>
            <div className="cn-signal">
              {alLoginPossible(f.al)
                ? <span className="cn-rssi">{f.hw || "new"}</span>
                : <span className="cn-rssi cn-al-off">{alBadgeText(f.al)}</span>}
            </div>
          </div>
        </div>
      ))}

      {/* the saved nodes; a tap connects (a Bluetooth link ends first) */}
      {!busy && nodes.map((n) => n.host === editHost ? (
        <div className="mc-card cn-form" key={n.host}>
          <IonInput fill="outline" className="cn-input" label={"Address of " + (n.call || n.host)} labelPlacement="stacked" value={eHost}
            inputmode="url" autocapitalize="off" onIonInput={(e) => setEHost(String(e.detail.value ?? ""))} />
          <IonInput fill="outline" className="cn-input" label="Node password (--passwd)" labelPlacement="stacked" type="password" value={ePwd}
            onIonInput={(e) => setEPwd(String(e.detail.value ?? ""))} />
          {eErr && <div className="cn-hint">{eErr}</div>}
          <div className="mc-card-actions">
            <IonButton size="small" fill="outline" color="danger" onClick={() => { void remove(n); }}>Delete</IonButton>
            <IonButton size="small" fill="outline" color="medium" onClick={() => setEditHost(null)}>Cancel</IonButton>
            <IonButton size="small" disabled={eHost.trim() === "" || ePwd === ""} onClick={() => { void saveEdit(); }}>Save</IonButton>
          </div>
        </div>
      ) : (
        <div className="mc-card cn-card cn-tap" key={n.host}
          {...tapProps("Disconnected, tap to connect " + (n.call || n.host) + " over LAN",
            () => { if (!explainAl(n.host, n.host, foundFor(n))) connectTo(n.host, n.password); })}>
          <div className="cn-row">
            <span className="cn-state-icon is-off"><IonIcon icon={closeCircle} /></span>
            <div className="cn-namebox">
              <div className="cn-line1">
                <span className="mc-card-title cn-name">{n.call || n.host}</span>
                {n.call && <span className="cn-nodeid">{n.host}</span>}
              </div>
            </div>
            <div className="cn-signal">
              {(() => {
                const f = foundFor(n);
                if (f && !alLoginPossible(f.al)) return <span className="cn-rssi cn-al-off"><IonIcon icon={wifiOutline} />{alBadgeText(f.al)}</span>;
                return f
                  ? <span className="cn-rssi cn-found"><IonIcon icon={wifiOutline} />{f.hw}</span>
                  : <span className="cn-rssi">{ago(n.lastSeen)}</span>;
              })()}
            </div>
            <IonButton className="cn-key" fill="outline" color="medium" aria-label={"Edit " + (n.call || n.host)}
              onClick={(e) => { e.stopPropagation(); startEdit(n); }}>
              <IonIcon slot="icon-only" icon={createOutline} />
            </IonButton>
          </div>
        </div>
      ))}

      {!busy && nodes.length === 0 && newFound.length === 0 && !searching &&
        <div className="mc-empty">
          <IonIcon icon={wifiOutline} />
          <div>No nodes over LAN yet</div>
          <div className="cn-hint">Search the network, or enter the address of a node with AppLink on.</div>
        </div>
      }
    </>
  );
};

// ---------------------------------------------------------------------------------------------------------------

interface OfferProps {
  // turns AppLink on on the Bluetooth node and connects over the LAN; returns an error text or null
  onSwitchToLan: (pwd: string) => Promise<string | null>,
  // same preparation, but only stores the node in the LAN list (the Bluetooth link stays); returns an error text or null
  onAddToList: (pwd: string) => Promise<string | null>,
}

// Bluetooth view, under the connected node: use it over the LAN, or only add it to the LAN list
export const LanOfferCard: React.FC<OfferProps> = ({ onSwitchToLan, onAddToList }) => {
  const [pwd, setPwd] = useState<string>("");
  const [err, setErr] = useState<string>("");
  const [info, setInfo] = useState<string>("");
  const [useBusy, setUseBusy] = useState<"" | "use" | "add">("");
  const [nodes] = useLanNodes();
  const sw = WifiSettingsStore.useState(s => s.wifiSettings);
  const plan = overLanPlan(sw);
  const call = NodeInfoStore.useState(s => s.infoData.CALL) ?? "";

  // a saved password for that address fills the field
  useEffect(() => {
    if (!plan.ip) return;
    const saved = nodes.find((n) => n.host === plan.ip);
    if (saved) setPwd(saved.password);
  }, [plan.ip, nodes]);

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

  // a node already used over the LAN is in the LAN view; deleting it there brings this card back. It also comes
  // back while that node has AppLink off or no password: then one tap here makes it ready again
  if (!showOverLanOffer(plan, nodes, String(call))) return null;

  return (
    <div className="mc-card cn-form">
      <div className="mc-title">
        <span className="mc-icon"><IonIcon icon={wifiOutline} /></span>
        <div className="mc-card-title">Use over LAN</div>
      </div>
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
        <IonInput fill="outline" className="cn-input" label={plan.setPassword ? "New node password" : "Node password (--passwd)"} labelPlacement="stacked"
          type="password" value={pwd} disabled={useBusy !== ""}
          onIonInput={(e) => setPwd(String(e.detail.value ?? ""))} />
        {(err || info) && <div className="cn-hint">{err || info}</div>}
        <div className="mc-card-actions">
          <IonButton size="small" fill="outline" disabled={pwd === "" || useBusy !== ""} onClick={() => { void prepare("add"); }}>
            {useBusy === "add" ? "Adding..." : "Add to LAN list"}
          </IonButton>
          <IonButton size="small" disabled={pwd === "" || useBusy !== ""} onClick={() => { void prepare("use"); }}>
            {useBusy === "use" ? "Switching..." : "Use over LAN"}
          </IonButton>
        </div>
      </>}
    </div>
  );
};
