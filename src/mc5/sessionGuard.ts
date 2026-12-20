// Small helpers of the session: a time limit for calls to the outside, and calls that must never throw.
import type { LogLevel } from "./sessionTypes";

export const CALL_LIMIT_MS = 10_000;

export class TimeoutError extends Error {
  constructor() {
    super("call took too long");
    this.name = "Timeout";
  }
}

/** The call, or a TimeoutError after `ms`. A result that comes later is thrown away. */
export function guarded<T>(fn: () => Promise<T>, ms = CALL_LIMIT_MS): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new TimeoutError()), ms);
    let p: Promise<T>;
    try {
      p = fn();
    } catch (e) {
      clearTimeout(timer);
      reject(e);
      return;
    }
    p.then(
      (v) => { clearTimeout(timer); resolve(v); },
      (e: unknown) => { clearTimeout(timer); reject(e); },
    );
  });
}

/** Only the kind of an error is logged: its message may hold a name or a text from the radio. */
export function reasonOf(e: unknown): string {
  return e instanceof Error ? e.name : "error";
}

export type Log = (level: LogLevel, msg: string) => void;

/** Runs a callback of the outside (event, hook); a throw or a rejection is logged and goes no further. */
export function safe(log: Log, what: string, fn: () => unknown): void {
  try {
    const r = fn();
    if (r instanceof Promise) r.catch((e: unknown) => log(4, `${what} failed: ${reasonOf(e)}`));
  } catch (e) {
    log(4, `${what} failed: ${reasonOf(e)}`);
  }
}
