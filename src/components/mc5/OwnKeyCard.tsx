import React, { useState } from "react";
import type { KeysView } from "../../mc5/keyService";
import { shownName } from "../../mc5/shareObject";
import type { KeyActions } from "./KeysContent";
import { Feedback, Fingerprint, Question, dateText, useArea } from "./KeyParts";

export const REPLACE_WARNING = "The old key is declared invalid by radio. Stations that confirmed it must compare the new fingerprint.";

/** "again in 35 min": rounded up so that it never promises too early; `now` may be half a minute old. */
export function againText(nextSendAt: number, now: number): string {
  const min = Math.min(60, Math.max(1, Math.ceil((nextSendAt - now) / 60000)));
  return `again in ${min} min`;
}

interface Props {
  view: KeysView; canSign: boolean; now: number;
  actions: Pick<KeyActions, "retryStore" | "createOwn" | "replaceOwn" | "sendOwn">;
  onExport: () => void; onImport: () => void;
}

export const OwnKeyCard: React.FC<Props> = ({ view, canSign, now, actions, onExport, onImport }) => {
  const area = useArea();
  const [asking, setAsking] = useState(false);
  const { own } = view;
  const waiting = view.nextSendAt !== null && view.nextSendAt > now;
  const elsewhere = own === null ? [] : view.oldValidAt.filter(c => c !== own.call);
  const sendOff = !canSign || waiting || own?.revoked === true;

  if (!view.ready) return <section className="kc-section" aria-label="My key"><h2>My key</h2><p>Loading keys...</p></section>;
  if (!view.storeOk) {
    return (
      <section className="kc-section" aria-label="My key">
        <h2>My key</h2>
        <p className="kc-error">The safe place for the private key cannot be read at the moment. Without it there is no signature. A key that is already there was not changed.</p>
        <div className="kc-buttons"><button type="button" className="kc-button" disabled={area.busy} onClick={() => { void area.run(() => actions.retryStore()); }}>Try again</button></div>
        <Feedback area={area} />
      </section>
    );
  }
  const importBtn = <button type="button" className="kc-button" disabled={area.busy} onClick={onImport}>Import key file</button>;
  return (
    <section className="kc-section" aria-label="My key">
      <h2>My key</h2>
      {own === null ? (
        <>
          <p>Receivers can check that a message comes from you. They must compare your fingerprint once.</p>
          <div className="kc-buttons">
            <button type="button" className="kc-button kc-primary" disabled={area.busy} onClick={() => { void area.run(async () => { await actions.createOwn(); return "Key created."; }); }}>Create key</button>
            {importBtn}
          </div>
        </>
      ) : (
        <>
          <Fingerprint value={own.fingerprint} large />
          <p className="kc-small">Created {dateText(own.created)}</p>
          {own.revoked && <p className="kc-error">This key was declared invalid by radio, from another device with the same key. Make a new key.</p>}
          {view.oldValidAt.includes(own.call) && <p className="kc-error">Your old key is not declared invalid yet. Send by radio once more.</p>}
          {view.unsent && !own.revoked && !view.oldValidAt.includes(own.call) && <p className="kc-note">The stations around you do not know this key yet. Send it by radio.</p>}
          {elsewhere.length > 0 && <p className="kc-note">Your old key is not declared invalid yet for {elsewhere.map(shownName).join(", ")}. Connect to the node with this callsign and send by radio there.</p>}
          <div className="kc-buttons">
            <button type="button" className="kc-button kc-primary" disabled={area.busy || sendOff} onClick={() => { void area.run(async () => { await actions.sendOwn(); return "Key sent by radio."; }); }}>Send my key by radio</button>
          </div>
          {!canSign && <p className="kc-small">The node is not ready for MeshCom 5 signatures.</p>}
          {canSign && waiting && view.nextSendAt !== null && <p className="kc-small">You can send it {againText(view.nextSendAt, now)}.</p>}
          <div className="kc-buttons">
            <button type="button" className="kc-button" disabled={area.busy || own.revoked} onClick={onExport}>Export key file</button>
            {importBtn}
            <button type="button" className="kc-button" disabled={area.busy} onClick={() => setAsking(true)}>New key</button>
          </div>
          {asking && (
            <Question title="Make a new key?" confirm="Make new key" busy={area.busy} onCancel={() => setAsking(false)}
              onConfirm={() => { void area.run(async () => { const sent = await actions.replaceOwn(); setAsking(false); return sent ? "New key made and sent." : "New key made. It was not sent by radio yet."; }); }}>
              <p>{REPLACE_WARNING}</p>
            </Question>
          )}
        </>
      )}
      <Feedback area={area} />
    </section>
  );
};
