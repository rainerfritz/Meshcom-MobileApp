import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// Runs the real worklet file against stubs of the worklet scope.
interface Port {
  postMessage: ReturnType<typeof vi.fn>
  onmessage: ((e: { data: unknown }) => void) | null
}
interface Processor {
  port: Port
  process(inputs: Float32Array[][]): boolean
}

let Ctor: new () => Processor
let registered: string

beforeEach(async () => {
  vi.resetModules()
  class StubProcessor {
    port: Port = { postMessage: vi.fn(), onmessage: null }
  }
  vi.stubGlobal('AudioWorkletProcessor', StubProcessor)
  vi.stubGlobal('registerProcessor', (name: string, ctor: new () => Processor) => {
    registered = name
    Ctor = ctor
  })
  // @ts-expect-error -- a worklet script has no exports; importing it registers the processor
  await import('./capture.worklet')
})
afterEach(() => {
  vi.unstubAllGlobals()
})

function ramp(from: number, n: number): Float32Array {
  return Float32Array.from({ length: n }, (_, i) => from + i)
}
function posted(p: Processor): Float32Array[] {
  return p.port.postMessage.mock.calls
    .map((c) => c[0] as { samples?: Float32Array })
    .flatMap((m) => (m.samples ? [m.samples] : []))
}
function flush(p: Processor): void {
  p.port.onmessage?.({ data: 'flush' })
}

describe('capture worklet', () => {
  it('registers under the name capture.ts uses', () => {
    expect(registered).toBe('mc5-capture')
  })

  it('posts blocks of 2048 and loses no sample across block borders', () => {
    const p = new Ctor()
    let next = 0
    // 128-sample render quanta, then one odd-sized chunk that straddles a border.
    for (let i = 0; i < 40; i++) {
      p.process([[ramp(next, 128)]])
      next += 128
    }
    p.process([[ramp(next, 3000)]])
    next += 3000
    flush(p)
    const blocks = posted(p)
    expect(blocks.slice(0, -1).every((b) => b.length === 2048)).toBe(true)
    const all = Float32Array.from(blocks.flatMap((b) => Array.from(b)))
    expect(all.length).toBe(next)
    for (let i = 0; i < all.length; i++) if (all[i] !== i) throw new Error(`sample ${i} lost`)
  })

  it('answers flush with the partial block first, then the flushed reply', () => {
    const p = new Ctor()
    p.process([[ramp(0, 100)]])
    flush(p)
    const calls = p.port.postMessage.mock.calls
    expect(calls).toHaveLength(2)
    expect((calls[0]?.[0] as { samples: Float32Array }).samples.length).toBe(100)
    expect(calls[0]?.[1]).toHaveLength(1) // transferred, not copied
    expect(calls[1]?.[0]).toEqual({ flushed: true })
  })

  it('flush with nothing buffered only replies flushed, and a later flush adds no old samples', () => {
    const p = new Ctor()
    flush(p)
    expect(p.port.postMessage.mock.calls.map((c) => c[0] as unknown)).toEqual([{ flushed: true }])
    p.process([[ramp(0, 10)]])
    flush(p)
    flush(p)
    expect(posted(p).map((b) => b.length)).toEqual([10])
  })

  it('ignores other messages', () => {
    const p = new Ctor()
    p.process([[ramp(0, 10)]])
    p.port.onmessage?.({ data: 'hello' })
    expect(p.port.postMessage).not.toHaveBeenCalled()
  })

  it('keeps running without an input channel', () => {
    const p = new Ctor()
    expect(p.process([])).toBe(true)
    expect(p.process([[]])).toBe(true)
    flush(p)
    expect(posted(p)).toHaveLength(0)
  })
})
