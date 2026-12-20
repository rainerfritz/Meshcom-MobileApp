import * as nodeFs from 'node:fs'

import { beforeAll, describe, expect, it, vi } from 'vitest'

import { makeRefSignal } from '../../vendor/codec2/refsignal.mjs'
import {
  type Codec2,
  CODEC2_FRAME_BYTES,
  CODEC2_FRAME_SAMPLES,
  CODEC2_SAMPLE_RATE,
  instantiateCodec2,
  loadCodec2,
} from './codec2'

// The shared fs shim only types text reads; these tests need bytes. Vitest runs
// at the repo root, so a relative path works.
const fsBytes = nodeFs as unknown as { readFileSync: (p: string) => Uint8Array }
const readBytes = (p: string): Uint8Array => fsBytes.readFileSync(p)
const dir = 'vendor/codec2/'
const fileBytes = (name: string): Uint8Array => {
  const b = readBytes(dir + name)
  return new Uint8Array(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength))
}
const wasmBytes = (): ArrayBuffer => fileBytes('codec2.wasm').buffer as ArrayBuffer

let c2: Codec2
beforeAll(async () => {
  c2 = await instantiateCodec2(wasmBytes())
})

const rms = (a: Int16Array, from: number, to: number): number => {
  let s = 0
  for (let i = from; i < to; i++) s += (a[i] ?? 0) ** 2
  return Math.sqrt(s / (to - from))
}

describe('codec2 constants', () => {
  it('match mode 1200', () => {
    expect(CODEC2_SAMPLE_RATE).toBe(8000)
    expect(CODEC2_FRAME_SAMPLES).toBe(320)
    expect(CODEC2_FRAME_BYTES).toBe(6)
  })
})

describe('codec2 framing', async () => {
  it('empty input gives empty output', async () => {
    expect((await c2.encode(new Int16Array(0))).length).toBe(0)
    expect((await c2.decode(new Uint8Array(0))).length).toBe(0)
  })

  it('pads the last frame', async () => {
    expect((await c2.encode(new Int16Array(1))).length).toBe(6)
    expect((await c2.encode(new Int16Array(320))).length).toBe(6)
    expect((await c2.encode(new Int16Array(321))).length).toBe(12)
    expect((await c2.decode(new Uint8Array(12))).length).toBe(640)
  })

  it('60 s give exactly 9000 bytes and decode back to 60 s', async () => {
    const pcm = new Int16Array(60 * 8000)
    const enc = await c2.encode(pcm)
    expect(enc.length).toBe(9000)
    expect((await c2.decode(enc)).length).toBe(480000)
  })

  it('accepts the 60 s maximum and rejects more', async () => {
    expect((await c2.encode(new Int16Array(480000))).length).toBe(9000)
    await expect(c2.encode(new Int16Array(480001))).rejects.toThrow(RangeError)
  })

  it('rejects bad decode lengths', async () => {
    await expect(c2.decode(new Uint8Array(5))).rejects.toThrow(RangeError)
    await expect(c2.decode(new Uint8Array(7))).rejects.toThrow(RangeError)
    await expect(c2.decode(new Uint8Array(9006))).rejects.toThrow(RangeError)
    expect((await c2.decode(new Uint8Array(9000))).length).toBe(1500 * 320)
  })
})

describe('codec2 behaviour', async () => {
  it('is deterministic across calls', async () => {
    const pcm = makeRefSignal(1)
    const a = await c2.encode(pcm)
    const b = await c2.encode(pcm)
    expect(Array.from(b)).toEqual(Array.from(a))
    expect(Array.from(await c2.decode(a))).toEqual(Array.from(await c2.decode(a)))
  })

  it('decodes random frames without trapping', async () => {
    let seed = 12345
    const rnd = (): number => {
      seed = (Math.imul(seed, 1103515245) + 12345) >>> 0
      return seed >>> 24
    }
    for (let round = 0; round < 20; round++) {
      const data = new Uint8Array(6 * 200).map(rnd)
      expect((await c2.decode(data)).length).toBe(200 * 320)
    }
    expect((await c2.decode(new Uint8Array(6).fill(255))).length).toBe(320)
  })

  it('keeps energy where the speech is and silence quiet', async () => {
    const pcm = makeRefSignal(1) // voiced 0-3000, silent 3000-5000, voiced 5000-8000
    const out = await c2.decode(await c2.encode(pcm))
    const voicedIn = rms(pcm, 800, 2800)
    const voicedOut = rms(out, 800, 2800)
    expect(voicedIn).toBeGreaterThan(500)
    expect(voicedOut).toBeGreaterThan(voicedIn * 0.2)
    expect(rms(out, 3600, 4800)).toBeLessThan(voicedOut * 0.1)
    expect(rms(out, 5800, 7800)).toBeGreaterThan(voicedIn * 0.2)
    expect(rms(await c2.decode(await c2.encode(new Int16Array(8000))), 0, 8000)).toBeLessThan(50)
  })
})

describe('native reference (c2enc/c2dec 1200, same commit)', async () => {
  const refBits = fileBytes('ref.bit')
  const refPcm = new Int16Array(fileBytes('ref_dec.raw').buffer)

  it('encoder output equals native (same frames, >= 99 % equal bits)', async () => {
    const enc = await c2.encode(makeRefSignal(1))
    expect(enc.length).toBe(refBits.length)
    let diff = 0
    enc.forEach((b, i) => {
      let x = b ^ (refBits[i] ?? 0)
      while (x) {
        diff += x & 1
        x >>= 1
      }
    })
    expect(1 - diff / (refBits.length * 8)).toBeGreaterThanOrEqual(0.99)
  })

  it('decoder output matches native within rounding', async () => {
    const out = await c2.decode(refBits)
    expect(out.length).toBe(refPcm.length)
    let near = 0
    out.forEach((v, i) => {
      if (Math.abs(v - (refPcm[i] ?? 0)) <= 2) near++
    })
    expect(near / out.length).toBeGreaterThanOrEqual(0.99)
  })
})

describe('loadCodec2', () => {
  it('shares one promise, does not cache a failure', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce({ ok: false, status: 404 })
      .mockImplementation(() =>
        Promise.resolve({ ok: true, status: 200, arrayBuffer: () => Promise.resolve(wasmBytes()) }),
      )
    vi.stubGlobal('fetch', fetchMock)
    await expect(loadCodec2()).rejects.toThrow('404')
    const p1 = loadCodec2()
    const p2 = loadCodec2()
    expect(p2).toBe(p1)
    const codec = await p1
    expect((await codec.encode(new Int16Array(320))).length).toBe(6)
    expect(await loadCodec2()).toBe(codec)
    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(fetchMock).toHaveBeenLastCalledWith('/assets/codec2/codec2.wasm')
    vi.unstubAllGlobals()
  })
})

describe('instantiation', () => {
  it('encodes and decodes without the synchronous WebAssembly.Instance constructor', async () => {
    // Chrome before 115 refuses `new WebAssembly.Instance` for a module over 4 kB on the main thread.
    const codec = await instantiateCodec2(wasmBytes())
    const real = WebAssembly.Instance
    WebAssembly.Instance = function Refused(): never {
      throw new RangeError('synchronous instantiation refused')
    } as unknown as typeof WebAssembly.Instance
    try {
      const data = await codec.encode(new Int16Array(640))
      expect(data.length).toBe(12)
      expect((await codec.decode(data)).length).toBe(640)
    } finally {
      WebAssembly.Instance = real
    }
  })
})

describe('LGPL files in the app', () => {
  it('NOTICE names the version, the licence and the holders', () => {
    const text = Buffer.from(readBytes('public/assets/codec2/NOTICE')).toString('utf8')
    for (const part of [
      '78bad410515690eac071865dd564f1cf1c44f8db',
      'GNU Lesser General Public License, version 2.1',
      'David Rowe',
      'Perens LLC',
      'Mark Borgerding',
      'Rich Felker',
      'build-codec2.sh',
    ]) {
      expect(text).toContain(part)
    }
  })

  it('public copies are identical to vendor', () => {
    for (const name of ['codec2.wasm', 'COPYING', 'COPYING.kissfft', 'NOTICE']) {
      const a = readBytes(dir + name)
      const b = readBytes('public/assets/codec2/' + name)
      expect(Buffer.from(b).equals(Buffer.from(a))).toBe(true)
    }
  })
})
