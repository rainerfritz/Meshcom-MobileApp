// Text frame from the app to the node: [len][0xA0][UTF-8 text], len = whole frame incl. the len byte.
// All limits count UTF-8 bytes, not characters (umlauts and emojis need 2 to 4 bytes).

// Longest frame the app sends. The len byte allows 255 and the ESP32 firmware takes that, but the RX
// characteristic of the nRF52 firmware only holds 250 bytes (configPrphConn(250, ...)). The MTU is not
// the limit: BleClient.write() writes with response, longer values go as a BLE long write.
export const BLE_FRAME_MAX = 250;

// text bytes which fit into one frame (2 header bytes)
export const BLE_TXT_MAX_BYTES = BLE_FRAME_MAX - 2;

// longest text message the firmware puts on the mesh, including the "{CALL}" destination prefix
export const MESH_TXT_MAX_BYTES = 160;

const TXT_MSG_TYPE = 0xA0;

// builds the frame for a message or command. null if it does not fit: never send a wrapped len byte
export const buildTxtFrame = (text: string): DataView | null => {
  const enc = new TextEncoder().encode(text); // always utf-8

  if (enc.length > BLE_TXT_MAX_BYTES) return null;

  const frame = new Uint8Array(enc.length + 2);
  frame[0] = frame.length;
  frame[1] = TXT_MSG_TYPE;
  frame.set(enc, 2);

  return new DataView(frame.buffer);
};

// destination of a chat message, "" for a message to all. In a group channel the group wins,
// otherwise the content of the To Callsign field (null if the field is not shown).
export const chatDestination = (dm_input: string | number | null | undefined, group: string | null): string =>
  group ?? (dm_input ?? "").toString().trim().toUpperCase();

// the text as it is sent to the node
export const buildChatText = (text: string, dest: string): string => dest ? "{" + dest + "}" + text : text;

// UTF-8 bytes of the text and the limit for it, final_msg includes the destination prefix.
// A text starting with "--" is a node command and only limited by the frame.
export const chatTextLength = (final_msg: string): { len: number, max: number } => ({
  len: new TextEncoder().encode(final_msg).length,
  max: final_msg.startsWith("--") ? BLE_TXT_MAX_BYTES : MESH_TXT_MAX_BYTES
});

// Check of a chat input before it is sent. Returns the text for the user, "" if ok.
export const checkChatText = (final_msg: string): string => {
  const { len, max } = chatTextLength(final_msg);

  if (len <= max) return "";

  const dest = final_msg.startsWith("{") ? " The destination counts too." : "";

  return `The message is too long: ${len} of max. ${max} bytes.${dest} ` +
    `Umlauts and emojis need more than one byte. Please shorten it.`;
};
