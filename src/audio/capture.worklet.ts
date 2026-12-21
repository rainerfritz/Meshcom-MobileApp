// AudioWorklet processor: collects mic samples and posts them in blocks of 2048.
// Built by Vite through `?worker&url` (iife, transpiled); the worklet scope lacks the DOM types.
declare class AudioWorkletProcessor {
  readonly port: MessagePort
}
declare function registerProcessor(name: string, ctor: new () => AudioWorkletProcessor): void

const BLOCK = 2048

class Mc5CaptureProcessor extends AudioWorkletProcessor {
  private readonly buf = new Float32Array(BLOCK)
  private fill = 0

  constructor() {
    super()
    this.port.onmessage = (e: MessageEvent) => {
      if (e.data === 'flush') {
        this.post()
        this.port.postMessage({ flushed: true })
      }
    }
  }

  private post(): void {
    if (this.fill === 0) return
    const out = this.buf.slice(0, this.fill)
    this.fill = 0
    this.port.postMessage({ samples: out }, [out.buffer])
  }

  process(inputs: Float32Array[][]): boolean {
    const ch = inputs[0]?.[0]
    if (ch) {
      let i = 0
      while (i < ch.length) {
        const n = Math.min(ch.length - i, BLOCK - this.fill)
        this.buf.set(ch.subarray(i, i + n), this.fill)
        this.fill += n
        i += n
        if (this.fill === BLOCK) this.post()
      }
    }
    return true
  }
}

registerProcessor('mc5-capture', Mc5CaptureProcessor)
