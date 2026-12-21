import React from "react";
import { IonSpinner } from "@ionic/react";
import { reasonText } from "../../store/Mc5Store";
import type { TextEntry } from "../../mc5/types";
import { EmcomBadge } from "./EmcomPicker";
import "./TextStateRow.css";

const REASONS: Record<string, string> = {
  no_answer: "the node did not answer",
  link_lost: "connection lost",
  app_restart: "the app was closed",
  node_changed: "another node is connected",
  too_late: "waited more than 10 minutes",
};

export function textReason(reason: string | null): string {
  if (reason === null) return "";
  if (Object.prototype.hasOwnProperty.call(REASONS, reason)) return REASONS[reason];
  if (/^\d+$/.test(reason)) return reasonText(Number(reason));
  return "unknown reason";
}

const destination = (dst: string): string => (dst === "*" ? "To all" : /^\d+$/.test(dst) ? `To group ${dst}` : `To ${dst}`);

export const TextStateRow: React.FC<{
  entry: TextEntry; onRetry: (id: number) => void; onEdit: (entry: TextEntry) => void; onDelete: (id: number) => void;
}> = ({ entry, onRetry, onEdit, onDelete }) => {
  if (entry.state === "sent") return null;
  const { state } = entry;
  return (
    <div className="text-state-row own-message">
      <div className="text-state-head">
        <span className="text-state-dst">{destination(entry.dst)}</span>
        <EmcomBadge priority={entry.priority} />
      </div>
      <div className="text-state-text">{entry.text}</div>
      <div className="text-state-status" role="status">
        {state === "waiting" && (<><IonSpinner name="dots" /> Sending...</>)}
        {state === "not_sent" && `Not sent: ${textReason(entry.reason)}`}
        {state === "not_confirmed" && "Not confirmed. It may already be on air, sending it again can send it twice."}
      </div>
      {state !== "waiting" && (
        <div className="text-state-buttons">
          <button type="button" onClick={() => onRetry(entry.id)}>Send again</button>
          {state === "not_sent" && <button type="button" onClick={() => onEdit(entry)}>Edit</button>}
          <button type="button" onClick={() => onDelete(entry.id)}>Delete</button>
        </div>
      )}
    </div>
  );
};

export default TextStateRow;
