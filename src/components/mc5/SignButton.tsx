import React from "react";
import { IonIcon } from "@ionic/react";
import { ribbon, ribbonOutline } from "ionicons/icons";
import "./SignButton.css";

export interface SignButtonProps { on: boolean; hasKey: boolean; disabled?: boolean; onChange: (on: boolean) => void; onSetup: () => void }

export const SignButton: React.FC<SignButtonProps> = ({ on, hasKey, disabled, onChange, onSetup }) => {
  const pressed = on && hasKey;
  return (
    <button
      type="button"
      className={`mc5-tool sign-button${pressed ? " sign-on" : ""}`}
      aria-label="Sign messages"
      aria-pressed={pressed}
      disabled={disabled}
      onClick={() => { if (hasKey) onChange(!on); else onSetup(); }}
    >
      <IonIcon icon={pressed ? ribbon : ribbonOutline} aria-hidden="true" />
    </button>
  );
};
