import React, { useEffect, useRef, useState } from "react";
import { IonButton, IonButtons, IonContent, IonHeader, IonModal, IonTitle, IonToolbar } from "@ionic/react";
import { KEY_FILE_MAX_BYTES, passwordProblem, readKeyFileHead } from "../../mc5/keyFile";
import { keyErrorText } from "../../mc5/keyErrorText";
import { shownName } from "../../mc5/shareObject";
import type { KeyActions } from "./KeysContent";
import { REPLACE_WARNING } from "./OwnKeyCard";
import { Fingerprint, dateText } from "./KeyParts";
import "./KeysContent.css";

export interface KeyFileDialogProps {
  mode: "export" | "import" | null;
  file: File | null;
  hasOwn: boolean;
  nodeCall: string;
  actions: Pick<KeyActions, "exportKey" | "importKey">;
  onClose: () => void;
}

interface Head { call: string; created: number; fingerprint: string }
type Loaded = { text: string; head: Head } | { error: string } | null;

// another SSID of the same station is the normal case: the key moves from one device to the next
const base = (call: string): string => call.toUpperCase().split("-")[0];
const otherStation = (call: string, nodeCall: string): boolean => nodeCall !== "" && base(call) !== base(nodeCall);

function readText(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(typeof r.result === "string" ? r.result : "");
    r.onerror = () => reject(new Error("read"));
    r.readAsText(file);
  });
}

export const KeyFileDialog: React.FC<KeyFileDialogProps> = ({ mode, file, hasOwn, nodeCall, actions, onClose }) => {
  const [password, setPassword] = useState("");
  const [again, setAgain] = useState("");
  const [show, setShow] = useState(false);
  const [replace, setReplace] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const [loaded, setLoaded] = useState<Loaded>(null);
  const epoch = useRef(0); // changes when the dialog closes or opens anew: older answers are dropped
  const lock = useRef(false);

  // everything starts clean when the dialog opens or closes: passwords never outlive it
  useEffect(() => {
    epoch.current += 1;
    lock.current = false;
    setPassword(""); setAgain(""); setShow(false); setReplace(false); setBusy(false); setError(null); setDone(null); setLoaded(null);
    return () => { epoch.current += 1; };
  }, [mode, file]);

  // the file is read only after its size was checked
  useEffect(() => {
    if (mode !== "import" || file === null) return undefined;
    if (file.size > KEY_FILE_MAX_BYTES) { setLoaded({ error: "This is too big for a key file." }); return undefined; }
    let cancelled = false;
    readText(file).then(
      (text) => {
        if (cancelled) return;
        try { setLoaded({ text, head: readKeyFileHead(text) }); } catch (e) { setLoaded({ error: keyErrorText(e) }); }
      },
      () => { if (!cancelled) setLoaded({ error: "The file could not be read." }); },
    );
    return () => { cancelled = true; };
  }, [mode, file]);

  const close = (): void => { if (!lock.current) onClose(); };
  const problem = passwordProblem(password);
  const exportOk = mode === "export" && problem === null && password === again;
  const head = loaded !== null && "head" in loaded ? loaded : null;
  const importOk = mode === "import" && head !== null && password !== "" && (!hasOwn || replace);

  const submit = (): void => {
    if (lock.current || (!exportOk && !importOk)) return;
    const mine = epoch.current;
    const pw = password;
    lock.current = true;
    setBusy(true); setError(null);
    const job = mode === "export"
      ? actions.exportKey(pw).then((saved) => (saved ? "The key file is ready. Keep it and the password safe." : null))
      : actions.importKey(head?.text ?? "", pw, replace).then((r) => (r === "same" ? "This key is already on this phone." : "The key was imported."));
    job.then(
      (ok) => {
        if (epoch.current !== mine) return;
        if (ok === null) setError("The key file was not saved. Export it again and choose where to keep it.");
        else setDone(ok);
      },
      (e: unknown) => { if (epoch.current === mine) setError(keyErrorText(e)); },
    ).finally(() => {
      if (epoch.current !== mine) return;
      lock.current = false;
      setBusy(false); setPassword(""); setAgain("");
    });
  };

  const title = mode === "export" ? "Export key file" : "Import key file";
  const type = show ? "text" : "password";
  const auto = mode === "export" ? "new-password" : "off";
  return (
    <IonModal isOpen={mode !== null} canDismiss={!busy} className="key-file-dialog" onDidDismiss={() => { if (!lock.current) onClose(); }}>
      <IonHeader>
        <IonToolbar>
          <IonTitle>{title}</IonTitle>
          <IonButtons slot="end"><IonButton disabled={busy} onClick={close}>Close</IonButton></IonButtons>
        </IonToolbar>
      </IonHeader>
      <IonContent>
        <div className="kc-dialog" onKeyDown={(e) => { if (e.key === "Escape") close(); }}>
          {done !== null ? (
            <p className="kc-status" role="status">{done}</p>
          ) : (
            <form onSubmit={(e) => { e.preventDefault(); submit(); }}>
              {mode === "export" && (
                <p className="kc-note">Whoever has this file and the password can sign in your name. Without the password the file is worthless, it cannot be reset.</p>
              )}
              {mode === "import" && loaded !== null && "error" in loaded && <p className="kc-error" role="alert">{loaded.error}</p>}
              {mode === "import" && loaded === null && <p>Reading the file...</p>}
              {head !== null && (
                <div className="kc-head">
                  <p className="kc-call">{shownName(head.head.call)}</p>
                  <Fingerprint value={head.head.fingerprint} large />
                  <p className="kc-small">Created {dateText(head.head.created)}</p>
                  <p className="kc-small">These data are checked only with the password.</p>
                  {otherStation(head.head.call, nodeCall) && (
                    <p className="kc-note">This key is for {shownName(head.head.call)}, your node is {shownName(nodeCall)}. After the import this phone signs with it under the callsign of your node.</p>
                  )}
                </div>
              )}
              {(mode === "export" || head !== null) && (
                <>
                  <label className="kc-label" htmlFor="kf-pw">Password</label>
                  <input id="kf-pw" className="kc-input" type={type} autoComplete={auto} autoCapitalize="off" spellCheck={false} value={password} disabled={busy}
                    onChange={(e) => setPassword(e.target.value)} />
                  {mode === "export" && (
                    <>
                      <label className="kc-label" htmlFor="kf-pw2">Password again</label>
                      <input id="kf-pw2" className="kc-input" type={type} autoComplete={auto} autoCapitalize="off" spellCheck={false} value={again} disabled={busy}
                        onChange={(e) => setAgain(e.target.value)} />
                      {password !== "" && problem !== null && <p className="kc-error" role="alert">{keyErrorText({ reason: problem })}</p>}
                      {problem === null && again !== "" && again !== password && <p className="kc-error" role="alert">The two passwords are not the same.</p>}
                    </>
                  )}
                  <label className="kc-check"><input type="checkbox" checked={show} onChange={(e) => setShow(e.target.checked)} /> Show password</label>
                  {mode === "import" && hasOwn && (
                    <>
                      <label className="kc-check"><input type="checkbox" checked={replace} disabled={busy} onChange={(e) => setReplace(e.target.checked)} /> Replace my present key</label>
                      <p className="kc-note">{REPLACE_WARNING}</p>
                    </>
                  )}
                </>
              )}
              {error && <p className="kc-error" role="alert">{error}</p>}
              {(mode === "export" || head !== null) && (
                <div className="kc-buttons">
                  <button type="submit" className="kc-button kc-primary" disabled={busy || !(exportOk || importOk)}>{title}</button>
                </div>
              )}
            </form>
          )}
        </div>
      </IonContent>
    </IonModal>
  );
};
