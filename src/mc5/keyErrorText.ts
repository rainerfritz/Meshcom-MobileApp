// Words for everything the key functions refuse. Never the raw error text: it could hold radio data.
const KEY: Record<string, string> = {
  not_ready: "The keys are still loading. Try again in a moment.",
  no_store: "The safe place for the private key cannot be used at the moment.",
  no_key: "There is no key on this phone yet.",
  not_connected: "The node is not connected.",
  not_available: "The node is not connected or does not listen for MeshCom 5 at the moment.",
  too_often: "The key was sent too recently. Try again later.",
  refused: "The node did not accept the key. Try again later.",
  exists: "There is already a key on this phone.",
  unknown_key: "This key is not known any more.",
  revoked: "This key was declared invalid by radio. It cannot be used any more.",
  link: "The node could not be reached. Check the connection and try again.",
};

const FILE: Record<string, string> = {
  not_a_key_file: "This is not a MeshCom key file.",
  newer: "This key file was made by a newer version of the app. Update the app.",
  damaged: "This key file is damaged.",
  wrong_password: "The password is wrong, or the file was changed.",
  password_short: "The password needs at least 12 characters.",
};

const has = (t: Record<string, string>, k: unknown): k is string => typeof k === "string" && Object.prototype.hasOwnProperty.call(t, k);

/** Plain words for a refused key function, KeyError and KeyFileError included. */
export function keyErrorText(e: unknown): string {
  const o = typeof e === "object" && e !== null ? (e as { reason?: unknown; name?: unknown }) : {};
  if (o.name === "KeyFileError" && has(FILE, o.reason)) return FILE[o.reason];
  if (has(KEY, o.reason)) return KEY[o.reason];
  if (has(FILE, o.reason)) return FILE[o.reason];
  return "This did not work. Try again.";
}

const sentence = (count: number): string => `${count === 1 ? "1 message went" : `${count} messages went`} out without a signature`;

/** The node refused a proof (reason as in the ERROR frame). */
export function signNoticeText(reason: number, count: number): string {
  const head = sentence(count);
  if (reason === 6) return `${head}: the node did not confirm it or the channel was busy for minutes.`;
  if (reason === 9) return `${head}: the node went back to MeshCom 4 before the signature left.`;
  if (reason === 12) return `${head}: the node takes no more signatures at the moment. Try again in some minutes.`;
  if (reason === 100) return `${head}: the app is connected to another node now.`;
  return `${head}: the node refused it.`;
}

/** The revocation of a replaced key did not go out. */
export const revocationNoticeText = (): string => "Your old key is not declared invalid yet: the node did not send it. Open the keys page and send by radio once more.";

/** The node refused to send the own key. */
export function keyNoticeText(reason: number): string {
  if (reason === 12) return "The node did not send your key: it sends only 3 keys per hour. Try again later.";
  if (reason === 6) return "The node did not send your key: the channel was busy for 5 minutes. Try again.";
  if (reason === 9) return "The node did not send your key: it went back to MeshCom 4 before the key left.";
  return "The node did not send your key.";
}
