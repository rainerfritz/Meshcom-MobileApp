// Base64 for blocks and objects. Written out by hand: no btoa on a binary string (slow, and the String.fromCharCode
// trick spreads big arrays as arguments), the same bytes on every web view. Strict: decoding refuses anything that is
// not canonical base64 with padding, so a damaged row is found instead of read as other data.

const ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
const DECODE = new Int8Array(128).fill(-1);
for (let i = 0; i < ALPHABET.length; i += 1) DECODE[ALPHABET.charCodeAt(i)] = i;

export function bytesToB64(bytes: Uint8Array): string {
  const parts: string[] = [];
  const n = bytes.length;
  let chunk = "";
  for (let i = 0; i < n; i += 3) {
    const b0 = bytes[i];
    const b1 = i + 1 < n ? bytes[i + 1] : 0;
    const b2 = i + 2 < n ? bytes[i + 2] : 0;
    chunk += ALPHABET[b0 >> 2] + ALPHABET[((b0 & 3) << 4) | (b1 >> 4)]
      + (i + 1 < n ? ALPHABET[((b1 & 15) << 2) | (b2 >> 6)] : "=")
      + (i + 2 < n ? ALPHABET[b2 & 63] : "=");
    if (chunk.length >= 8192) {
      parts.push(chunk);
      chunk = "";
    }
  }
  parts.push(chunk);
  return parts.join("");
}

/** null when the text is not canonical base64. */
export function b64ToBytes(text: string): Uint8Array | null {
  const n = text.length;
  if (n % 4 !== 0) return null;
  let pad = 0;
  if (n > 0 && text[n - 1] === "=") pad = text[n - 2] === "=" ? 2 : 1;
  const out = new Uint8Array((n / 4) * 3 - pad);
  let o = 0;
  for (let i = 0; i < n; i += 4) {
    const last = i + 4 === n;
    const c: number[] = [];
    for (let k = 0; k < 4; k += 1) {
      const code = text.charCodeAt(i + k);
      if (last && code === 61 && k >= 4 - pad) {
        c.push(0);
        continue;
      }
      const v = code < 128 ? DECODE[code] : -1;
      if (v < 0) return null;
      c.push(v);
    }
    const w = (c[0] << 18) | (c[1] << 12) | (c[2] << 6) | c[3];
    if (o < out.length) out[o++] = (w >> 16) & 255;
    if (o < out.length) out[o++] = (w >> 8) & 255;
    if (o < out.length) out[o++] = w & 255;
    if (last && pad > 0 && (pad === 2 ? (c[1] & 15) !== 0 : (c[2] & 3) !== 0)) return null; // non-canonical tail
  }
  return out;
}
