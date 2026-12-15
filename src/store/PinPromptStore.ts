import { Store } from "pullstate";

// A node dropped the link right after the hello, most likely because of the BLE PIN (see utils/PinReject).
// Connect.tsx opens the PIN dialog for it; BleDiscoAlert stays quiet meanwhile.
export interface PinPromptState {
  deviceId: string | null;   // null: no PIN prompt pending
  devName: string;
  pinStored: boolean;        // a PIN was stored for the node (and was not accepted)
}

const PinPromptStore = new Store<PinPromptState>({ deviceId: null, devName: "", pinStored: false });

export default PinPromptStore;
