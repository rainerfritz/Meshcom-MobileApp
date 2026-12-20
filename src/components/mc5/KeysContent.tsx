import React, { useRef, useState } from "react";
import type { KeysView } from "../../mc5/keyService";
import { HeardKeys } from "./HeardKeys";
import { KeyFileDialog } from "./KeyFileDialog";
import { OwnKeyCard } from "./OwnKeyCard";
import "./KeysContent.css";

export interface KeyActions {
  retryStore(): Promise<void>; createOwn(): Promise<void>; replaceOwn(): Promise<boolean>; sendOwn(): Promise<void>;
  exportKey(password: string): Promise<boolean>; // writes the file and opens the share sheet; false: closed without saving
  importKey(text: string, password: string, replace: boolean): Promise<"same" | "stored">;
  confirm(call: string, fingerprint: string): Promise<void>; unconfirm(call: string): Promise<void>; remove(call: string, fingerprint: string): Promise<void>;
}

export interface KeysContentProps { view: KeysView; canSign: boolean; focusCall: string | null; now: number; actions: KeyActions; nodeCall?: string }

export const KeysContent: React.FC<KeysContentProps> = ({ view, canSign, focusCall, now, actions, nodeCall }) => {
  const [mode, setMode] = useState<"export" | "import" | null>(null);
  const [file, setFile] = useState<File | null>(null);
  const picker = useRef<HTMLInputElement>(null);
  const call = nodeCall ?? view.own?.call ?? "";
  return (
    <div className="keys-content">
      <OwnKeyCard view={view} canSign={canSign} now={now} actions={actions}
        onExport={() => { setFile(null); setMode("export"); }} onImport={() => picker.current?.click()} />
      <input ref={picker} type="file" className="kc-file" tabIndex={-1} aria-hidden="true"
        onChange={(e) => {
          const f = e.target.files?.[0] ?? null;
          e.target.value = "";
          if (f) { setFile(f); setMode("import"); }
        }} />
      {view.ready && <HeardKeys known={view.known} focusCall={focusCall} actions={actions} />}
      <KeyFileDialog mode={mode} file={file} hasOwn={view.own !== null} nodeCall={call} actions={actions}
        onClose={() => { setMode(null); setFile(null); }} />
    </div>
  );
};
