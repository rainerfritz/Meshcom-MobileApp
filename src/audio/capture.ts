// Microphone capture: AudioWorklet blocks -> 8 kHz Int16 PCM. No UI, no codec.
import workletUrl from './capture.worklet.ts?worker&url'
import { createResampler } from './resample'

export type CaptureProblem =
  'insecure' | 'unsupported' | 'denied' | 'no_microphone' | 'busy' | 'hidden' | 'failed'

export class CaptureError extends Error {
  readonly problem: CaptureProblem
  constructor(problem: CaptureProblem, message?: string) {
    super(message ?? problem)
    this.name = 'CaptureError'
    this.problem = problem
  }
}

export interface CaptureOptions {
  maxSeconds: number
  onLevel?(level: number): void
  onTime?(seconds: number): void
  onEnd(pcm: Int16Array, why: 'stopped' | 'limit' | 'interrupted'): void
  /** Aborts while the permission question is still open (no handle exists yet). */
  signal?: AbortSignal
}

export interface Capture {
  stop(): void
  cancel(): void
}

const UI_HZ = 15
const MUTE_GRACE_MS = 2000
const FLUSH_WAIT_MS = 200

const NO_BLOCK_MS = 3000 // no audio block for this long: the context is stuck
const HARD_EXTRA_MS = 3000 // hard stop at maxSeconds plus this, whatever the sample count says

// The call that holds the microphone; only that call may free it.
let slot: symbol | null = null

/** True while a capture holds the microphone (also while its permission question is open). */
export function captureActive(): boolean {
  return slot !== null
}

const noop = (): undefined => undefined
function stopTracks(s: MediaStream): void {
  s.getTracks().forEach((t) => {
    t.stop()
  })
}

export function captureSupport(): CaptureProblem | null {
  if (!window.isSecureContext) return 'insecure'
  if (
    // Older browsers lack `mediaDevices`, although the DOM types say it is always there.
    typeof (navigator.mediaDevices as MediaDevices | undefined)?.getUserMedia !== 'function' ||
    typeof AudioContext === 'undefined' ||
    !('audioWorklet' in AudioContext.prototype)
  ) {
    return 'unsupported'
  }
  return null
}

function problemOf(err: unknown): CaptureProblem {
  const name = err instanceof Error ? err.name : ''
  if (name === 'NotAllowedError' || name === 'SecurityError') return 'denied'
  if (name === 'NotFoundError' || name === 'OverconstrainedError') return 'no_microphone'
  if (name === 'NotReadableError' || name === 'AbortError') return 'busy'
  return 'failed'
}

export function startCapture(options: CaptureOptions): Promise<Capture> {
  if (slot) return Promise.reject(new CaptureError('busy'))
  const support = captureSupport()
  if (support) return Promise.reject(new CaptureError(support))
  if (options.signal?.aborted) return Promise.reject(new CaptureError('failed', 'aborted'))
  const mine = Symbol('capture')
  slot = mine
  const freeSlot = (): void => {
    if (slot === mine) slot = null
  }

  let context: AudioContext
  try {
    // Same tick as the user's tap: iOS Safari only allows resume() here.
    context = new AudioContext()
    void context.resume().catch(noop)
  } catch (err) {
    freeSlot()
    return Promise.reject(new CaptureError('failed', String(err)))
  }
  const ctx = context
  const gum = navigator.mediaDevices.getUserMedia({
    audio: {
      channelCount: 1,
      echoCancellation: false,
      noiseSuppression: true,
      autoGainControl: true,
    },
  })
  const module = ctx.audioWorklet.addModule(workletUrl)
  const closeContext = (): void => {
    void ctx.close().catch(noop)
  }
  // The permission may be answered after this call is over: stop that stream when it comes.
  const dropLate = (): void => {
    void gum.then(stopTracks, noop)
  }

  return new Promise<Capture>((resolve, reject) => {
    let settled = false
    const onStartAbort = (): void => {
      if (settled) return
      settled = true
      dropLate()
      closeContext()
      freeSlot()
      reject(new CaptureError('failed', 'aborted'))
    }
    options.signal?.addEventListener('abort', onStartAbort, { once: true })

    Promise.all([gum, module]).then(
      ([stream]) => {
        if (settled) return // aborted meanwhile; dropLate owns the stream
        settled = true
        options.signal?.removeEventListener('abort', onStartAbort)
        const release = (): void => {
          stopTracks(stream)
          closeContext()
          freeSlot()
        }
        if (document.visibilityState === 'hidden') {
          release()
          reject(new CaptureError('hidden', 'page hidden'))
          return
        }
        try {
          // Some browsers leave the context suspended (iOS: interrupted by the permission
          // prompt) until the microphone is allowed.
          if (ctx.state === 'suspended' || (ctx.state as string) === 'interrupted') {
            void ctx.resume().catch(noop)
          }
          resolve(run(ctx, stream, options, release))
        } catch (err) {
          release()
          reject(new CaptureError('failed', err instanceof Error ? err.message : undefined))
        }
      },
      (err: unknown) => {
        dropLate()
        if (settled) return
        settled = true
        options.signal?.removeEventListener('abort', onStartAbort)
        closeContext()
        freeSlot()
        reject(new CaptureError(problemOf(err), err instanceof Error ? err.message : undefined))
      },
    )
  })
}

function run(
  ctx: AudioContext,
  stream: MediaStream,
  options: CaptureOptions,
  release: () => void,
): Capture {
  const rate = ctx.sampleRate
  const maxIn = Math.ceil(options.maxSeconds * rate)
  const maxOut = Math.floor(options.maxSeconds * 8000)
  const uiEvery = rate / UI_HZ
  const resampler = createResampler(rate)
  const chunks: Int16Array[] = [] // 8 kHz only; the device-rate audio is not kept
  let total = 0 // samples at the device rate
  let sinceUi = Infinity
  let done = false
  let stopping = false
  let flushTimer: ReturnType<typeof setTimeout> | undefined
  let muteTimer: ReturnType<typeof setTimeout> | undefined
  let blockTimer: ReturnType<typeof setTimeout> | undefined
  const timers: { hard?: ReturnType<typeof setTimeout>; start?: ReturnType<typeof setTimeout> } = {}

  const source = ctx.createMediaStreamSource(stream)
  const node = new AudioWorkletNode(ctx, 'mc5-capture', {
    numberOfInputs: 1,
    numberOfOutputs: 1,
    outputChannelCount: [1],
  })
  source.connect(node)
  node.connect(ctx.destination)
  const tracks = stream.getTracks()

  const finish = (why: 'stopped' | 'limit' | 'interrupted' | 'cancel'): void => {
    if (done) return
    done = true
    clearTimeout(flushTimer)
    clearTimeout(muteTimer)
    clearTimeout(blockTimer)
    clearTimeout(timers.hard)
    clearTimeout(timers.start)
    document.removeEventListener('visibilitychange', onVisibility)
    ctx.removeEventListener('statechange', onState)
    options.signal?.removeEventListener('abort', onAbort)
    for (const t of tracks) {
      t.removeEventListener('ended', onEnded)
      t.removeEventListener('mute', onMute)
      t.removeEventListener('unmute', onUnmute)
    }
    node.port.onmessage = null
    source.disconnect()
    node.disconnect()
    release()
    if (why === 'cancel') return
    chunks.push(resampler.flush())
    const pcm = new Int16Array(chunks.reduce((n, c) => n + c.length, 0))
    let at = 0
    for (const c of chunks) {
      pcm.set(c, at)
      at += c.length
    }
    options.onEnd(pcm.length > maxOut ? pcm.slice(0, maxOut) : pcm, why)
  }
  const interrupt = (): void => {
    finish('interrupted')
  }
  // Nothing arrives from a stuck context, so time has to end it.
  const armBlockTimer = (): void => {
    clearTimeout(blockTimer)
    blockTimer = setTimeout(interrupt, NO_BLOCK_MS)
  }
  function onVisibility(): void {
    if (document.visibilityState === 'hidden') interrupt()
  }
  function onState(): void {
    const state = ctx.state as string
    // Once there is audio, a pause would leave a hole that nobody hears: end and keep what is there.
    if (state === 'closed' || (total > 0 && state !== 'running')) interrupt()
    // The permission prompt can interrupt the context. Ask it to run again; NO_BLOCK_MS is the
    // grace period, and the recording ends then when no block has come.
    else if (state === 'interrupted') void ctx.resume().catch(noop)
  }
  function onEnded(): void {
    interrupt()
  }
  function onMute(): void {
    clearTimeout(muteTimer)
    muteTimer = setTimeout(interrupt, MUTE_GRACE_MS)
  }
  function onUnmute(): void {
    clearTimeout(muteTimer)
  }
  function onAbort(): void {
    finish('cancel')
  }

  node.port.onmessage = (e: MessageEvent<{ samples?: Float32Array; flushed?: boolean }>) => {
    if (done) return
    if (e.data.flushed) {
      finish('stopped')
      return
    }
    let block = e.data.samples
    if (!block) return
    armBlockTimer()
    const room = maxIn - total
    const hitLimit = block.length >= room
    if (hitLimit) block = block.subarray(0, room)
    chunks.push(resampler.push(block))
    total += block.length
    sinceUi += block.length
    try {
      if (sinceUi >= uiEvery || hitLimit) {
        sinceUi = 0
        let sum = 0
        for (const v of block) sum += v * v
        const rms = Math.sqrt(sum / Math.max(1, block.length))
        options.onLevel?.(Math.min(1, rms * 4))
        options.onTime?.(total / rate)
      }
    } finally {
      // A throwing UI callback must not keep the microphone on.
      if (hitLimit) finish('limit')
    }
  }
  document.addEventListener('visibilitychange', onVisibility)
  ctx.addEventListener('statechange', onState)
  options.signal?.addEventListener('abort', onAbort)
  for (const t of tracks) {
    t.addEventListener('ended', onEnded)
    t.addEventListener('mute', onMute)
    t.addEventListener('unmute', onUnmute)
  }
  if (tracks.some((t) => t.muted)) onMute() // muted before the first event could tell us
  armBlockTimer()
  timers.hard = setTimeout(interrupt, options.maxSeconds * 1000 + HARD_EXTRA_MS)
  // The context may have been interrupted before the listener existed: look once.
  // Later than this tick, so the caller already holds the handle when onEnd runs.
  timers.start = setTimeout(onState, 0)

  return {
    stop() {
      if (done || stopping) return
      stopping = true
      // Mic off at once; the worklet hands over its last partial block first.
      for (const t of tracks) t.stop()
      node.port.postMessage('flush')
      flushTimer = setTimeout(() => {
        finish('stopped')
      }, FLUSH_WAIT_MS)
    },
    cancel() {
      finish('cancel')
    },
  }
}
