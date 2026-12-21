// Codec2 mode 1200 in WebAssembly (LGPL 2.1, see vendor/codec2/README.md).
// 8 kHz mono, 320 samples (40 ms) per frame, 6 bytes per frame.

// Served from public/ as a separate file (LGPL 2.1: replaceable, never inlined).
// BASE_URL is '/' here, so the path is absolute and works on any route, in the dev
// server, in the build, and on https://localhost and capacitor://localhost.
const wasmUrl = `${import.meta.env.BASE_URL}assets/codec2/codec2.wasm`

export const CODEC2_SAMPLE_RATE = 8000
export const CODEC2_FRAME_SAMPLES = 320
export const CODEC2_FRAME_BYTES = 6

const MAX_ENCODE_SECONDS = 60
const MAX_ENCODE_SAMPLES = MAX_ENCODE_SECONDS * CODEC2_SAMPLE_RATE
const MAX_DECODE_BYTES = 9000

export interface Codec2 {
  encode(pcm: Int16Array): Promise<Uint8Array>
  decode(data: Uint8Array): Promise<Int16Array>
}

interface Exports {
  memory: WebAssembly.Memory
  _initialize?: () => void
  c2_pcm_ptr: () => number
  c2_bytes_ptr: () => number
  c2_frame_samples: () => number
  c2_frame_bytes: () => number
  c2_max_frames: () => number
  c2_encode: (frames: number) => number
  c2_decode: (bytes: number) => number
}

// The module imports a few WASI file calls that it never needs; answer EBADF.
function wasiStubs(module: WebAssembly.Module): WebAssembly.Imports {
  const wasi: Record<string, WebAssembly.ImportValue> = {}
  for (const imp of WebAssembly.Module.imports(module)) {
    if (imp.kind === 'function') wasi[imp.name] = () => 8
  }
  return { wasi_snapshot_preview1: wasi }
}

interface Session {
  x: Exports
  pcmPtr: number
  bytesPtr: number
}

// The C library keeps a global random seed, so a fresh instance per call is the
// only way to get a fresh codec state (equal input gives equal output). The instance is made
// asynchronously: Chrome before 115 refuses a synchronous one for a module over 4 kB on the main thread.
async function session(module: WebAssembly.Module): Promise<Session> {
  const instance = await WebAssembly.instantiate(module, wasiStubs(module))
  const x = instance.exports as unknown as Exports
  x._initialize?.()
  if (
    x.c2_frame_samples() !== CODEC2_FRAME_SAMPLES ||
    x.c2_frame_bytes() !== CODEC2_FRAME_BYTES ||
    x.c2_max_frames() < Math.floor(MAX_DECODE_BYTES / CODEC2_FRAME_BYTES)
  ) {
    throw new Error('codec2.wasm does not match the expected frame sizes')
  }
  return { x, pcmPtr: x.c2_pcm_ptr(), bytesPtr: x.c2_bytes_ptr() }
}

/** Build a codec from the wasm bytes. Exported so tests can inject the file. */
export async function instantiateCodec2(bytes: ArrayBuffer): Promise<Codec2> {
  const module = await WebAssembly.compile(bytes)
  await session(module) // fail early on a wrong file

  return {
    async encode(pcm: Int16Array): Promise<Uint8Array> {
      if (pcm.length > MAX_ENCODE_SAMPLES) {
        throw new RangeError(`Codec2 encode: input longer than ${String(MAX_ENCODE_SECONDS)} s`)
      }
      if (pcm.length === 0) return new Uint8Array(0)
      const { x, pcmPtr, bytesPtr } = await session(module)
      const frames = Math.ceil(pcm.length / CODEC2_FRAME_SAMPLES)
      const buf = new Int16Array(x.memory.buffer, pcmPtr, frames * CODEC2_FRAME_SAMPLES)
      buf.set(pcm)
      buf.fill(0, pcm.length)
      const n = x.c2_encode(frames)
      if (n !== frames * CODEC2_FRAME_BYTES) throw new Error(`Codec2 encode failed (${String(n)})`)
      return new Uint8Array(x.memory.buffer, bytesPtr, n).slice()
    },
    async decode(data: Uint8Array): Promise<Int16Array> {
      if (data.length > MAX_DECODE_BYTES) {
        throw new RangeError(`Codec2 decode: input longer than ${String(MAX_DECODE_BYTES)} bytes`)
      }
      if (data.length % CODEC2_FRAME_BYTES !== 0) {
        throw new RangeError(
          `Codec2 decode: length is not a multiple of ${String(CODEC2_FRAME_BYTES)}`,
        )
      }
      if (data.length === 0) return new Int16Array(0)
      const { x, pcmPtr, bytesPtr } = await session(module)
      new Uint8Array(x.memory.buffer, bytesPtr, data.length).set(data)
      const n = x.c2_decode(data.length)
      if (n !== (data.length / CODEC2_FRAME_BYTES) * CODEC2_FRAME_SAMPLES) {
        throw new Error(`Codec2 decode failed (${String(n)})`)
      }
      return new Int16Array(x.memory.buffer, pcmPtr, n).slice()
    },
  }
}

let shared: Promise<Codec2> | undefined

/** Load the codec once; later callers share the promise. A failed load is retried. */
export function loadCodec2(): Promise<Codec2> {
  shared ??= (async () => {
    const res = await fetch(wasmUrl)
    if (!res.ok) throw new Error(`Codec2 wasm fetch failed: HTTP ${String(res.status)}`)
    return instantiateCodec2(await res.arrayBuffer())
  })().catch((err: unknown) => {
    shared = undefined
    throw err
  })
  return shared
}
