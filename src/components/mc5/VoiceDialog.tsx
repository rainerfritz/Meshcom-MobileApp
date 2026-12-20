import { useCallback, useEffect, useRef, useState } from "react";
import { IonButton, IonButtons, IonContent, IonHeader, IonInput, IonModal, IonSpinner, IonTitle, IonToolbar } from "@ionic/react";
import { useVoiceRecorder, type VoiceProblem } from "../../audio/useVoiceRecorder";
import { errorText } from "../../mc5/errorText";
import { Format, Kind } from "../../mc5/types";
import type { StartObjectParams } from "../../mc5/sessionTypes";
import { durationText, objectPeer, sizeText } from "../../mc5/uiRules";
import { PcmPlayer, clock } from "./VoicePlayer";
import "./VoiceDialog.css";

export interface VoiceDialogProps {
  isOpen: boolean;
  peer: string;
  limitBytes: number;
  favCallsigns: string[];
  onSend: (p: StartObjectParams) => Promise<void>;
  onClose: () => void;
}

const PROBLEM_TEXT: Record<VoiceProblem, string> = {
  no_permission: "The microphone is not allowed. Allow it for this app in the settings of the phone.",
  no_microphone: "No microphone was found on this device.",
  busy: "The microphone is in use by another app. Close that app and try again.",
  not_supported: "Voice needs a newer system on this device.",
  interrupted: "The recording was cut short.",
  silent: "Nothing was heard. Check that the microphone is not covered and speak closer to it.",
  too_short: "The recording is too short. Record a little longer.",
  failed: "The recording could not be started. Try again.",
  encode_failed: "The recording could not be converted. Try again.",
};

const HINT = "One callsign, for example DK5EN-98. Voice messages cannot go to a group.";

interface BodyProps extends Omit<VoiceDialogProps, "isOpen"> { setBusy: (b: boolean) => void; busy: boolean }

const VoiceBody: React.FC<BodyProps> = ({ peer, limitBytes, favCallsigns, onSend, onClose, busy, setBusy }) => {
  const rec = useVoiceRecorder(limitBytes);
  const [to, setTo] = useState(peer);
  const [sendError, setSendError] = useState("");
  const sending = useRef(false);
  const dest = objectPeer(to);

  const close = useCallback(() => {
    rec.reset();
    onClose();
  }, [rec, onClose]);

  const send = useCallback(() => {
    if (sending.current || !dest || !rec.result) return;
    sending.current = true;
    setBusy(true);
    setSendError("");
    const data = rec.result.data;
    let p: Promise<void>;
    try {
      p = onSend({ dest, kind: Kind.voice, format: Format.codec2_1200, name: "voice.c2", data });
    } catch (err) {
      p = Promise.reject(err);
    }
    p.then(
      () => { onClose(); },
      (err: unknown) => { setSendError(errorText(err)); },
    ).finally(() => {
      sending.current = false;
      setBusy(false);
    });
  }, [dest, rec.result, onSend, onClose, setBusy]);

  const limitS = Math.round(rec.limit / 1000);
  const problem = rec.problem ? PROBLEM_TEXT[rec.problem] : null;
  const ready = rec.state === "ready" && rec.result;

  return (
    <>
      <IonHeader>
        <IonToolbar>
          <IonTitle>Voice message</IonTitle>
          <IonButtons slot="end">
            <IonButton onClick={close} disabled={busy}>Close</IonButton>
          </IonButtons>
        </IonToolbar>
      </IonHeader>
      <IonContent className="ion-padding vd">
        <div className="vd-field">
          <span className="vd-label">To</span>
          <IonInput
            className="vd-input" fill="outline" maxlength={11} value={to} disabled={busy}
            aria-label="Recipient callsign" aria-invalid={dest ? undefined : true}
            onIonInput={(e) => { setTo((e.detail.value ?? "").toString()); }}
          />
          {!dest && <div className="vd-hint" role="note">{HINT}</div>}
          {favCallsigns.length > 0 && (
            <div className="vd-chips">
              {favCallsigns.map((c) => (
                <button type="button" key={c} className="vd-chip" disabled={busy} onClick={() => { setTo(c); }}>{c}</button>
              ))}
            </div>
          )}
        </div>

        <div className="vd-stage" aria-live="polite">
          {rec.state === "idle" && <div className="vd-note">Up to {limitS} s</div>}
          {rec.state === "starting" && <div className="vd-note">Waiting for the microphone...</div>}
          {rec.state === "recording" && <div className="vd-note">Recording</div>}
          {rec.state === "encoding" && <div className="vd-note"><IonSpinner name="dots" /> Preparing the message...</div>}
          {ready && <div className="vd-note">Recording ready</div>}
          {rec.state === "failed" && <div className="vd-error">{problem ?? "The recording failed."}</div>}
          {ready && problem && <div className="vd-warn">{problem}</div>}
          {sendError && <div className="vd-error">{sendError}</div>}
        </div>

        {(rec.state === "idle" || rec.state === "starting") && (
          <button type="button" className="vd-main" onClick={rec.start} disabled={rec.state === "starting" || busy}>
            <span className="vd-dot" aria-hidden="true" /> Record
          </button>
        )}
        {rec.state === "recording" && (
          <div className="vd-rec">
            <div className="vd-meter" role="meter" aria-label="Input level" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(rec.level * 100)}>
              <div className="vd-meter-fill" style={{ width: `${Math.round(rec.level * 100)}%` }} />
            </div>
            <div className="vd-elapsed">{clock(rec.elapsed / 1000)} / {clock(limitS)}</div>
            <button type="button" className="vd-main" onClick={rec.stop}>
              <span className="vd-square" aria-hidden="true" /> Stop
            </button>
          </div>
        )}
        {rec.state === "failed" && (
          <button type="button" className="vd-main" onClick={rec.reset}>Try again</button>
        )}
        {ready && rec.result && (
          <div className="vd-ready">
            <PcmPlayer pcm={rec.result.pcm} durationMs={rec.result.durationMs} />
            <div className="vd-note">This is how the other station hears it.</div>
            <div className="vd-note">{sizeText(rec.result.data.length)}, {durationText(rec.result.data.length)} over a direct link, longer over relays</div>
            <IonButton fill="outline" onClick={rec.reset} disabled={busy}>Record again</IonButton>
            <button type="button" className="vd-main" onClick={send} disabled={!dest || busy}>
              {busy ? "Sending..." : "Send"}
            </button>
            <div className="vd-note">Keep the app open until the transfer has ended.</div>
          </div>
        )}
      </IonContent>
    </>
  );
};

const VoiceDialog: React.FC<VoiceDialogProps> = ({ isOpen, ...rest }) => {
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (!isOpen) setBusy(false); }, [isOpen]);
  return (
    <IonModal
      isOpen={isOpen} backdropDismiss={!busy} canDismiss={!busy}
      onDidDismiss={() => { if (isOpen) rest.onClose(); }}
    >
      {isOpen && <VoiceBody {...rest} busy={busy} setBusy={setBusy} />}
    </IonModal>
  );
};

export { VoiceDialog };
export default VoiceDialog;
