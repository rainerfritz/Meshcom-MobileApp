import { NodeTransport } from "./NodeTransport";
import { BleTransport } from "./BleTransport";

export type FrameSink = (frame: DataView) => void;

// The node link in use and the receiver of its frames. Set when a link is up, cleared when it is down.
// Not a pullstate store: nothing renders from it (the UI keeps using BLEconnStore).
class TransportStoreImpl {
  private active: NodeTransport | null = null;
  private sink: FrameSink | null = null;

  setActive(t: NodeTransport | null): void {
    this.active = t;
  }

  getActive(): NodeTransport | null {
    return this.active;
  }

  // Clear only if that link is still the active one (a late disconnect of an old link must not clear a new one)
  clearIf(kind: NodeTransport["kind"], id: string): void {
    if (this.active && this.active.kind === kind && this.active.id === id) this.active = null;
  }

  // The transport a frame for `bleDevId` goes to. A LAN link wins; otherwise BLE to the given device,
  // exactly as before the transport seam (callers pass the BLE device id they hold).
  route(bleDevId: string): NodeTransport {
    const a = this.active;
    if (a && (a.kind !== "ble" || a.id === bleDevId)) return a;
    return new BleTransport(bleDevId);
  }

  send(frame: DataView, bleDevId: string): Promise<void> {
    return this.route(bleDevId).send(frame);
  }

  // The parser entry for node frames (registered by the Connect page)
  setFrameSink(sink: FrameSink | null): void {
    this.sink = sink;
  }

  // A transport delivers one node frame. Returns false if nobody is listening.
  deliver(frame: DataView): boolean {
    if (!this.sink) return false;
    this.sink(frame);
    return true;
  }
}

const TransportStore = new TransportStoreImpl();
export default TransportStore;
export { TransportStoreImpl };
