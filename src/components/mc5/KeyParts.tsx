import React, { useCallback, useEffect, useRef, useState } from "react";
import { keyErrorText } from "../../mc5/keyErrorText";

/** A fingerprint of 4 groups: wraps between the groups, readable aloud. */
export const Fingerprint: React.FC<{ value: string; large?: boolean }> = ({ value, large }) => (
  <span className={`kc-fp${large ? " kc-fp-large" : ""}`}>
    {value.split(" ").map((g, i) => <span key={i} className="kc-fp-group">{g}</span>)}
  </span>
);

export const dateText = (seconds: number): string => new Date(seconds * 1000).toISOString().slice(0, 10);

export interface Area {
  busy: boolean; error: string | null; status: string | null;
  /** Runs one action; a second call while it runs is ignored. The text it returns is the success message. */
  run(fn: () => Promise<string | void>): Promise<void>;
  clear(): void;
}

export function useArea(): Area {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  const lock = useRef(false);
  const live = useRef(true);
  useEffect(() => { live.current = true; return () => { live.current = false; }; }, []);
  const run = useCallback(async (fn: () => Promise<string | void>) => {
    if (lock.current) return;
    lock.current = true;
    setBusy(true); setError(null); setStatus(null);
    try {
      const ok = await fn();
      if (live.current) setStatus(ok ?? null);
    } catch (e) {
      if (live.current) setError(keyErrorText(e));
    } finally {
      lock.current = false;
      if (live.current) setBusy(false);
    }
  }, []);
  const clear = useCallback(() => { setError(null); setStatus(null); }, []);
  return { busy, error, status, run, clear };
}

export const Feedback: React.FC<{ area: Area }> = ({ area }) => (
  <>
    {area.error && <p className="kc-error" role="alert">{area.error}</p>}
    {area.status && <p className="kc-status" role="status">{area.status}</p>}
  </>
);

/** A question inside the page; the safe answer (cancel) has the focus. */
export const Question: React.FC<{ title: string; confirm: string; busy: boolean; onConfirm: () => void; onCancel: () => void; children: React.ReactNode }> = ({ title, confirm, busy, onConfirm, onCancel, children }) => {
  const cancel = useRef<HTMLButtonElement>(null);
  useEffect(() => { cancel.current?.focus(); }, []);
  return (
    <div className="kc-question" role="dialog" aria-label={title} onKeyDown={(e) => { if (e.key === "Escape" && !busy) onCancel(); }}>
      <p className="kc-question-title">{title}</p>
      {children}
      <div className="kc-buttons">
        <button type="button" className="kc-button" disabled={busy} onClick={onConfirm}>{confirm}</button>
        <button type="button" className="kc-button" ref={cancel} disabled={busy} onClick={onCancel}>Cancel</button>
      </div>
    </div>
  );
};
