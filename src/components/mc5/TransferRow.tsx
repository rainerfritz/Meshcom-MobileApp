// State of one MeshCom 5 transfer in words and a bar, and the row of an incoming transfer that has no stored object yet.
import { IonText } from "@ionic/react";
import type { TransferRow } from "../../store/Mc5Store";
import { reasonText } from "../../store/Mc5Store";
import { Reason } from "../../mc5/types";
import type { Direction, TransferStateName } from "../../mc5/types";
import { shownName } from "../../mc5/shareObject";
import { kindText, sizeText } from "../../mc5/uiRules";
import "./TransferRow.css";

const REASON_OUT: Record<number, string> = {
  [Reason.noApp]: "The other station has no MeshCom 5 app connected",
  [Reason.noWay]: "No way to the station found",
  [Reason.otherNode]: "The app was connected to another node",
  [Reason.timeout]: "Timeout",
  [Reason.stoppedByUser]: "Stopped",
  [Reason.notMc5]: "The node does not listen for MeshCom 5",
};

const END_WORD: Record<string, string> = { refused: "Refused", cancelled: "Cancelled", failed: "Failed" };

/** Words for an ended transfer; "" for one that is still running. */
export function endText(state: TransferStateName, reason: number, direction: Direction): string {
  if (state === "done") return direction === 0 ? "Delivered" : "Received";
  if (state !== "refused" && state !== "cancelled" && state !== "failed") return "";
  if (direction === 0 && REASON_OUT[reason]) return REASON_OUT[reason];
  return `${END_WORD[state]}: ${reasonText(reason)}`;
}

function stateText(row: TransferRow): string {
  switch (row.state) {
    case "waiting": return "Waiting for the node";
    case "accepted": return "Looking for the station";
    case "in_progress": return `${row.direction === 0 ? "Sending" : "Receiving"} ${row.done} of ${row.total}`;
    default: return endText(row.state, row.reason, row.direction);
  }
}

export const TransferState: React.FC<{ row: TransferRow }> = ({ row }) => {
  const total = Math.max(0, row.total);
  const done = Math.min(Math.max(0, row.done), total);
  const running = row.endedAt === null;
  return (
    <div className="mc5-transfer">
      {running && (
        <div className="mc5-bar" role="progressbar" aria-label="Transfer progress" aria-valuemin={0} aria-valuemax={total} aria-valuenow={done}>
          <div className="mc5-bar-fill" style={{ width: total > 0 ? `${(done / total) * 100}%` : "0%" }} />
        </div>
      )}
      <IonText className="mc5-transfer-text">{stateText(row)}</IonText>
    </div>
  );
};

export const IncomingRow: React.FC<{ row: TransferRow; onCancel: (row: TransferRow) => void }> = ({ row, onCancel }) => {
  const running = row.endedAt === null;
  return (
    <div className="received-message mc5-incoming">
      <div className="ion-text-start">
        <IonText className="msg-sender">{shownName(row.peer)}:</IonText>
      </div>
      <div className="mc5-incoming-what">
        {row.meta ? (
          <>
            <span>{kindText(row.meta.kind)}</span>
            {row.meta.name !== "" && <span className="mc5-name"> {shownName(row.meta.name)}</span>}
            <span> ({sizeText(row.meta.size)})</span>
          </>
        ) : (
          <span>Incoming transfer</span>
        )}
      </div>
      <TransferState row={row} />
      {running && (
        <button type="button" className="mc5-btn" onClick={() => onCancel(row)}>Cancel</button>
      )}
    </div>
  );
};
