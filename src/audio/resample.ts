// Windowed-sinc resampler to 8 kHz (the Codec2 input rate). Pure, no DOM.
// Streaming: output sample i depends only on i and the input, never on how the input was cut.
const OUT_RATE = 8000
const CUTOFF_HZ = 3600
const LOBES = 12 // sinc half-width in cut-off periods; Blackman window
const STEPS = 512 // kernel table steps per input sample
const MAX_CACHED_PHASES = 1000 // above this the taps are computed per output sample

export interface Resampler {
  /** Feeds one block; returns the 8 kHz samples that are final now. */
  push(block: Float32Array): Int16Array
  /** Returns the rest (edge-clamped) and starts a fresh stream. */
  flush(): Int16Array
}

interface Taps {
  rel0: number // first tap, relative to floor(position)
  w: Float64Array
  wsum: number
}

function kernelTable(fc: number, halfWidth: number): Float64Array {
  const size = Math.ceil(halfWidth * STEPS) + 2
  const table = new Float64Array(size)
  for (let i = 0; i < size; i++) {
    const t = i / STEPS
    const x = 2 * Math.PI * fc * t
    const sinc = t === 0 ? 1 : Math.sin(x) / x
    const r = Math.min(1, t / halfWidth)
    const win = 0.42 + 0.5 * Math.cos(Math.PI * r) + 0.08 * Math.cos(2 * Math.PI * r)
    table[i] = 2 * fc * sinc * win
  }
  return table
}

function toInt16(v: number): number {
  if (Number.isNaN(v)) return 0
  const s = Math.round(v * 32768)
  return s > 32767 ? 32767 : s < -32768 ? -32768 : s
}

function gcd(a: number, b: number): number {
  return b === 0 ? a : gcd(b, a % b)
}

function passthrough(): Resampler {
  return {
    push(block) {
      const out = new Int16Array(block.length)
      for (let i = 0; i < block.length; i++) out[i] = toInt16(block[i])
      return out
    },
    flush: () => new Int16Array(0),
  }
}

export function createResampler(inputRate: number): Resampler {
  const rate = Math.round(inputRate)
  if (rate === OUT_RATE) return passthrough()

  // Positions are exact rationals: pos(i) = whole + rem / 8000 with integer whole and rem,
  // so only rem / gcd distinct tap sets exist (1 at 48 kHz, 80 at 44.1 kHz, 12 at 96 kHz).
  const g = gcd(rate, OUT_RATE)
  const phases = OUT_RATE / g
  const fc = CUTOFF_HZ / rate // cycles per input sample
  const halfWidth = LOBES / (2 * fc)
  const table = kernelTable(fc, halfWidth)
  const cache: (Taps | undefined)[] = []

  const tapsFor = (rem: number): Taps => {
    const frac = rem / OUT_RATE
    const rel0 = Math.ceil(frac - halfWidth)
    const last = Math.floor(frac + halfWidth)
    const w = new Float64Array(last - rel0 + 1)
    let wsum = 0
    for (let j = 0; j < w.length; j++) {
      const d = Math.abs(rel0 + j - frac)
      const v = table[Math.min(table.length - 1, (d * STEPS + 0.5) | 0)]
      w[j] = v
      wsum += v
    }
    return { rel0, w, wsum }
  }
  const lookup = (rem: number): Taps => {
    if (phases > MAX_CACHED_PHASES) return tapsFor(rem)
    const key = rem / g
    return (cache[key] ??= tapsFor(rem))
  }

  let buf = new Float32Array(0) // retained input, starting at absolute index `base`
  let base = 0
  let next = 0 // next output index

  // One output sample; `n` is the total input length seen so far.
  const sampleAt = (i: number, n: number): number => {
    const num = i * rate
    const whole = Math.floor(num / OUT_RATE)
    const t = lookup(num - whole * OUT_RATE)
    const start = whole + t.rel0
    const len = t.w.length
    let acc = 0
    let wsum = t.wsum
    if (start >= 0 && start + len <= n) {
      const off = start - base
      for (let j = 0; j < len; j++) acc += t.w[j] * buf[off + j]
    } else {
      // Stream edge: drop the taps that fall outside and renormalise.
      wsum = 0
      for (let j = Math.max(0, -start); j < Math.min(len, n - start); j++) {
        wsum += t.w[j]
        acc += t.w[j] * buf[start + j - base]
      }
    }
    return toInt16(wsum > 0 ? acc / wsum : 0)
  }
  // Last absolute input index that output i needs.
  const lastNeeded = (i: number): number => {
    const num = i * rate
    const whole = Math.floor(num / OUT_RATE)
    const t = lookup(num - whole * OUT_RATE)
    return whole + t.rel0 + t.w.length - 1
  }
  const trim = (): void => {
    const keepFrom = Math.max(0, Math.floor((next * rate) / OUT_RATE) - Math.ceil(halfWidth) - 1)
    if (keepFrom > base) {
      buf = buf.slice(keepFrom - base)
      base = keepFrom
    }
  }

  return {
    push(block) {
      if (block.length === 0) return new Int16Array(0)
      const joined = new Float32Array(buf.length + block.length)
      joined.set(buf)
      for (let i = 0; i < block.length; i++) {
        const s = block[i]
        joined[buf.length + i] = Number.isNaN(s) ? 0 : s
      }
      buf = joined
      const n = base + buf.length
      const out = new Int16Array(Math.ceil((block.length * OUT_RATE) / rate) + 2)
      let count = 0
      while (lastNeeded(next) < n) {
        out[count++] = sampleAt(next, n)
        next++
      }
      trim()
      return out.slice(0, count)
    },
    flush() {
      const n = base + buf.length
      const outLen = Math.round((n * OUT_RATE) / rate)
      const out = new Int16Array(Math.max(0, outLen - next))
      for (let k = 0; k < out.length; k++) out[k] = sampleAt(next + k, n)
      buf = new Float32Array(0)
      base = 0
      next = 0
      return out
    },
  }
}

export function resampleTo8k(input: Float32Array, inputRate: number): Int16Array {
  const r = createResampler(inputRate)
  const head = r.push(input)
  const tail = r.flush()
  if (tail.length === 0) return head
  const out = new Int16Array(head.length + tail.length)
  out.set(head)
  out.set(tail, head.length)
  return out
}
