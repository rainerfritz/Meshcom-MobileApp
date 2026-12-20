// Hands a stored object to the system: share sheet on the phone, download in the browser.
// The data is untrusted radio data: the file name is cleaned, only a checked image gets an image type.
import { Capacitor } from "@capacitor/core";
import { Directory, Filesystem } from "@capacitor/filesystem";
import { Share } from "@capacitor/share";
import { sniffImage } from "./image";
import { Format, Kind } from "./types";
import type { StoredObject } from "./types";
import { mimeOf } from "./uiRules";

export const SHARE_DIR = "mc5share";
const NAME_MAX = 60;
const EXT_MAX = 10;

/** Magic c0 de c2, version 1.0, mode byte 5 = CODEC2_MODE_1200 (codec2.h of the vendored codec2 1.3.0), flags 0. */
export const C2_HEADER = new Uint8Array([0xc0, 0xde, 0xc2, 0x01, 0x00, 0x05, 0x00]);

const IMAGE_EXT: Record<number, string> = {
  [Format.jpeg]: "jpg", [Format.webp]: "webp", [Format.avif]: "avif", [Format.png]: "png",
};

// bidi controls (U+202A-202E, U+2066-2069, U+200E, U+200F) and control characters
// eslint-disable-next-line no-control-regex
const HIDDEN = /[\u0000-\u001f\u007f-\u009f\u200e\u200f\u202a-\u202e\u2066-\u2069]/g;

/** A name of radio data for display as plain text: control and direction characters removed. */
export function shownName(name: string): string {
  return name.replace(HIDDEN, "");
}

const clean = (s: string): string => s.normalize("NFC").replace(/[^\p{L}\p{N} ._-]/gu, "_");

/**
 * A name that is safe to write: no path parts, no leading dot, not empty, at most 60 characters, extension kept.
 * `format` is the sniffed format of an image; without it the stored one is used.
 */
export function safeFileName(o: Pick<StoredObject, "kind" | "format" | "name">, format: number = o.format): string {
  const last = o.name.split(/[/\\]/).pop() ?? "";
  const full = clean(last).replace(/^[.\s]+/, "").replace(/[.\s]+$/, "");
  const dot = full.lastIndexOf(".");
  let base = dot > 0 ? full.slice(0, dot) : full;
  let ext = dot > 0 ? full.slice(dot + 1).slice(0, EXT_MAX) : "";
  if (o.kind === Kind.voice) ext = "c2";
  else if (o.kind === Kind.image) ext = IMAGE_EXT[format] ?? "bin";
  base = base.replace(/^[.\s]+/, "").trim();
  if (base === "") base = o.kind === Kind.image ? "image" : o.kind === Kind.voice ? "voice" : "file";
  const room = NAME_MAX - (ext === "" ? 0 : ext.length + 1);
  base = Array.from(base).slice(0, Math.max(1, room)).join("");
  return ext === "" ? base : `${base}.${ext}`;
}

function toBase64(data: Uint8Array): string {
  let s = "";
  for (let i = 0; i < data.length; i += 0x8000) s += String.fromCharCode(...data.subarray(i, i + 0x8000));
  return btoa(s);
}

const isCancel = (e: unknown): boolean => /cancel/i.test(e instanceof Error ? e.message : String(e));

export interface ShareDeps {
  isNative: () => boolean;
  filesystem: Pick<typeof Filesystem, "writeFile" | "readdir" | "deleteFile">;
  share: Pick<typeof Share, "share">;
  download: (blob: Blob, fileName: string) => void;
}

export function browserDownload(blob: Blob, fileName: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = fileName;
  a.rel = "noopener";
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30_000);
}

const realDeps = (): ShareDeps => ({
  isNative: () => Capacitor.isNativePlatform(), filesystem: Filesystem, share: Share, download: browserDownload,
});

export async function shareObject(o: StoredObject, data: Uint8Array, deps: ShareDeps = realDeps()): Promise<void> {
  const sniffed = o.kind === Kind.image ? sniffImage(data) : null;
  const name = safeFileName(o, sniffed?.format ?? Format.other);
  const bytes = o.kind === Kind.voice ? Uint8Array.from([...C2_HEADER, ...data]) : data;
  await shareBytes(name, bytes, sniffed ? mimeOf({ kind: o.kind, format: sniffed.format }) : "application/octet-stream", deps);
}

/** `name` must be safe to write already. False: the user closed the share sheet, nothing was saved. */
export async function shareBytes(name: string, bytes: Uint8Array, type: string, deps: ShareDeps = realDeps()): Promise<boolean> {
  if (!deps.isNative()) {
    deps.download(new Blob([bytes as BlobPart], { type }), name);
    return true;
  }

  // files of the earlier share go now, not after this one: the receiving app may still read them
  try {
    const old = await deps.filesystem.readdir({ path: SHARE_DIR, directory: Directory.Cache });
    for (const f of old.files) {
      await deps.filesystem.deleteFile({ path: `${SHARE_DIR}/${f.name}`, directory: Directory.Cache }).catch(() => undefined);
    }
  } catch {
    // no folder yet
  }
  const written = await deps.filesystem.writeFile({
    path: `${SHARE_DIR}/${name}`, data: toBase64(bytes), directory: Directory.Cache, recursive: true,
  });
  try {
    await deps.share.share({ files: [written.uri], dialogTitle: "Share" });
    return true;
  } catch (e) {
    if (!isCancel(e)) throw e;
    return false;
  }
}
