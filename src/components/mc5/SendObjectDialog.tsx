import { useCallback, useEffect, useRef, useState } from "react";
import { IonButton, IonButtons, IonChip, IonContent, IonHeader, IonInput, IonLabel, IonModal, IonSpinner, IonTitle, IonToolbar } from "@ionic/react";
import { IMAGE_SIZES, ImageJob } from "../../mc5/image";
import type { ShrinkResult } from "../../mc5/image";
import { ImageError, readBytes } from "../../mc5/imageSniff";
import type { StartObjectParams } from "../../mc5/sessionTypes";
import { errorText } from "../../mc5/errorText";
import { cleanName } from "../../mc5/transfer";
import { Format, Kind } from "../../mc5/types";
import { durationText, objectPeer, sizeText } from "../../mc5/uiRules";
import "./SendObjectDialog.css";

export interface SendObjectDialogProps {
  isOpen: boolean;
  what: "image" | "file";
  file: File | null;
  peer: string;
  limitBytes: number;
  favCallsigns: string[];
  onSend: (p: StartObjectParams) => Promise<void>;
  onClose: () => void;
}

const SIZE_LABELS: [number, string][] = [[IMAGE_SIZES.small, "Small"], [IMAGE_SIZES.normal, "Normal"], [IMAGE_SIZES.large, "Large"]];
const EXT: Record<number, string> = { [Format.webp]: "webp", [Format.jpeg]: "jpg", [Format.png]: "png", [Format.avif]: "avif" };
const MAX_EXT = 12;

/** The sizes offered: those within the limit; if even the smallest is above it, the limit itself. */
export function sizeOptions(limitBytes: number): { bytes: number; label: string }[] {
  const o = SIZE_LABELS.filter(([b]) => b <= limitBytes).map(([bytes, label]) => ({ bytes, label }));
  return o.length > 0 ? o : [{ bytes: limitBytes, label: "Limit" }];
}

function splitName(name: string): { base: string; ext: string } {
  const i = name.lastIndexOf(".");
  if (i <= 0 || name.length - i - 1 > MAX_EXT) return { base: name, ext: "" };
  return { base: name.slice(0, i), ext: name.slice(i + 1) };
}

/** cleanName() cuts at 40 bytes from the end; the stem gives way so that the extension stays. */
export function fitName(base: string, ext: string, fallback: string): string {
  const tail = ext ? "." + ext : "";
  const chars = [...base];
  while (chars.length > 0 && !cleanName(chars.join("") + tail).endsWith(tail)) chars.pop();
  const out = cleanName((chars.length > 0 ? chars.join("") : fallback) + tail);
  return out || fallback + tail;
}

function imageErrorText(reason: ImageError["reason"], canSmaller: boolean): string {
  const smaller = canSmaller ? " Try a smaller size." : "";
  switch (reason) {
    case "not_an_image": return "This picture format is not supported on this device. Choose a JPEG or PNG.";
    case "too_large": return "This picture is too large for this device to open." + smaller;
    case "cannot_shrink": return "The picture could not be made small enough." + smaller;
    case "no_memory": return "The device ran out of memory." + smaller;
    default: return "";
  }
}

interface Shrunk { limit: number; result: ShrinkResult | null; error: ImageError["reason"] | null }

const SendObjectDialog: React.FC<SendObjectDialogProps> = ({ isOpen, what, file, peer, limitBytes, favCallsigns, onSend, onClose }) => {
  const [recipient, setRecipient] = useState(peer);
  const [choice, setChoice] = useState<number>(IMAGE_SIZES.normal);
  const [job, setJob] = useState<ImageJob | null>(null);
  const [shrunk, setShrunk] = useState<Shrunk | null>(null);
  const [url, setUrl] = useState<string | null>(null);
  const [bytes, setBytes] = useState<Uint8Array | null>(null);
  const [fileError, setFileError] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const [sendError, setSendError] = useState<string | null>(null);
  const busy = useRef(false);

  const options = sizeOptions(limitBytes);
  const smaller = [...options].reverse().find((o) => o.bytes <= choice) ?? options[0];
  const effective = options.some((o) => o.bytes === choice) ? choice : smaller.bytes;
  const isImage = what === "image";

  useEffect(() => {
    if (isOpen) { setRecipient(peer); setSendError(null); }
  }, [isOpen, peer, file]);

  // one job per file, closed when the file changes, the dialog closes or unmounts
  useEffect(() => {
    if (!isOpen || !isImage || !file) { setJob(null); return undefined; }
    const j = new ImageJob(file);
    setJob(j);
    return () => { j.close(); setJob(null); };
  }, [isOpen, isImage, file]);

  // a change of size aborts the running shrink; its answer is never shown
  useEffect(() => {
    setShrunk(null);
    if (!job) return undefined;
    const ac = new AbortController();
    job.shrink(effective, ac.signal).then(
      (result) => { if (!ac.signal.aborted) setShrunk({ limit: effective, result, error: null }); },
      (e: unknown) => {
        if (ac.signal.aborted) return;
        const reason = e instanceof ImageError ? e.reason : "cannot_shrink";
        if (reason !== "aborted") setShrunk({ limit: effective, result: null, error: reason });
      },
    );
    return () => ac.abort();
  }, [job, effective]);

  const result = shrunk && shrunk.limit === effective ? shrunk.result : null;
  const imageError = shrunk && shrunk.limit === effective ? shrunk.error : null;

  useEffect(() => {
    if (!result) { setUrl(null); return undefined; }
    const u = URL.createObjectURL(new Blob([result.data as Uint8Array<ArrayBuffer>], { type: result.mime }));
    setUrl(u);
    return () => URL.revokeObjectURL(u);
  }, [result]);

  // a file: size is checked before a single byte is read
  useEffect(() => {
    setBytes(null);
    setFileError(null);
    if (!isOpen || isImage || !file) return undefined;
    if (file.size <= 0) { setFileError("This file is empty and cannot be sent."); return undefined; }
    if (file.size > limitBytes) { setFileError(`This file has ${sizeText(file.size)}, the limit is ${sizeText(limitBytes)}.`); return undefined; }
    let cancelled = false;
    readBytes(file).then(
      (b) => { if (!cancelled) { if (b.length === 0) setFileError("This file is empty and cannot be sent."); else setBytes(b); } },
      () => { if (!cancelled) setFileError("The file could not be read."); },
    );
    return () => { cancelled = true; };
  }, [isOpen, isImage, file, limitBytes]);

  const dest = objectPeer(recipient);
  const data = isImage ? result?.data ?? null : bytes;
  const canSend = dest !== null && data !== null && !sending && file !== null;

  const send = useCallback(async () => {
    if (busy.current || !canSend || !file || !dest || !data) return;
    busy.current = true;
    setSending(true);
    setSendError(null);
    const { base, ext } = splitName(file.name);
    try {
      await onSend(isImage && result
        ? { dest, kind: Kind.image, format: result.format, name: fitName(base || "image", EXT[result.format] ?? "jpg", "image"), data }
        : { dest, kind: Kind.file, format: Format.other, name: fitName(base || "file", ext, "file"), data });
      onClose();
    } catch (e) {
      setSendError(errorText(e));
    } finally {
      busy.current = false;
      setSending(false);
    }
  }, [canSend, file, dest, data, isImage, result, onSend, onClose]);

  const smallerOption = [...options].reverse().find((o) => o.bytes < effective);

  return (
    <IonModal isOpen={isOpen} canDismiss={!sending} className="send-object" onDidDismiss={() => { if (!busy.current) onClose(); }}>
      <IonHeader>
        <IonToolbar>
          <IonTitle>{isImage ? "Send picture" : "Send file"}</IonTitle>
          <IonButtons slot="end">
            <IonButton disabled={sending} onClick={() => onClose()}>Close</IonButton>
          </IonButtons>
        </IonToolbar>
      </IonHeader>
      <IonContent className="ion-padding">
        <div className="so-section">
          <label className="so-label" htmlFor="so-to">To</label>
          <IonInput id="so-to" className="so-input" aria-label="Recipient" value={recipient} maxlength={11} disabled={sending} autocapitalize="characters"
            onIonInput={(e) => setRecipient((e.detail.value ?? "").toString())} />
          {dest === null && <p className="so-hint">One callsign, for example DK5EN-98. Images and files cannot go to a group.</p>}
          {favCallsigns.length > 0 && (
            <div className="so-chips">
              {favCallsigns.map((c) => (
                <IonChip key={c} onClick={() => { if (!sending) setRecipient(c); }}><IonLabel>{c}</IonLabel></IonChip>
              ))}
            </div>
          )}
        </div>

        {isImage ? (
          <>
            <div className="so-section so-sizes" role="group" aria-label="Size">
              {options.map((o) => (
                <IonButton key={o.bytes} size="small" fill={o.bytes === effective ? "solid" : "outline"} disabled={sending} onClick={() => setChoice(o.bytes)}>
                  <span className="so-size">{o.label}<br />{o.bytes / 1000} kB</span>
                </IonButton>
              ))}
            </div>
            <div className="so-section so-preview">
              {!result && !imageError && <IonSpinner data-testid="shrinking" />}
              {result && url && (
                <>
                  <img src={url} alt="Preview of the picture to send" />
                  <p className="so-facts">
                    {result.width} x {result.height}, {sizeText(result.data.length)}, {durationText(result.data.length)} over a direct link, longer over relays
                  </p>
                </>
              )}
              {imageError && imageError !== "aborted" && (
                <>
                  <p className="so-error" role="alert">{imageErrorText(imageError, smallerOption !== undefined)}</p>
                  {smallerOption && imageError !== "not_an_image" && (
                    <IonButton size="small" onClick={() => setChoice(smallerOption.bytes)}>Use {smallerOption.label.toLowerCase()} size</IonButton>
                  )}
                </>
              )}
            </div>
            <p className="so-small">Location and other photo data are removed.</p>
          </>
        ) : (
          <div className="so-section so-preview">
            {file && <p className="so-facts">{file.name}, {sizeText(file.size)}{file.size > 0 && file.size <= limitBytes ? `, ${durationText(file.size)} over a direct link, longer over relays` : ""}</p>}
            {fileError && <p className="so-error" role="alert">{fileError}</p>}
            <p className="so-small">The file is sent as it is.</p>
          </div>
        )}

        {sendError && <p className="so-error" role="alert">{sendError}</p>}
        <div className="so-section">
          <IonButton expand="block" disabled={!canSend} onClick={() => { void send(); }}>
            {sending ? "Sending..." : "Send"}
          </IonButton>
        </div>
        <p className="so-note">Keep the app open until the transfer has ended.</p>
      </IonContent>
    </IonModal>
  );
};

export default SendObjectDialog;
