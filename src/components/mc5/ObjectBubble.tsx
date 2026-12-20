// One stored MeshCom 5 object (image, voice message or file) in the chat, own on the right, received on the left.
// The data is untrusted radio data: an image is only shown after its magic bytes and size were checked.
import { IonAlert, IonIcon, IonModal, IonText } from "@ionic/react";
import { documentOutline } from "ionicons/icons";
import { memo, useEffect, useRef, useState } from "react";
import { sniffImage } from "../../mc5/image";
import { shownName } from "../../mc5/shareObject";
import { Kind } from "../../mc5/types";
import type { StoredObject } from "../../mc5/types";
import { kindText, sizeText } from "../../mc5/uiRules";
import type { TransferRow } from "../../store/Mc5Store";
import { endText, TransferState } from "./TransferRow";
import { VoicePlayer } from "./VoicePlayer";
import "./ObjectBubble.css";

export { shownName };

const MAX_SHOWN_PIXELS = 4_000_000;

type ImageState = { kind: "idle" } | { kind: "ok"; url: string } | { kind: "bad" };

/** Loads and checks the data once the bubble is near the visible area. */
function useCheckedImage(
  o: StoredObject, load: (id: number) => Promise<Uint8Array | null>, active: boolean,
): { ref: React.RefObject<HTMLDivElement>; state: ImageState } {
  const ref = useRef<HTMLDivElement>(null);
  const [near, setNear] = useState(false);
  const [state, setState] = useState<ImageState>({ kind: "idle" });

  useEffect(() => {
    if (!active || near) return;
    const el = ref.current;
    if (typeof IntersectionObserver === "undefined" || !el) { setNear(true); return; }
    const io = new IntersectionObserver(entries => {
      if (entries.some(e => e.isIntersecting)) setNear(true);
    }, { rootMargin: "300px" });
    io.observe(el);
    return () => io.disconnect();
  }, [active, near]);

  useEffect(() => {
    if (!active || !near) return;
    let cancelled = false;
    let url: string | null = null;
    setState({ kind: "idle" });
    load(o.id).then(data => {
      if (cancelled) return;
      const s = data ? sniffImage(data) : null;
      if (!data || !s || s.width * s.height > MAX_SHOWN_PIXELS) { setState({ kind: "bad" }); return; }
      url = URL.createObjectURL(new Blob([data as BlobPart], { type: s.mime }));
      setState({ kind: "ok", url });
    }, () => { if (!cancelled) setState({ kind: "bad" }); });
    return () => {
      cancelled = true;
      if (url) URL.revokeObjectURL(url);
    };
  }, [active, near, o.id, load]);

  return { ref, state };
}

const FAILED = new Set(["refused", "cancelled", "failed"]);

export interface ObjectBubbleProps {
  object: StoredObject;
  transfer: TransferRow | null;
  load: (id: number) => Promise<Uint8Array | null>;
  onShare: (o: StoredObject) => void;
  onDelete: (o: StoredObject) => void;
  onResend: (o: StoredObject) => void;
  onCancel: (row: TransferRow) => void;
}

export const ObjectBubble = memo(function ObjectBubble({ object: o, transfer, load, onShare, onDelete, onResend, onCancel }: ObjectBubbleProps) {
  const own = o.direction === 0;
  const isImage = o.kind === Kind.image;
  const { ref, state } = useCheckedImage(o, load, isImage);
  const [big, setBig] = useState(false);
  const [asking, setAsking] = useState(false);

  const running = transfer !== null && transfer.endedAt === null;
  let ended: string | null = null;
  if (own && !running) {
    if (transfer && FAILED.has(transfer.state)) ended = endText(transfer.state, transfer.reason, 0);
    else if (!transfer && FAILED.has(o.state)) ended = endText(o.state, o.reason, 0);
  }
  const waiting = own && !transfer && o.state === "waiting";
  const peer = shownName(o.peer);
  const time = new Date(o.at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" });
  const what = kindText(o.kind).toLowerCase();

  return (
    <div className={`${own ? "own-message" : "received-message"} mc5-object`}>
      <div className="ion-text-start msg-meta-line">
        <IonText className="msg-time">{time}</IonText>
      </div>
      <div className="ion-text-start">
        <IonText className="msg-sender">{own ? `To: ${peer}` : `${peer}:`}</IonText>
      </div>

      {isImage && (
        <div ref={ref} className="mc5-media">
          {state.kind === "ok" ? (
            <button type="button" className="mc5-img-btn" onClick={() => setBig(true)} aria-label="Open image large">
              <img className="mc5-img" src={state.url} alt={`Image ${own ? "to" : "from"} ${peer}`} />
            </button>
          ) : (
            <div className="mc5-placeholder" aria-busy={state.kind === "idle"}>
              {state.kind === "bad" ? "This image cannot be shown." : ""}
            </div>
          )}
          {big && <IonModal isOpen onDidDismiss={() => setBig(false)}>
            <div className="mc5-big">
              <button type="button" className="mc5-btn" onClick={() => setBig(false)}>Close</button>
              {state.kind === "ok" && <img className="mc5-big-img" src={state.url} alt={`Image ${own ? "to" : "from"} ${peer}`} />}
            </div>
          </IonModal>}
        </div>
      )}

      {o.kind === Kind.voice && <VoicePlayer load={() => load(o.id)} sizeBytes={o.size} format={o.format} />}

      {o.kind === Kind.file && (
        <div className="mc5-file">
          <IonIcon icon={documentOutline} aria-hidden="true" />
          <span className="mc5-name">{shownName(o.name)}</span>
          <span className="mc5-size"> ({sizeText(o.size)})</span>
          {!own && (
            <div className="mc5-warning">Files from other stations can be dangerous. Share only what you expect.</div>
          )}
        </div>
      )}

      {o.kind !== Kind.file && <div className="mc5-size">{sizeText(o.size)}</div>}

      {running && transfer && <TransferState row={transfer} />}
      {own && !running && (transfer?.state ?? o.state) === "done" && <div className="mc5-transfer-text">{endText("done", 0, 0)}</div>}
      {waiting && <div className="mc5-transfer-text">Waiting</div>}
      {ended !== null && <div className="mc5-transfer-text">{ended}</div>}

      <div className="mc5-actions">
        {running && transfer && <button type="button" className="mc5-btn" onClick={() => onCancel(transfer)}>Cancel</button>}
        {ended !== null && <button type="button" className="mc5-btn" onClick={() => onResend(o)}>Send again</button>}
        <button type="button" className="mc5-btn" onClick={() => onShare(o)}>Share</button>
        {!(own && running) && <button type="button" className="mc5-btn" onClick={() => setAsking(true)}>Delete</button>}
      </div>

      {/* only while asked: a list can hold 500 objects */}
      {asking && <IonAlert
        isOpen
        message={`Delete this ${what} from this phone?`}
        buttons={[
          { text: "No", role: "cancel", handler: () => setAsking(false) },
          { text: "Delete", role: "destructive", handler: () => { setAsking(false); onDelete(o); } },
        ]}
        onDidDismiss={() => setAsking(false)}
      />}
    </div>
  );
});
