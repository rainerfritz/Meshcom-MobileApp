// Plays 8 kHz PCM through an AudioBuffer. No AudioWorklet, so it works on plain http.
// The buffer is created at 8000 Hz as the reference does (WebKit resamples it on its own).
import { captureActive } from './capture'
import { CODEC2_FRAME_BYTES, loadCodec2 } from './codec2'

const MAX_VOICE_BYTES = 9000

/** Decodes received (untrusted) Codec2 data: a multiple of 6 bytes, at most 9000. */
export async function decodeVoice(data: Uint8Array): Promise<Int16Array> {
  if (data.length > MAX_VOICE_BYTES || data.length % CODEC2_FRAME_BYTES !== 0) {
    throw new RangeError('voice data has an invalid size')
  }
  const codec = await loadCodec2()
  return codec.decode(data)
}
export interface Playback {
  stop(): void
  readonly duration: number
}

interface Callbacks {
  onTime?(seconds: number): void
  onEnd(): void
}

interface Handle {
  stop(): void
}

// iOS: "playback" plays with the ring switch off. Not in the DOM types yet.
type SessionNavigator = Navigator & { audioSession?: { type: string } }

const START_WAIT_MS = 2000

let current: Handle | null = null

/** Stops the running playback, if any. A recording calls this before it asks for the microphone. */
export function stopPlayback(): void {
  current?.stop()
}

/**
 * The context is created and resumed inside the call (iOS lets the tap expire otherwise), before
 * the PCM is awaited. The promise rejects when the PCM fails or the context does not run in time;
 * then everything is released and onEnd never fires. Otherwise onEnd fires exactly once.
 * While a recording holds the microphone nothing plays: the call ends at once, like an empty one
 * (duration 0, onEnd once), because the speaker would be recorded.
 */
export function playPcm8k(
  pcmIn: Int16Array | Promise<Int16Array>,
  callbacks: Callbacks,
): Promise<Playback> {
  if (captureActive()) {
    queueMicrotask(() => {
      callbacks.onEnd()
    })
    return Promise.resolve({ stop: () => undefined, duration: 0 })
  }
  current?.stop()
  if (pcmIn instanceof Int16Array && pcmIn.length === 0) {
    queueMicrotask(() => {
      callbacks.onEnd()
    })
    return Promise.resolve({ stop: () => undefined, duration: 0 })
  }

  let ctx: AudioContext
  let resumed: Promise<void>
  try {
    ctx = new AudioContext() // inside the user's tap
    resumed = ctx.resume().catch(() => undefined)
  } catch (err) {
    return Promise.reject(err instanceof Error ? err : new Error('playback failed'))
  }
  const session = (navigator as SessionNavigator).audioSession
  if (session) session.type = 'playback'

  return new Promise<Playback>((resolve, reject) => {
    let phase: 'loading' | 'playing' | 'done' = 'loading'
    let settled = false
    let source: AudioBufferSourceNode | undefined
    let timeTimer: ReturnType<typeof setInterval> | undefined
    let onState: (() => void) | undefined
    let wake: () => void = () => undefined

    // A phone call, another app or a hidden page: the context stops running, and a playback that
    // can no longer be heard must not hold the context, the timer and the audio session.
    const away = (): void => {
      if (phase !== 'playing') return
      if (ctx.state !== 'running' || document.visibilityState === 'hidden') stop()
    }
    const leave = (): void => {
      if (phase === 'playing') stop()
    }

    const release = (): void => {
      clearInterval(timeTimer)
      clearTimeout(startTimer)
      if (onState) ctx.removeEventListener('statechange', onState)
      ctx.removeEventListener('statechange', away)
      document.removeEventListener('visibilitychange', away)
      window.removeEventListener('pagehide', leave)
      if (source) {
        source.onended = null
        try {
          source.stop()
        } catch {
          // already stopped
        }
        source.disconnect()
      }
      void ctx.close().catch(() => undefined)
      if (session) session.type = 'auto'
      if (current === handle) current = null
    }
    const stop = (): void => {
      if (phase === 'done') return
      const wasPlaying = phase === 'playing'
      phase = 'done'
      release()
      wake() // a start that waits for the context can go on
      // While loading, onEnd waits for the PCM: a rejection must not have ended anything.
      if (wasPlaying) callbacks.onEnd()
    }
    const handle: Handle = { stop }
    current = handle
    const fail = (err: unknown): void => {
      if (settled) return
      settled = true
      phase = 'done'
      release()
      reject(err instanceof Error ? err : new Error('playback failed'))
    }
    const playback = (pcm: Int16Array): Playback => ({ stop, duration: pcm.length / 8000 })
    // Stopped while loading (a newer playback took over): hand back a finished one.
    const finishStopped = (pcm: Int16Array): void => {
      settled = true
      resolve(playback(pcm))
      queueMicrotask(() => {
        callbacks.onEnd()
      })
    }

    // Watches the context only, not the loading of the content: cleared once it runs.
    const startTimer = setTimeout(() => {
      fail(new Error('audio context did not start'))
    }, START_WAIT_MS)
    const running = new Promise<void>((ok) => {
      const check = (): void => {
        if (ctx.state !== 'running') return
        clearTimeout(startTimer)
        ok()
      }
      wake = ok
      onState = check
      ctx.addEventListener('statechange', check)
      void resumed.then(check)
      check()
    })
    const play = (pcm: Int16Array): void => {
      if (pcm.length === 0) {
        phase = 'done'
        release()
        finishStopped(pcm)
        return
      }
      const buffer = ctx.createBuffer(1, pcm.length, 8000)
      const data = buffer.getChannelData(0)
      for (let i = 0; i < pcm.length; i++) data[i] = pcm[i] / 32768
      source = ctx.createBufferSource()
      source.buffer = buffer
      source.connect(ctx.destination)
      source.onended = stop
      source.start()
      const startedAt = ctx.currentTime // the context already ran while the PCM loaded
      phase = 'playing'
      ctx.addEventListener('statechange', away)
      document.addEventListener('visibilitychange', away)
      window.addEventListener('pagehide', leave)
      if (callbacks.onTime) {
        const duration = pcm.length / 8000
        timeTimer = setInterval(() => {
          callbacks.onTime?.(Math.min(duration, ctx.currentTime - startedAt))
        }, 100)
      }
      settled = true
      resolve(playback(pcm))
      // Interrupted or hidden while the content was loading: no event tells us any more.
      queueMicrotask(away)
    }

    Promise.resolve(pcmIn)
      .then((pcm) => {
        if (settled) return undefined
        if (phase === 'done') {
          finishStopped(pcm)
          return undefined
        }
        return running.then(() => {
          if (settled) return
          if (phase === 'done') finishStopped(pcm)
          else play(pcm)
        })
      })
      .catch(fail)
  })
}
