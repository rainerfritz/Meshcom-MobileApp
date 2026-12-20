// Voice recording state machine: capture -> Codec2 encode -> decoded preview. Plain class, no React.
import { type Capture, CaptureError, type CaptureProblem, captureSupport, startCapture } from './capture'
import { CODEC2_FRAME_BYTES, CODEC2_FRAME_SAMPLES, type Codec2, loadCodec2 } from './codec2'
import { stopPlayback } from './player'

export type VoiceState = 'idle' | 'starting' | 'recording' | 'encoding' | 'ready' | 'failed'
export type VoiceProblem =
  | 'no_permission'
  | 'no_microphone'
  | 'busy'
  | 'not_supported'
  | 'interrupted'
  | 'silent'
  | 'too_short'
  | 'encode_failed'

export interface VoiceResult {
  data: Uint8Array
  pcm: Int16Array
  durationMs: number
}

export interface VoiceSnapshot {
  state: VoiceState
  /** 0..1 */
  level: number
  elapsedMs: number
  limitMs: number
  /** Set on `failed`, and on `ready` when an interruption cut the recording short. */
  problem: VoiceProblem | null
  result: VoiceResult | null
}

export interface RecorderDeps {
  startCapture: typeof startCapture
  captureSupport: typeof captureSupport
  loadCodec: () => Promise<Codec2>
  stopPlayback: () => void
}

const defaultDeps: RecorderDeps = {
  startCapture,
  captureSupport,
  loadCodec: loadCodec2,
  stopPlayback,
}

const FRAME_MS = (CODEC2_FRAME_SAMPLES / 8000) * 1000
const MAX_FRAMES = 1500 // 9000 bytes = 60 s
const MIN_SAMPLES = 0.3 * 8000

const PROBLEMS: Record<CaptureProblem, VoiceProblem> = {
  denied: 'no_permission',
  no_microphone: 'no_microphone',
  busy: 'busy', // another recording of ours, or another app, holds the microphone
  hidden: 'interrupted', // the page went away while the permission was open
  insecure: 'not_supported',
  unsupported: 'not_supported',
  failed: 'not_supported',
}

/** Whole frames within the node's limit, at most 60 s. */
export function limitFrames(limitBytes: number): number {
  if (!Number.isFinite(limitBytes)) return 0
  return Math.max(0, Math.min(MAX_FRAMES, Math.floor(limitBytes / CODEC2_FRAME_BYTES)))
}

export class VoiceRecorder {
  private snap: VoiceSnapshot
  private readonly listeners = new Set<() => void>()
  private frames: number
  private capture: Capture | null = null
  private abort: AbortController | null = null
  private generation = 0
  private cut = false

  constructor(
    limitBytes: number,
    private readonly deps: RecorderDeps = defaultDeps,
  ) {
    this.frames = limitFrames(limitBytes)
    this.snap = this.fresh('idle')
  }

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  readonly getSnapshot = (): VoiceSnapshot => this.snap

  /** Takes effect with the next recording. */
  setLimit(limitBytes: number): void {
    const frames = limitFrames(limitBytes)
    if (frames === this.frames) return
    this.frames = frames
    // A recording keeps the limit it started with, also while it is encoded.
    const { state } = this.snap
    if (state !== 'starting' && state !== 'recording' && state !== 'encoding') {
      this.set({ limitMs: frames * FRAME_MS })
    }
  }

  /** Call directly in the tap handler: nothing is awaited before the audio context exists. */
  async start(): Promise<void> {
    const { state } = this.snap
    if (state === 'starting' || state === 'recording' || state === 'encoding') return
    this.reset()
    const gen = this.generation
    const frames = this.frames // frozen for this recording: setLimit() may change it meanwhile
    if (frames < 1) {
      this.fail('not_supported')
      return
    }
    const support = this.deps.captureSupport()
    if (support) {
      this.fail(PROBLEMS[support])
      return
    }
    this.deps.stopPlayback() // iOS can refuse the microphone while a playback holds the session
    this.set({ state: 'starting' })
    const abort = new AbortController()
    this.abort = abort
    this.listen()
    try {
      const handle = await this.deps.startCapture({
        maxSeconds: (frames * FRAME_MS) / 1000,
        onLevel: (l) => {
          if (gen === this.generation) this.set({ level: l })
        },
        onTime: (s) => {
          if (gen === this.generation) this.set({ elapsedMs: s * 1000 })
        },
        onEnd: (pcm, why) => {
          void this.finish(pcm, why, gen, frames)
        },
        signal: abort.signal,
      })
      if (gen !== this.generation) {
        handle.cancel()
        return
      }
      this.capture = handle
      this.set({ state: 'recording' })
    } catch (err) {
      if (gen !== this.generation) return
      this.unlisten()
      this.fail(err instanceof CaptureError ? PROBLEMS[err.problem] : 'not_supported')
    }
  }

  /** Ends the recording and keeps it; while the microphone is still starting, drops the attempt. */
  stop(): void {
    const { state } = this.snap
    if (state === 'recording') this.capture?.stop()
    else if (state === 'starting') this.reset()
  }

  /** Back to idle: releases the microphone and drops the recording. */
  reset(): void {
    this.generation++
    this.abort?.abort()
    this.abort = null
    this.capture?.cancel()
    this.capture = null
    this.unlisten()
    this.cut = false
    this.snap = this.fresh('idle')
    this.emit()
  }

  dispose(): void {
    this.reset()
  }

  private fresh(state: VoiceState): VoiceSnapshot {
    return {
      state,
      level: 0,
      elapsedMs: 0,
      limitMs: this.frames * FRAME_MS,
      problem: null,
      result: null,
    }
  }

  private set(patch: Partial<VoiceSnapshot>): void {
    this.snap = { ...this.snap, ...patch }
    this.emit()
  }

  private emit(): void {
    for (const l of [...this.listeners]) l()
  }

  private fail(problem: VoiceProblem): void {
    this.snap = { ...this.fresh('failed'), problem }
    this.emit()
  }

  // Page hidden or app paused: the recording ends and keeps what is there.
  private readonly onAway = (): void => {
    this.cut = true
    if (this.snap.state === 'recording') {
      this.capture?.stop()
    } else if (this.snap.state === 'starting') {
      this.generation++
      this.abort?.abort()
      this.abort = null
      this.unlisten()
      this.fail('interrupted')
    }
  }
  private readonly onHidden = (): void => {
    if (document.visibilityState === 'hidden') this.onAway()
  }
  // Android: the permission dialog pauses the activity, and Capacitor fires "pause" on document.
  // That is no reason to give up while the question is open; a page that is really hidden after
  // the answer is caught by visibilitychange, pagehide and the check in startCapture.
  private readonly onPause = (): void => {
    if (this.snap.state !== 'starting') this.onAway()
  }

  private listen(): void {
    this.cut = false
    document.addEventListener('visibilitychange', this.onHidden)
    document.addEventListener('pause', this.onPause)
    window.addEventListener('pagehide', this.onAway)
  }

  private unlisten(): void {
    document.removeEventListener('visibilitychange', this.onHidden)
    document.removeEventListener('pause', this.onPause)
    window.removeEventListener('pagehide', this.onAway)
  }

  private async finish(
    pcm: Int16Array,
    why: 'stopped' | 'limit' | 'interrupted',
    gen: number,
    maxFrames: number,
  ): Promise<void> {
    this.capture = null
    this.unlisten()
    if (gen !== this.generation) return
    const interrupted = why === 'interrupted' || this.cut
    if (pcm.length < MIN_SAMPLES) {
      this.fail(interrupted ? 'interrupted' : 'too_short')
      return
    }
    if (pcm.every((v) => v === 0)) {
      this.fail('silent') // a muted or dead microphone delivers zeros
      return
    }
    this.set({ state: 'encoding', level: 0 })
    try {
      const frames = Math.min(Math.ceil(pcm.length / CODEC2_FRAME_SAMPLES), maxFrames)
      const padded = new Int16Array(frames * CODEC2_FRAME_SAMPLES)
      padded.set(pcm.subarray(0, padded.length))
      const codec = await this.deps.loadCodec()
      const data = await codec.encode(padded)
      const decoded = await codec.decode(data)
      if (gen !== this.generation) return
      this.set({
        state: 'ready',
        problem: interrupted ? 'interrupted' : null,
        result: { data, pcm: decoded, durationMs: frames * FRAME_MS },
      })
    } catch {
      if (gen === this.generation) this.fail('encode_failed')
    }
  }
}
