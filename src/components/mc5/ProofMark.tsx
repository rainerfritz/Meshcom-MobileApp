import React from "react";
import { IonIcon } from "@ionic/react";
import { checkmarkCircle, checkmarkCircleOutline, helpCircleOutline, removeCircleOutline, warning } from "ionicons/icons";
import type { ShownMark } from "../../mc5/types";
import { shownName } from "../../mc5/shareObject";
import "./ProofMark.css";

export interface ProofMarkProps { mark: ShownMark | null; showUnsigned: boolean; onOpen?: (call: string) => void }

interface Look { cls: string; icon: string; words: string; note: string | null }

const OLD_NOTE = "The signature is more than 30 minutes away from the time the message arrived. It can be a repeated recording.";
const WRONG_NOTE = "The signature does not come from the key you confirmed for this station, or the key was declared invalid.";

function look(mark: ShownMark): Look | null {
  switch (mark.state) {
    case "not_signed": return null;
    case "signed": return { cls: "ok", icon: checkmarkCircleOutline, words: "signed", note: null };
    case "wrong_key": return { cls: "wrong", icon: warning, words: "wrong key", note: WRONG_NOTE };
    case "confirmed": return { cls: "confirmed", icon: checkmarkCircle, words: "signed and confirmed", note: null };
    default:
      return mark.old ? { cls: "old", icon: helpCircleOutline, words: "signed, old", note: OLD_NOTE } : { cls: "unknown", icon: helpCircleOutline, words: "signed, key not confirmed", note: null };
  }
}

const ProofMarkViewBase: React.FC<ProofMarkProps> = ({ mark, showUnsigned, onOpen }) => {
  const l = mark ? look(mark) : null;
  if (!mark || !l) {
    return showUnsigned ? (
      <div className="proof-mark proof-unsigned"><IonIcon icon={removeCircleOutline} aria-hidden="true" /><span>not signed</span></div>
    ) : null;
  }
  const body = (
    <>
      <IonIcon icon={l.icon} aria-hidden="true" />
      <span className="proof-words">{l.words}</span>
      {l.note && <span className="proof-note">{l.note}</span>}
    </>
  );
  const cls = `proof-mark proof-${l.cls}`;
  if (mark.state === "signed" || !onOpen) return <div className={cls}>{body}</div>;
  const label = `${l.words}, station ${shownName(mark.call)}${l.note ? `. ${l.note}` : ""}. Open the key of this station.`;
  return (
    <button type="button" className={`${cls} proof-button`} aria-label={label} onClick={() => onOpen(mark.call)}>
      {body}
    </button>
  );
};

export const ProofMarkView = React.memo(ProofMarkViewBase);
