// Deterministic speech-like test signal: a 100 Hz pulse train through two
// formant resonators, amplitude-gated in a 1 s loop (voiced, silent, voiced).
// Shared by the spec and by scripts/build-codec2.sh --ref.
export function makeRefSignal(seconds = 1) {
  const n = Math.round(8000 * seconds)
  const out = new Int16Array(n)
  const res = (f, bw) => {
    const r = Math.exp((-Math.PI * bw) / 8000)
    return [2 * r * Math.cos((2 * Math.PI * f) / 8000), -r * r]
  }
  const forms = [res(700, 90), res(1200, 110)]
  const state = forms.map(() => [0, 0])
  for (let i = 0; i < n; i++) {
    const pulse = i % 80 === 0 ? 1 : 0
    const t = i % 8000
    const gate = t < 3000 || t >= 5000 ? 1 : 0
    let y = 0
    forms.forEach(([a1, a2], k) => {
      const s = state[k]
      const v = pulse * 4000 + a1 * s[0] + a2 * s[1]
      s[1] = s[0]
      s[0] = v
      y += v
    })
    out[i] = Math.max(-32768, Math.min(32767, Math.round((y * gate) / 3)))
  }
  return out
}
