// Detects a BLE PIN the node did not accept.
// A node with a BLE PIN (bt_code) drops a central whose hello carries no PIN hash or a wrong one, without telling why
// (firmware phone_commands.cpp, PFC_HELLO). Seen from the app: the hello is sent, not a single frame comes back and the
// link drops a moment later (about 0.4 s in the logs; a normal connect gets the NodeInfo after about 3 s).
// A radio drop in that short window looks the same, so this is a guess: the app asks for the PIN instead of
// reconnecting, because a reconnect cannot fix a PIN.
// TODO when the firmware sends an auth reject message before the drop: use it as the sure signal, keep this as the
// fallback for older firmware.

export const PIN_REJECT_WINDOW_MS = 3000;

// helloAt: when the hello was sent on this link (null: no hello yet), rxSinceHello: a frame came from the node since
export function isPinRejectDrop(helloAt: number | null, rxSinceHello: boolean, now: number): boolean {
  if (helloAt === null || rxSinceHello) return false;
  const dt = now - helloAt;
  return dt >= 0 && dt <= PIN_REJECT_WINDOW_MS;
}

// text of the PIN dialog after a rejected hello
export function pinRejectText(pinStored: boolean): string {
  return pinStored
    ? "The node ended the connection right after the login. It probably did not accept the stored PIN. Please check the PIN."
    : "The node ended the connection right after the login. It probably requires a BLE PIN. Please enter the PIN of the node.";
}
