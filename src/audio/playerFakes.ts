import { afterEach, beforeEach, vi } from 'vitest'

export class FakeSource {
  buffer: unknown = null
  onended: (() => void) | null = null
  started = false
  stopped = 0
  connect = vi.fn()
  disconnect = vi.fn()
  start(): void {
    this.started = true
  }
  stop(): void {
    this.stopped++
  }
}

export class FakeCtx extends EventTarget {
  static all: FakeCtx[] = []
  static initialState = 'running'
  currentTime = 0
  state = FakeCtx.initialState
  destination = {}
  source = new FakeSource()
  resumed = 0
  closed = 0
  buffers: { length: number; rate: number; data: Float32Array }[] = []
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
  createBuffer(_ch: number, length: number, rate: number): unknown {
    const data = new Float32Array(length)
    const b = { length, rate, data, getChannelData: () => data }
    this.buffers.push(b)
    return b
  }
  createBufferSource(): FakeSource {
    return this.source
  }
}

export function useFakeAudio(): void {
  beforeEach(() => {
    FakeCtx.all = []
    FakeCtx.initialState = 'running'
    vi.stubGlobal('AudioContext', FakeCtx)
  })
  afterEach(() => {
    vi.unstubAllGlobals()
    vi.useRealTimers()
    Reflect.deleteProperty(navigator, 'audioSession')
  })
}

export function pending(): {
  promise: Promise<Int16Array>
  resolve(v: Int16Array): void
  reject(e: Error): void
} {
  let resolve: (v: Int16Array) => void = () => undefined
  let reject: (e: Error) => void = () => undefined
  const promise = new Promise<Int16Array>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}
export const tick = async (): Promise<void> => {
  for (let i = 0; i < 6; i++) await Promise.resolve()
}
