// The link between the app and the node. Today only BLE; AppLink (LAN, WebSocket) comes as a second
// kind. Both carry the same phone frames (firmware 11-wire-format.md section 4), so everything above
// the transport (frame builders, parser, stores) stays the same.

export type TransportKind = "ble" | "lan";

export interface NodeTransport {
  readonly kind: TransportKind;
  // BLE device id, or the host of a LAN node
  readonly id: string;
  // one phone frame app -> node; rejects if the frame could not be handed to the link
  send(frame: DataView): Promise<void>;
}
