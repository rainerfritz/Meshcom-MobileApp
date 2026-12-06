import { Store } from "pullstate";
import { LanEnd } from "../transport/applink/LanLink";

// App-wide state of the AppLink (LAN) link, for the banner and the disconnect alert on every tab.
// The link itself lives in Connect.tsx.
export interface LanLinkState {
  // the link was up and is lost for now: the LanLink connects again (BLEconnStore.ble_connected is false meanwhile)
  reconnecting: boolean;
  // callsign of the node, or its address
  label: string;
  // a reconnect is scheduled: time of the next try (ms epoch) and its number; null while a try runs or none is pending
  nextTryAt: number | null;
  attempt: number;
  // the app is in the background and closed the LAN link on purpose: it connects again when the app is opened
  paused: boolean;
  // counts saves to the LanNodes table, so the LAN card reloads its list
  savedVersion: number;
  // why the last LAN link ended for good, null after a user disconnect or once a node is connected again
  end: LanEnd | null;
}

const LanLinkStore = new Store<LanLinkState>({ reconnecting: false, label: "", nextTryAt: null, attempt: 0, paused: false, savedVersion: 0, end: null });

// ends the LAN link from outside the Connect page (banner Cancel button); set by Connect while a link exists
export const lanLinkControl: { cancel: (() => void) | null } = { cancel: null };

export default LanLinkStore;
