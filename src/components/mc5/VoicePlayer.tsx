import { useCallback, useEffect, useRef, useState } from "react";
import { decodeVoice, playPcm8k, type Playback } from "../../audio/player";
import { CODEC2_FRAME_BYTES } from "../../audio/codec2";
import { Format } from "../../mc5/types";
import "./VoicePlayer.css";

const FRAME_MS = 40;
const CANNOT_PLAY = "This voice message cannot be played.";

/** "0:07" */
export const clock = (seconds: number): string => {
  const s = Math.max(0, Math.floor(seconds));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
};

type Phase = "idle" | "loading" | "playing" | "error";

interface ViewProps { getPcm: () => Promise<Int16Array>; durationMs: number }

/** Shared look and behaviour: getPcm is called synchronously in the tap (iOS needs playPcm8k inside the gesture). */
const PlayerView: React.FC<ViewProps> = ({ getPcm, durationMs }) => {
  const [phase, setPhase] = useState<Phase>("idle");
  const [time, setTime] = useState(0);
  const mounted = useRef(true);
  const busy = useRef(false); // set synchronously: a second tap must not start a second playback
  const playback = useRef<Playback | null>(null);
  const run = useRef(0);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      run.current++;
      playback.current?.stop();
      playback.current = null;
    };
  }, []);

  const onTap = useCallback(() => {
    if (phase === "playing") {
      playback.current?.stop();
      return;
    }
    if (busy.current) return;
    busy.current = true;
    const mine = ++run.current;
    const live = (): boolean => mounted.current && run.current === mine;
    setPhase("loading");
    setTime(0);
    let pcm: Promise<Int16Array>;
    try {
      pcm = getPcm();
    } catch (err) {
      pcm = Promise.reject(err instanceof Error ? err : new Error("load failed"));
    }
    playPcm8k(pcm, {
      onTime: (t) => { if (live()) setTime(t); },
      onEnd: () => {
        if (!live()) return;
        busy.current = false;
        playback.current = null;
        setPhase("idle");
        setTime(0);
      },
    }).then((pb) => {
      if (!live()) { pb.stop(); return; }
      playback.current = pb;
      setPhase((p) => (p === "loading" ? "playing" : p));
    }, () => {
      if (!live()) return;
      busy.current = false;
      setPhase("error");
    });
  }, [phase, getPcm]);

  const total = durationMs / 1000;
  const pct = total > 0 ? Math.min(100, (time / total) * 100) : 0;
  const playing = phase === "playing";
  return (
    <div className="vp">
      <div className="vp-row">
        <button type="button" className="vp-btn" onClick={onTap} aria-label={playing ? "Stop" : "Play voice message"} aria-busy={phase === "loading"}>
          {playing ? (
            <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true"><rect x="6" y="6" width="12" height="12" fill="currentColor" /></svg>
          ) : (
            <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true"><path d="M8 5v14l11-7z" fill="currentColor" /></svg>
          )}
        </button>
        <div className="vp-mid">
          <div className="vp-bar" role="progressbar" aria-label="Playback position" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(pct)}>
            <div className="vp-fill" style={{ width: `${pct}%` }} />
          </div>
          <div className="vp-time">{clock(time)} / {clock(Math.round(total))}</div>
        </div>
      </div>
      <div aria-live="polite" className="vp-msg">{phase === "error" ? CANNOT_PLAY : ""}</div>
    </div>
  );
};

export const PcmPlayer: React.FC<{ pcm: Int16Array; durationMs: number }> = ({ pcm, durationMs }) => {
  const getPcm = useCallback(() => Promise.resolve(pcm), [pcm]);
  return <PlayerView getPcm={getPcm} durationMs={durationMs} />;
};

export const VoicePlayer: React.FC<{ load: () => Promise<Uint8Array | null>; sizeBytes: number; format: number }> = ({ load, sizeBytes, format }) => {
  const getPcm = useCallback(
    () =>
      new Promise<Uint8Array | null>((res) => res(load())).then((bytes) => {
        if (!bytes) throw new Error("no data");
        return decodeVoice(bytes);
      }),
    [load],
  );
  if (format !== Format.codec2_1200) {
    return <div className="vp"><div className="vp-msg" aria-live="polite">This voice format is not supported.</div></div>;
  }
  if (sizeBytes <= 0 || sizeBytes % CODEC2_FRAME_BYTES !== 0) {
    return <div className="vp"><div className="vp-msg" aria-live="polite">{CANNOT_PLAY}</div></div>;
  }
  return <PlayerView getPcm={getPcm} durationMs={(sizeBytes / CODEC2_FRAME_BYTES) * FRAME_MS} />;
};
