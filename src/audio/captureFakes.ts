import { afterEach, beforeEach, expect, vi } from 'vitest'

import { startCapture } from './capture'

// Shared fakes for capture.test.ts and captureRun.test.ts.
export class FakeTrack extends EventTarget {
  stops = 0
  muted = false
  stop(): void {
    this.stops++
  }
}
export class FakeStream {
  track = new FakeTrack()
  getTracks(): FakeTrack[] {
    return [this.track]
  }
}
export class FakePort {
  onmessage: ((e: { data: unknown }) => void) | null = null
  sent: unknown[] = []
  postMessage(m: unknown): void {
    this.sent.push(m)
  }
}
export class FakeNode {
  static last: FakeNode
  port = new FakePort()
  connect = vi.fn()
  disconnect = vi.fn()
  constructor() {
    FakeNode.last = this
  }
}
export class FakeCtx extends EventTarget {
  static all: FakeCtx[] = []
  static rate = 8000
  sampleRate = FakeCtx.rate
  state = 'running'
  destination = {}
  resumed = 0
  closed = 0
  sources: { connect: ReturnType<typeof vi.fn>; disconnect: ReturnType<typeof vi.fn> }[] = []
  constructor() {
    super()
    FakeCtx.all.push(this)
  }
  resume(): Promise<void> {
    this.resumed++
    return Promise.resolve()
  }
  close(): Promise<void> {
    this.closed++
    return Promise.resolve()
  }
  createMediaStreamSource(): { connect: ReturnType<typeof vi.fn>; disconnect: ReturnType<typeof vi.fn> } {
    const source = { connect: vi.fn(), disconnect: vi.fn() }
    this.sources.push(source)
    return source
  }
}
export let ctxWorklet: { addModule: ReturnType<typeof vi.fn> } = { addModule: vi.fn() }
Object.defineProperty(FakeCtx.prototype, 'audioWorklet', { get: () => ctxWorklet })

export let stream: FakeStream
export let gum: ReturnType<typeof vi.fn>

export function ctx(): FakeCtx {
  return FakeCtx.all[0]
}
export function post(samples: Float32Array): void {
  FakeNode.last.port.onmessage?.({ data: { samples } })
}
export const tick = async (): Promise<void> => {
  for (let i = 0; i < 5; i++) await Promise.resolve()
}
export const ones = (n: number, v = 0.5): Float32Array => new Float32Array(n).fill(v)

export function install(): void {
  ctxWorklet = { addModule: vi.fn(() => Promise.resolve()) }
  vi.stubGlobal('AudioContext', FakeCtx)
  vi.stubGlobal('AudioWorkletNode', FakeNode)
  Object.defineProperty(window, 'isSecureContext', { value: true, configurable: true })
  gum = vi.fn(() => Promise.resolve(stream))
  Object.defineProperty(navigator, 'mediaDevices', {
    value: { getUserMedia: gum },
    configurable: true,
  })
}
export function hide(state: 'hidden' | 'visible'): void {
  Object.defineProperty(document, 'visibilityState', { value: state, configurable: true })
}

/** Replaces the stream the next getUserMedia answers with (tests that record twice). */
export function freshStream(): FakeStream {
  stream = new FakeStream()
  return stream
}

export function useCaptureFakes(): void {
  beforeEach(() => {
    FakeCtx.all = []
    FakeCtx.rate = 8000
    stream = new FakeStream()
    hide('visible')
    install()
  })
  afterEach(async () => {
    // Free the module-level "busy" slot between tests.
    vi.useRealTimers()
    vi.unstubAllGlobals()
    await tick()
  })
}

export async function begin(over: Partial<Parameters<typeof startCapture>[0]> = {}) {
  const onEnd = vi.fn()
  const cap = await startCapture({ maxSeconds: 10, onEnd, ...over })
  return { cap, onEnd }
}
export function expectReleased(): void {
  expect(stream.track.stops).toBeGreaterThan(0)
  expect(ctx().closed).toBe(1)
}

