import React, { useState } from "react";
import { IonActionSheet, IonIcon } from "@ionic/react";
import { alertCircle, alertCircleOutline, close, warning } from "ionicons/icons";
import type { Priority } from "../../mc5/types";
import "./EmcomPicker.css";

const CHOICES: { p: Priority; label: string }[] = [
  { p: 0, label: "Normal" },
  { p: 1, label: "EMCOM" },
  { p: 2, label: "EMCOM urgent" },
];

export const priorityLabel = (p: Priority): string => (p === 2 ? "EMCOM urgent" : p === 1 ? "EMCOM" : "Normal");

export const EmcomButton: React.FC<{ priority: Priority; onChange: (p: Priority) => void; disabled: boolean }> = ({ priority, onChange, disabled }) => {
  const [open, setOpen] = useState(false);
  const icon = priority === 0 ? alertCircleOutline : priority === 1 ? alertCircle : warning;
  return (
    <>
      <button type="button" className={`emcom-button emcom-p${priority}`} aria-label="Message priority" disabled={disabled} onClick={() => setOpen(true)}>
        <IonIcon icon={icon} aria-hidden="true" />
      </button>
      <IonActionSheet
        isOpen={open}
        header="Message priority"
        buttons={[
          ...CHOICES.map(c => ({ text: c.p === priority ? `${c.label} (selected)` : c.label, data: c.p, cssClass: c.p === priority ? "emcom-selected" : undefined })),
          { text: "Cancel", role: "cancel" },
        ]}
        onDidDismiss={ev => {
          setOpen(false);
          const d = ev.detail.data;
          if (ev.detail.role !== "cancel" && (d === 0 || d === 1 || d === 2)) onChange(d);
        }}
      />
    </>
  );
};

export const EmcomBanner: React.FC<{ priority: Priority; target: string; onClear: () => void }> = ({ priority, target, onClear }) => {
  if (priority === 0) return null;
  return (
    <div className={`emcom-banner emcom-p${priority}`} role="status">
      <span className="emcom-banner-text">{priority === 2 ? "EMCOM urgent" : "EMCOM"} to {target}</span>
      <button type="button" className="emcom-banner-clear" aria-label="Back to normal message" onClick={onClear}>
        <IonIcon icon={close} aria-hidden="true" />
      </button>
    </div>
  );
};

export const EmcomBadge: React.FC<{ priority: Priority }> = ({ priority }) =>
  priority === 0 ? null : <span className={`emcom-badge emcom-p${priority}`}>{priority === 2 ? "EMCOM urgent" : "EMCOM"}</span>;
