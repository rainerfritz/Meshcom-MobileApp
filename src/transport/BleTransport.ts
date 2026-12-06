import { BleClient } from "@capacitor-community/bluetooth-le";
import { NodeTransport } from "./NodeTransport";

// Nordic UART service of the node: the app writes to TX, the node notifies on RX
export const RAK_BLE_UART_SERVICE = '6e400001-b5a3-f393-e0a9-e50e24dcca9e';
export const RAK_BLE_UART_TXCHAR = '6e400002-b5a3-f393-e0a9-e50e24dcca9e';

// Sending over BLE. Connect, notifications, bonding and reconnect stay in Connect.tsx.
export class BleTransport implements NodeTransport {
  readonly kind = "ble" as const;

  constructor(readonly id: string) {}

  send(frame: DataView): Promise<void> {
    return BleClient.write(this.id, RAK_BLE_UART_SERVICE, RAK_BLE_UART_TXCHAR, frame);
  }
}
