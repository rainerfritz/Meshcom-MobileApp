import { describe, expect, it } from 'vitest'

import { createResampler, resampleTo8k } from './resample'

function tone(freq: number, rate: number, seconds: number, amp = 0.5): Float32Array {
  const out = new Float32Array(Math.round(rate * seconds))
  for (let i = 0; i < out.length; i++) out[i] = amp * Math.sin((2 * Math.PI * freq * i) / rate)
  return out
}

function rms(pcm: Int16Array): number {
  // Skip the filter edges.
  const from = Math.floor(pcm.length * 0.1)
  const to = Math.floor(pcm.length * 0.9)
  let sum = 0
  for (let i = from; i < to; i++) sum += pcm[i] ** 2
  return Math.sqrt(sum / (to - from)) / 32768
}

const db = (x: number): number => 20 * Math.log10(x)

describe('resampleTo8k', () => {
  it.each([48000, 44100, 16000, 96000])('keeps a 1 kHz tone level at %i Hz', (rate) => {
    const out = resampleTo8k(tone(1000, rate, 1), rate)
    expect(Math.abs(db(rms(out) / (0.5 / Math.SQRT2)))).toBeLessThan(0.5)
  })

  it.each([48000, 44100, 16000])('attenuates a 6 kHz tone by 40 dB at %i Hz', (rate) => {
    const out = resampleTo8k(tone(6000, rate, 1, 0.9), rate)
    expect(db(rms(out) / (0.9 / Math.SQRT2))).toBeLessThan(-40)
  })

  it.each([
    [48000, 48000],
    [44100, 44100],
    [48000, 12345],
    [192000, 1000],
  ])('output length at %i Hz for %i samples', (rate, n) => {
    const out = resampleTo8k(new Float32Array(n), rate)
    expect(Math.abs(out.length - (n * 8000) / rate)).toBeLessThanOrEqual(1)
  })

  it('passes 8 kHz input through, clamped, NaN as 0', () => {
    const out = resampleTo8k(Float32Array.of(0, 0.5, -0.5, 2, -2, NaN), 8000)
    expect(Array.from(out)).toEqual([0, 16384, -16384, 32767, -32768, 0])
  })

  it('treats NaN as 0 when resampling', () => {
    const input = tone(500, 48000, 0.1)
    input[100] = NaN
    const out = resampleTo8k(input, 48000)
    expect(out.every((v) => Number.isInteger(v))).toBe(true)
  })

  it('handles empty input', () => {
    expect(resampleTo8k(new Float32Array(0), 48000).length).toBe(0)
    expect(resampleTo8k(new Float32Array(0), 8000).length).toBe(0)
  })

  it('clamps loud input', () => {
    const out = resampleTo8k(new Float32Array(4800).fill(5), 48000)
    expect(Math.max(...out)).toBe(32767)
  })

  it.each([48000, 44100])(
    'attenuates a 4.4 kHz tone (folds to 3.6 kHz) by 40 dB at %i Hz',
    (rate) => {
      const out = resampleTo8k(tone(4400, rate, 1, 0.9), rate)
      expect(db(rms(out) / (0.9 / Math.SQRT2))).toBeLessThan(-40)
    },
  )
})

// A deterministic generator keeps the random cuts reproducible.
function lcg(seed: number): () => number {
  let s = seed
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0
    return s / 2 ** 32
  }
}

function streamed(input: Float32Array, rate: number, rnd: () => number): Int16Array {
  const r = createResampler(rate)
  const parts: Int16Array[] = []
  for (let at = 0; at < input.length;) {
    const len = Math.min(input.length - at, 1 + Math.floor(rnd() * 5000))
    parts.push(r.push(input.subarray(at, at + len)))
    at += len
  }
  parts.push(r.flush())
  const out = new Int16Array(parts.reduce((n, p) => n + p.length, 0))
  let at = 0
  for (const p of parts) {
    out.set(p, at)
    at += p.length
  }
  return out
}

describe('createResampler', () => {
  it.each([44100, 48000, 96000, 22050, 12345])(
    'gives the one-shot result for random cuts at %i Hz',
    (rate) => {
      const rnd = lcg(rate)
      const input = tone(700, rate, 0.9)
      for (let i = 0; i < input.length; i++) input[i] += (rnd() - 0.5) * 0.2
      const whole = resampleTo8k(input, rate)
      for (let round = 0; round < 3; round++) {
        expect(streamed(input, rate, rnd)).toEqual(whole)
      }
    },
  )

  it('handles one-sample blocks and empty blocks', () => {
    const input = tone(500, 48000, 0.05)
    const r = createResampler(48000)
    const parts: number[] = []
    for (const v of input) {
      parts.push(...r.push(Float32Array.of(v)), ...r.push(new Float32Array(0)))
    }
    parts.push(...r.flush())
    expect(Int16Array.from(parts)).toEqual(resampleTo8k(input, 48000))
  })

  it('leaves only a few samples for flush, so nothing piles up at the end', () => {
    // 60 s at 96 kHz in worklet-sized blocks: the work is spread over the pushes.
    const r = createResampler(96000)
    const block = tone(1000, 96000, 2048 / 96000)
    let pushed = 0
    for (let i = 0; i < 2813; i++) pushed += r.push(block).length
    const tail = r.flush().length
    expect(tail).toBeLessThan(200)
    expect(pushed + tail).toBe(Math.round((2813 * 2048 * 8000) / 96000))
  })

  it('can be used again after flush', () => {
    const input = tone(300, 44100, 0.2)
    const r = createResampler(44100)
    r.push(input)
    r.flush()
    const again = [...r.push(input), ...r.flush()]
    expect(Int16Array.from(again)).toEqual(resampleTo8k(input, 44100))
  })

  it('passes 8 kHz through block by block', () => {
    const r = createResampler(8000)
    expect(Array.from(r.push(Float32Array.of(0.5, 2)))).toEqual([16384, 32767])
    expect(r.flush().length).toBe(0)
  })
})
