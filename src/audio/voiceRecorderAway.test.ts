import { afterEach, describe, expect, it, vi } from 'vitest'

import type { Codec2 } from './codec2'
import { end, fake, recording, settle, setVisibility } from './voiceRecorderFakes'
import { VoiceRecorder } from './voiceRecorder'

afterEach(() => {
  setVisibility('visible')
})

describe('the limit of a recording', () => {
  it('stays the limit it started with when setLimit() changes during the recording', async () => {
    const f = fake()
    const r = await recording(f)
    r.setLimit(0)
    expect(r.getSnapshot().limitMs).toBe(4000)
    await end(f, 8000)
    const s = r.getSnapshot()
    expect(s).toMatchObject({ state: 'ready', problem: null })
    expect(s.result?.data.length).toBe(25 * 6)
    expect(s.limitMs).toBe(4000)
  })

  it('a smaller new limit does not cut a recording that is running either', async () => {
    const f = fake()
    const r = await recording(f)
    r.setLimit(60)
    await end(f, 8000)
    expect(r.getSnapshot().result?.data.length).toBe(25 * 6)
  })

  it('keeps limitMs while encoding, and shows the new limit once idle', async () => {
    const f = fake()
    let release: (c: Codec2) => void = () => undefined
    f.deps.loadCodec = () =>
      new Promise<Codec2>((res) => {
        release = res
      })
    const r = await recording(f)
    void end(f, 8000)
    await settle()
    expect(r.getSnapshot().state).toBe('encoding')
    r.setLimit(60)
    expect(r.getSnapshot().limitMs).toBe(4000)
    release({
      encode: (p) => Promise.resolve(new Uint8Array((p.length / 320) * 6)),
      decode: (d) => Promise.resolve(new Int16Array((d.length / 6) * 320)),
    })
    await settle()
    r.reset()
    expect(r.getSnapshot().limitMs).toBe(400)
  })

  it('setLimit() while idle updates limitMs and notifies once; the same limit is silent', () => {
    const r = new VoiceRecorder(600, fake().deps)
    const cb = vi.fn()
    r.subscribe(cb)
    r.setLimit(300)
    expect(r.getSnapshot().limitMs).toBe(2000)
    expect(cb).toHaveBeenCalledTimes(1)
    r.setLimit(300)
    expect(cb).toHaveBeenCalledTimes(1)
  })
})

describe('an all-zero recording', () => {
  it('ends as silent, not as ready, and never reaches the encoder', async () => {
    const f = fake()
    const encode = vi.fn((p: Int16Array) => Promise.resolve(new Uint8Array(p.length / 320)))
    f.deps.loadCodec = () => Promise.resolve({ encode, decode: vi.fn() })
    const r = await recording(f)
    f.opts[0].onEnd(new Int16Array(8000), 'stopped')
    await settle()
    expect(r.getSnapshot()).toMatchObject({ state: 'failed', problem: 'silent', result: null })
    expect(encode).not.toHaveBeenCalled()
  })

  it('one non-zero sample is enough for ready', async () => {
    const f = fake()
    const r = await recording(f)
    const pcm = new Int16Array(8000)
    pcm[7999] = 1
    f.opts[0].onEnd(pcm, 'stopped')
    await settle()
    expect(r.getSnapshot().state).toBe('ready')
  })
})

describe('while encoding', () => {
  function slow(f: ReturnType<typeof fake>): { finish(ok: boolean): void } {
    let finish: (ok: boolean) => void = () => undefined
    f.deps.loadCodec = () =>
      new Promise<Codec2>((res, rej) => {
        finish = (ok) => {
          if (!ok) {
            rej(new Error('late'))
            return
          }
          res({
            encode: (p) => Promise.resolve(new Uint8Array((p.length / 320) * 6)),
            decode: (d) => Promise.resolve(new Int16Array((d.length / 6) * 320)),
          })
        }
      })
    return { finish: (ok) => finish(ok) }
  }

  it('start() is ignored', async () => {
    const f = fake()
    slow(f)
    const r = await recording(f)
    void end(f, 8000)
    await settle()
    expect(r.getSnapshot().state).toBe('encoding')
    await r.start()
    expect(r.getSnapshot().state).toBe('encoding')
    expect(f.opts).toHaveLength(1)
  })

  it('a reset during encoding drops a result that arrives later', async () => {
    const f = fake()
    const codec = slow(f)
    const r = await recording(f)
    void end(f, 8000)
    await settle()
    r.reset()
    codec.finish(true)
    await settle()
    expect(r.getSnapshot()).toMatchObject({ state: 'idle', result: null })
  })

  it('a reset during encoding drops a failure that arrives later', async () => {
    const f = fake()
    const codec = slow(f)
    const r = await recording(f)
    void end(f, 8000)
    await settle()
    r.reset()
    codec.finish(false)
    await settle()
    expect(r.getSnapshot()).toMatchObject({ state: 'idle', problem: null })
  })

  it('a newer recording is not overwritten by the older encoding', async () => {
    const f = fake()
    const codec = slow(f)
    const r = await recording(f)
    const first = f.opts[0]
    first.onEnd(new Int16Array(8000).fill(100), 'stopped')
    await settle()
    r.reset()
    void r.start()
    codec.finish(true)
    await settle()
    expect(r.getSnapshot().state).toBe('starting')
  })
})

describe('pagehide', () => {
  it('while recording stops it and keeps the audio as interrupted', async () => {
    const f = fake()
    const r = await recording(f)
    window.dispatchEvent(new Event('pagehide'))
    expect(f.handle.stop).toHaveBeenCalled()
    await end(f, 8000)
    expect(r.getSnapshot()).toMatchObject({ state: 'ready', problem: 'interrupted' })
  })

  it('while the permission is open aborts and fails as interrupted', async () => {
    const f = fake()
    const r = new VoiceRecorder(600, f.deps)
    void r.start()
    window.dispatchEvent(new Event('pagehide'))
    expect(f.opts[0].signal?.aborted).toBe(true)
    expect(r.getSnapshot()).toMatchObject({ state: 'failed', problem: 'interrupted' })
  })

  it('is no longer heard once the recording is over', async () => {
    const f = fake()
    await recording(f)
    await end(f, 8000)
    f.handle.stop.mockClear()
    window.dispatchEvent(new Event('pagehide'))
    expect(f.handle.stop).not.toHaveBeenCalled()
  })

  it('a visibilitychange to visible does not stop a recording', async () => {
    const f = fake()
    await recording(f)
    document.dispatchEvent(new Event('visibilitychange'))
    expect(f.handle.stop).not.toHaveBeenCalled()
  })
})
