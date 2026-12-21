import { vi } from 'vitest'

import type { CaptureOptions } from './capture'
import { type RecorderDeps, VoiceRecorder } from './voiceRecorder'

export interface Fake {
  deps: RecorderDeps
  opts: CaptureOptions[]
  handle: { stop: ReturnType<typeof vi.fn>; cancel: ReturnType<typeof vi.fn> }
  grant(): void
  reject(err: unknown): void
  streams: { open: number }
  stopPlayback: ReturnType<typeof vi.fn>
}

// A capture that holds a "microphone" (open count) until stop, cancel or abort.
export function fake(support: ReturnType<RecorderDeps['captureSupport']> = null): Fake {
  const opts: CaptureOptions[] = []
  const streams = { open: 0 }
  let resolve: (c: unknown) => void = () => undefined
  let reject: (e: unknown) => void = () => undefined
  const release = (): void => {
    streams.open = 0
  }
  const handle = {
    stop: vi.fn(release),
    cancel: vi.fn(release),
  }
  const stopPlayback = vi.fn()
  const deps: RecorderDeps = {
    captureSupport: () => support,
    stopPlayback,
    loadCodec: () =>
      Promise.resolve({
        encode: (p: Int16Array) => Promise.resolve(new Uint8Array((p.length / 320) * 6).fill(7)),
        decode: (d: Uint8Array) => Promise.resolve(new Int16Array((d.length / 6) * 320).fill(5)),
      }),
    startCapture: (o) => {
      opts.push(o)
      streams.open++
      o.signal?.addEventListener('abort', release)
      return new Promise((res, rej) => {
        resolve = res as (c: unknown) => void
        reject = rej
      })
    },
  }
  return {
    deps,
    opts,
    handle,
    streams,
    stopPlayback,
    grant: () => {
      resolve(handle)
    },
    reject: (e) => {
      streams.open = 0
      reject(e)
    },
  }
}

export const settle = async (): Promise<void> => {
  for (let i = 0; i < 10; i++) await Promise.resolve()
}
export async function recording(f: Fake, limit = 600): Promise<VoiceRecorder> {
  const r = new VoiceRecorder(limit, f.deps)
  void r.start()
  f.grant()
  await settle()
  return r
}
export const end = (f: Fake, samples: number, why: 'stopped' | 'limit' | 'interrupted' = 'stopped') => {
  f.opts[0].onEnd(new Int16Array(samples).fill(100), why)
  return settle()
}

export function setVisibility(state: 'hidden' | 'visible'): void {
  Object.defineProperty(document, 'visibilityState', { value: state, configurable: true })
}
