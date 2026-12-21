// The "+" of the composer in the direct messages: photo, picture, voice message or file to one station.
// Shown only while the node listens for MeshCom 5, and only what the node supports.
import { useCallback, useRef, useState } from "react";
import { IonActionSheet, IonIcon } from "@ionic/react";
import { addCircleOutline } from "ionicons/icons";
import { Feature } from "../../mc5/types";
import type { Mc5Status } from "../../mc5/types";
import type { StartObjectParams } from "../../mc5/sessionTypes";
import { canUse } from "../../store/Mc5Store";
import SendObjectDialog from "./SendObjectDialog";
import VoiceDialog from "./VoiceDialog";

type Dialog = { what: "image" | "file"; file: File } | { what: "voice" } | null;

export const Mc5Attach: React.FC<{
  status: Mc5Status; getPeer: () => string; favCallsigns: string[]; onSend: (p: StartObjectParams) => Promise<void>;
}> = ({ status, getPeer, favCallsigns, onSend }) => {
  const [menu, setMenu] = useState(false);
  const [dialog, setDialog] = useState<Dialog>(null);
  const [peer, setPeer] = useState("");
  const camera = useRef<HTMLInputElement>(null);
  const picture = useRef<HTMLInputElement>(null);
  const file = useRef<HTMLInputElement>(null);
  // the limits at the time the dialog was opened: a short loss of the link must not shrink the picture to nothing
  const [limits, setLimits] = useState(status);

  const image = canUse(status, Feature.image), voice = canUse(status, Feature.voice), files = canUse(status, Feature.file);

  const picked = (what: "image" | "file") => (ev: React.ChangeEvent<HTMLInputElement>) => {
    const f = ev.target.files?.[0];
    ev.target.value = ""; // the same file can be chosen again
    if (f) setDialog({ what, file: f });
  };
  const close = useCallback(() => setDialog(null), []);

  const open = dialog !== null;
  return (
    <>
      {(image || voice || files) &&
        <button type="button" className="mc5-tool" aria-label="Send photo, voice message or file"
          onClick={() => { setPeer(getPeer()); setLimits(status); setMenu(true); }}>
          <IonIcon icon={addCircleOutline} aria-hidden="true" />
        </button>}

      {/* click() inside the handler of the button: the web view opens the chooser only during a tap */}
      <IonActionSheet
        isOpen={menu}
        header="Send to one station"
        onDidDismiss={() => setMenu(false)}
        buttons={[
          ...(image ? [{ text: "Take photo", handler: () => { camera.current?.click(); } }, { text: "Picture", handler: () => { picture.current?.click(); } }] : []),
          ...(voice ? [{ text: "Voice message", handler: () => { setDialog({ what: "voice" }); } }] : []),
          ...(files ? [{ text: "File", handler: () => { file.current?.click(); } }] : []),
          { text: "Cancel", role: "cancel" },
        ]}
      />
      <input ref={camera} data-testid="pick-camera" type="file" accept="image/*" capture="environment" hidden onChange={picked("image")} />
      <input ref={picture} data-testid="pick-picture" type="file" accept="image/*" hidden onChange={picked("image")} />
      <input ref={file} data-testid="pick-file" type="file" hidden onChange={picked("file")} />

      <SendObjectDialog
        isOpen={open && dialog.what !== "voice"}
        what={open && dialog.what === "file" ? "file" : "image"}
        file={open && dialog.what !== "voice" ? dialog.file : null}
        peer={peer}
        limitBytes={open && dialog.what === "file" ? limits.fileLimit : limits.imageLimit}
        favCallsigns={favCallsigns}
        onSend={onSend}
        onClose={close}
      />
      <VoiceDialog isOpen={open && dialog.what === "voice"} peer={peer} limitBytes={limits.voiceLimit} favCallsigns={favCallsigns} onSend={onSend} onClose={close} />
    </>
  );
};
