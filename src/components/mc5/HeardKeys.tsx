import React, { useEffect, useMemo, useRef, useState } from "react";
import type { KeyInfo } from "../../mc5/types";
import { shownName } from "../../mc5/shareObject";
import type { KeyActions } from "./KeysContent";
import { Feedback, Fingerprint, Question, dateText, useArea } from "./KeyParts";

export const SEARCH_FROM = 9; // a search field when there are more keys than 8
export const PAGE = 50;

const same = (a: KeyInfo, b: KeyInfo): boolean => a.call === b.call && a.fingerprint === b.fingerprint;
const stateText = (k: KeyInfo): string => (k.revoked ? "declared invalid" : k.confirmed ? "confirmed" : "heard only");

interface Props { known: KeyInfo[]; focusCall: string | null; actions: Pick<KeyActions, "confirm" | "unconfirm" | "remove"> }
type Ask = { kind: "confirm" | "remove"; key: KeyInfo };

export const HeardKeys: React.FC<Props> = ({ known, focusCall, actions }) => {
  const area = useArea();
  const [query, setQuery] = useState("");
  const [limit, setLimit] = useState(PAGE);
  const [ask, setAsk] = useState<Ask | null>(null);
  const [last, setLast] = useState<KeyInfo | null>(null); // the key of the last action: the answer stands next to it
  const focusRef = useRef<HTMLLIElement>(null);
  const focus = focusCall === null ? null : focusCall.toUpperCase();

  const groups = useMemo(() => {
    const q = query.trim().toUpperCase();
    const list = known.filter((k) => q === "" || k.call.toUpperCase().includes(q));
    // the asked callsign first, the rest as given
    const ordered = focus === null ? list : [...list.filter((k) => k.call.toUpperCase() === focus), ...list.filter((k) => k.call.toUpperCase() !== focus)];
    const shown = ordered.slice(0, limit);
    const map = new Map<string, KeyInfo[]>();
    for (const k of shown) map.set(k.call, [...(map.get(k.call) ?? []), k]);
    return { rows: [...map.entries()], total: ordered.length, shown: shown.length };
  }, [known, query, limit, focus]);

  const focusKnown = focus !== null && known.some((k) => k.call.toUpperCase() === focus);
  useEffect(() => { if (focusKnown) focusRef.current?.scrollIntoView?.({ block: "center" }); }, [focusKnown, focus]);

  const act = (key: KeyInfo, fn: () => Promise<void>, ok: string): void => {
    setLast(key);
    void area.run(async () => { await fn(); setAsk(null); return ok; });
  };
  const other = ask?.kind === "confirm" ? known.find((k) => k.call === ask.key.call && k.confirmed && !k.revoked && !same(k, ask.key)) : undefined;
  const mark = (c: string): boolean => focus !== null && c.toUpperCase() === focus;

  return (
    <section className="kc-section" aria-label="Keys of other stations">
      <h2>Keys of other stations</h2>
      {last !== null && !known.some((k) => same(k, last)) && <Feedback area={area} />}
      {focus !== null && !focusKnown && <p className="kc-note">No key of {shownName(focusCall ?? "")} was heard yet. Ask the station to send it.</p>}
      {known.length === 0 && <p>No keys of other stations were heard yet.</p>}
      {known.length >= SEARCH_FROM && (
        <>
          <label className="kc-label" htmlFor="kc-search">Search callsign</label>
          <input id="kc-search" className="kc-input" type="search" autoComplete="off" autoCapitalize="characters" value={query}
            onChange={(e) => { setQuery(e.target.value); setLimit(PAGE); }} />
        </>
      )}
      <ul className="kc-list">
        {groups.rows.map(([call, keys]) => (
          <li key={call} className={`kc-group${mark(call) ? " kc-focus" : ""}`} ref={mark(call) ? focusRef : undefined}>
            <h3 className="kc-call">{shownName(call)}{mark(call) && <span className="kc-small"> (asked for)</span>}</h3>
            <ul className="kc-keys">
              {keys.map((k) => (
                <li key={k.fingerprint} className="kc-key">
                  <Fingerprint value={k.fingerprint} />
                  <p className="kc-small">Created {dateText(k.created)}. <strong>{stateText(k)}</strong></p>
                  <div className="kc-buttons">
                    {!k.confirmed && !k.revoked && <button type="button" className="kc-button" disabled={area.busy} aria-label={`Confirm key ${k.fingerprint} of ${shownName(call)}`} onClick={() => { area.clear(); setAsk({ kind: "confirm", key: k }); }}>Confirm</button>}
                    {k.confirmed && <button type="button" className="kc-button" disabled={area.busy} aria-label={`Withdraw confirmation of ${shownName(call)}`} onClick={() => act(k, () => actions.unconfirm(k.call), "Confirmation withdrawn.")}>Withdraw</button>}
                    <button type="button" className="kc-button" disabled={area.busy} aria-label={`Remove key ${k.fingerprint} of ${shownName(call)}`} onClick={() => { area.clear(); setAsk({ kind: "remove", key: k }); }}>Remove</button>
                  </div>
                  {ask !== null && same(ask.key, k) && (
                    ask.kind === "confirm" ? (
                      <Question title={`Is this the key of ${shownName(call)}?`} confirm="They are the same" busy={area.busy} onCancel={() => setAsk(null)} onConfirm={() => act(k, () => actions.confirm(k.call, k.fingerprint), "Key confirmed.")}>
                        <p className="kc-call">{shownName(call)}</p>
                        <Fingerprint value={k.fingerprint} large />
                        <p>Compare these 16 characters with the station by telephone or in person, not over radio.</p>
                        {other && <p className="kc-note">This key takes the place of the key you confirmed before ({other.fingerprint}).</p>}
                      </Question>
                    ) : (
                      <Question title={`Remove this key of ${shownName(call)}?`} confirm="Remove" busy={area.busy} onCancel={() => setAsk(null)} onConfirm={() => act(k, () => actions.remove(k.call, k.fingerprint), "Key removed.")}>
                        <Fingerprint value={k.fingerprint} />
                        <p>The station can send it again. {k.confirmed ? "Your confirmation is lost." : k.revoked ? "Messages signed with it no longer show the warning." : ""}</p>
                      </Question>
                    )
                  )}
                  {last !== null && same(last, k) && <Feedback area={area} />}
                </li>
              ))}
            </ul>
          </li>
        ))}
      </ul>
      {groups.shown < groups.total && (
        <button type="button" className="kc-button" onClick={() => setLimit(limit + PAGE)}>Show more ({groups.total - groups.shown} left)</button>
      )}
      {query !== "" && groups.total === 0 && <p>No station matches.</p>}
    </section>
  );
};
