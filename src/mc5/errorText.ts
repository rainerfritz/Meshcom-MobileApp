// Words for everything the MeshCom 5 session refuses: Mc5Error, TransferError and TextError carry a `reason`.
const TEXTS: Record<string, string> = {
  not_connected: "There is no connection to the node. Connect it and try again.",
  not_available: "The node does not listen for MeshCom 5 at the moment.",
  feature_missing: "The node does not support this function.",
  too_big: "This is too big for the node.",
  ended: "The transfer ended before it could start. Try again.",
  busy: "Another transfer is running. Try again when it has ended.",
  bad_dest: "This callsign cannot be used as the recipient.",
  bad_name: "The name of this file cannot be used.",
  empty: "There is nothing to send.",
  storage: "The app could not store the transfer.",
  too_long: "The message is too long for the node.",
  command: "Commands that start with -- are no message.",
  queue_full: "Too many messages are waiting. Try again in a moment.",
};

/** Plain words for a refused send; never the raw error text. */
export function errorText(e: unknown): string {
  const reason = typeof e === "object" && e !== null ? (e as { reason?: unknown }).reason : undefined;
  return typeof reason === "string" && Object.prototype.hasOwnProperty.call(TEXTS, reason) ? TEXTS[reason] : "It could not be sent. Try again.";
}
