import { describe, expect, it, vi } from 'vitest'

import { startCapture } from './capture'
import { FakeCtx, FakeNode, begin, freshStream, ctx, expectReleased, gum, hide, ones, post, stream, useCaptureFakes } from './captureFakes'

useCaptureFakes()

describe('capturing', () => {
  it('stop flushes the last block, ends once, releases', async () => {
    const { cap, onEnd } = await begin()
    post(ones(2048))
    cap.stop()
    expect(stream.track.stops).toBeGreaterThan(0)
    expect(FakeNode.last.port.sent).toContain('flush')
    post(ones(100))
    FakeNode.last.port.onmessage?.({ data: { flushed: true } })
    cap.stop()
    cap.cancel()
    expect(onEnd).toHaveBeenCalledTimes(1)
    const [pcm, why] = onEnd.mock.calls[0] as [Int16Array, string]
    expect(why).toBe('stopped')
    expect(pcm.length).toBe(2148)
    expect(pcm[10]).toBe(16384)
    expectReleased()
  })

  it('stop still ends when the flush reply never comes', async () => {
    vi.useFakeTimers()
    const { cap, onEnd } = await begin()
    cap.stop()
    vi.advanceTimersByTime(300)
    expect(onEnd).toHaveBeenCalledTimes(1)
    expectReleased()
  })

  it('limit is exact in samples at 8 kHz and at 48 kHz', async () => {
    const { onEnd } = await begin({ maxSeconds: 1 })
    post(ones(5000))
    post(ones(5000))
    post(ones(5000))
    expect(onEnd).toHaveBeenCalledTimes(1)
    expect(onEnd.mock.calls[0]?.[1]).toBe('limit')
    expect((onEnd.mock.calls[0]?.[0] as Int16Array).length).toBe(8000)
    expectReleased()

    FakeCtx.all = []
    FakeCtx.rate = 48000
    freshStream()
    gum.mockResolvedValue(stream)
    const second = await begin({ maxSeconds: 0.5 })
    post(ones(30000))
    expect(second.onEnd).toHaveBeenCalledTimes(1)
    expect((second.onEnd.mock.calls[0]?.[0] as Int16Array).length).toBeLessThanOrEqual(4000)
    expect((second.onEnd.mock.calls[0]?.[0] as Int16Array).length).toBeGreaterThanOrEqual(3999)
  })

  it('cancel never calls onEnd, even for late blocks and flush replies', async () => {
    const { cap, onEnd } = await begin()
    post(ones(2048))
    cap.cancel()
    post(ones(2048))
    FakeNode.last.port.onmessage?.({ data: { flushed: true } })
    expect(onEnd).not.toHaveBeenCalled()
    expectReleased()
  })

  it('throttles level and time to about 15 per second', async () => {
    const onLevel = vi.fn()
    const onTime = vi.fn()
    const { cap } = await begin({ onLevel, onTime })
    for (let i = 0; i < 16; i++) post(ones(2048, 0.1)) // about 4 s at 8 kHz
    expect(onLevel.mock.calls.length).toBeLessThanOrEqual(16)
    expect(onLevel.mock.calls.length).toBeGreaterThan(0)
    // 4 s of audio must not give more than 15/s * 4 s + the first call.
    expect(onTime.mock.calls.length).toBeLessThanOrEqual(61)
    const lvl = onLevel.mock.calls[0]?.[0] as number
    expect(lvl).toBeGreaterThan(0)
    expect(lvl).toBeLessThanOrEqual(1)
    cap.cancel()
  })

  it('interrupts when the page is hidden and keeps the audio', async () => {
    const { onEnd } = await begin()
    post(ones(2048))
    hide('hidden')
    document.dispatchEvent(new Event('visibilitychange'))
    expect(onEnd).toHaveBeenCalledTimes(1)
    expect(onEnd.mock.calls[0]?.[1]).toBe('interrupted')
    expect((onEnd.mock.calls[0]?.[0] as Int16Array).length).toBe(2048)
    expectReleased()
  })

  it('interrupts when the track ends', async () => {
    const { onEnd } = await begin()
    stream.track.dispatchEvent(new Event('ended'))
    expect(onEnd.mock.calls[0]?.[1]).toBe('interrupted')
    expectReleased()
  })

  it('interrupts when the track stays muted, not on a short mute', async () => {
    vi.useFakeTimers()
    const { onEnd } = await begin()
    // A muted microphone still delivers (silent) blocks, so the no-block guard stays out of it.
    const advance = (ms: number): void => {
      for (let t = 0; t < ms; t += 250) {
        vi.advanceTimersByTime(250)
        post(ones(10, 0))
      }
    }
    stream.track.dispatchEvent(new Event('mute'))
    advance(500)
    stream.track.dispatchEvent(new Event('unmute'))
    advance(5000)
    expect(onEnd).not.toHaveBeenCalled()
    stream.track.dispatchEvent(new Event('mute'))
    advance(2500)
    expect(onEnd).toHaveBeenCalledTimes(1)
    expect(onEnd.mock.calls[0]?.[1]).toBe('interrupted')
    expectReleased()
  })

  it('resumes a context that is interrupted before the first block, and ends when none comes', async () => {
    vi.useFakeTimers()
    const { onEnd } = await begin()
    const before = ctx().resumed
    ctx().state = 'interrupted'
    ctx().dispatchEvent(new Event('statechange'))
    expect(ctx().resumed).toBe(before + 1)
    vi.advanceTimersByTime(2500)
    expect(onEnd).not.toHaveBeenCalled()
    vi.advanceTimersByTime(1000)
    expect(onEnd).toHaveBeenCalledTimes(1)
    expect(onEnd.mock.calls[0]?.[1]).toBe('interrupted')
    expectReleased()
  })

  it.each(['interrupted', 'suspended'])('never goes on with a hole: %s after the first block ends it', async (state) => {
    const { onEnd } = await begin()
    post(ones(2048))
    ctx().state = state
    ctx().dispatchEvent(new Event('statechange'))
    expect(onEnd).toHaveBeenCalledTimes(1)
    expect(onEnd.mock.calls[0]?.[1]).toBe('interrupted')
    expect((onEnd.mock.calls[0]?.[0] as Int16Array).length).toBe(2048)
    expectReleased()
  })

  it('goes on recording when the interrupted context runs again', async () => {
    vi.useFakeTimers()
    const { cap, onEnd } = await begin()
    ctx().state = 'interrupted'
    ctx().dispatchEvent(new Event('statechange'))
    vi.advanceTimersByTime(1000)
    ctx().state = 'running'
    ctx().dispatchEvent(new Event('statechange'))
    for (let i = 0; i < 6; i++) {
      vi.advanceTimersByTime(1000)
      post(ones(10))
    }
    expect(onEnd).not.toHaveBeenCalled()
    cap.cancel()
  })

  it('a track that is already muted at the start ends the recording after the grace time', async () => {
    vi.useFakeTimers()
    stream.track.muted = true
    const { onEnd } = await begin()
    for (let t = 0; t < 1500; t += 250) {
      vi.advanceTimersByTime(250)
      post(ones(10, 0))
    }
    expect(onEnd).not.toHaveBeenCalled()
    for (let t = 0; t < 1000; t += 250) {
      vi.advanceTimersByTime(250)
      post(ones(10, 0))
    }
    expect(onEnd).toHaveBeenCalledTimes(1)
    expect(onEnd.mock.calls[0]?.[1]).toBe('interrupted')
    expectReleased()
  })

  it('a track that is muted at the start and unmutes in time keeps recording', async () => {
    vi.useFakeTimers()
    stream.track.muted = true
    const { cap, onEnd } = await begin()
    vi.advanceTimersByTime(1000)
    stream.track.muted = false
    stream.track.dispatchEvent(new Event('unmute'))
    for (let i = 0; i < 6; i++) {
      vi.advanceTimersByTime(1000)
      post(ones(10))
    }
    expect(onEnd).not.toHaveBeenCalled()
    cap.cancel()
  })

  it('wires microphone -> worklet node -> destination, and unwires on the end', async () => {
    const { cap } = await begin()
    const source = ctx().sources[0]
    try {
      expect(source?.connect).toHaveBeenCalledTimes(1)
      expect(source?.connect).toHaveBeenCalledWith(FakeNode.last)
      expect(FakeNode.last.connect).toHaveBeenCalledTimes(1)
      expect(FakeNode.last.connect).toHaveBeenCalledWith(ctx().destination)
      expect(source?.disconnect).not.toHaveBeenCalled()
    } finally {
      cap.cancel()
    }
    expect(source?.disconnect).toHaveBeenCalledTimes(1)
    expect(FakeNode.last.disconnect).toHaveBeenCalledTimes(1)
  })

  it('interrupts when the context is closed', async () => {
    const { onEnd } = await begin()
    ctx().state = 'closed'
    ctx().dispatchEvent(new Event('statechange'))
    expect(onEnd).toHaveBeenCalledTimes(1)
    expect(onEnd.mock.calls[0]?.[1]).toBe('interrupted')
    expectReleased()
  })

  it.each([8000, 11025, 16000, 22050, 32000, 44100, 48000])(
    'never hands over more than maxSeconds at 8 kHz (device rate %d)',
    async (rate) => {
      FakeCtx.rate = rate
      const max = 0.50004 // not a whole number of output samples: input rounds up, output down
      const { onEnd } = await begin({ maxSeconds: max })
      post(ones(rate)) // twice the limit in one block
      expect(onEnd).toHaveBeenCalledTimes(1)
      expect((onEnd.mock.calls[0]?.[0] as Int16Array).length).toBeLessThanOrEqual(
        Math.floor(max * 8000),
      )
    },
  )

  it('an abort during the recording cancels it without onEnd', async () => {
    const ac = new AbortController()
    const { onEnd } = await begin({ signal: ac.signal })
    post(ones(2048))
    ac.abort()
    post(ones(2048))
    expect(onEnd).not.toHaveBeenCalled()
    expectReleased()
  })

  it('a second stop() does not flush or arm the timer again', async () => {
    vi.useFakeTimers()
    const { cap, onEnd } = await begin()
    cap.stop()
    vi.advanceTimersByTime(150)
    cap.stop()
    expect(FakeNode.last.port.sent.filter((m) => m === 'flush')).toHaveLength(1)
    // 150 + 100 ms: a second stop() that re-armed the timer would still be waiting.
    vi.advanceTimersByTime(100)
    expect(onEnd).toHaveBeenCalledTimes(1)
  })

  it('ends with what it has when the context never delivers a block', async () => {
    vi.useFakeTimers()
    const { onEnd } = await begin()
    ctx().state = 'suspended'
    vi.advanceTimersByTime(2500)
    expect(onEnd).not.toHaveBeenCalled()
    vi.advanceTimersByTime(1000)
    expect(onEnd).toHaveBeenCalledTimes(1)
    expect(onEnd.mock.calls[0]?.[1]).toBe('interrupted')
    expect((onEnd.mock.calls[0]?.[0] as Int16Array).length).toBe(0)
    expectReleased()
  })

  it('the no-block guard keeps the audio that arrived before the silence', async () => {
    vi.useFakeTimers()
    const { onEnd } = await begin()
    post(ones(2048))
    vi.advanceTimersByTime(3500)
    expect(onEnd.mock.calls[0]?.[1]).toBe('interrupted')
    expect((onEnd.mock.calls[0]?.[0] as Int16Array).length).toBe(2048)
  })

  it('blocks that keep coming reset the no-block guard', async () => {
    vi.useFakeTimers()
    const { cap, onEnd } = await begin()
    for (let i = 0; i < 6; i++) {
      vi.advanceTimersByTime(2000)
      post(ones(10))
    }
    expect(onEnd).not.toHaveBeenCalled()
    cap.cancel()
  })

  it('stops at the hard limit even when only a trickle of samples arrives', async () => {
    vi.useFakeTimers()
    const { onEnd } = await begin({ maxSeconds: 10 })
    for (let t = 0; t < 12; t++) {
      vi.advanceTimersByTime(1000)
      post(ones(10))
    }
    expect(onEnd).not.toHaveBeenCalled()
    for (let t = 0; t < 6 && onEnd.mock.calls.length === 0; t++) {
      vi.advanceTimersByTime(1000)
      post(ones(10))
    }
    expect(onEnd).toHaveBeenCalledTimes(1)
    expect(onEnd.mock.calls[0]?.[1]).toBe('interrupted')
    expectReleased()
  })

  it('resumes an already interrupted context, and ends it after NO_BLOCK_MS without audio', async () => {
    vi.useFakeTimers()
    const onEnd = vi.fn()
    const p = startCapture({ maxSeconds: 5, onEnd })
    ctx().state = 'interrupted' // the permission prompt did it; no statechange event follows
    const cap = await p
    expect(ctx().resumed).toBe(2) // once in the tap, once after the permission
    vi.advanceTimersByTime(10)
    expect(ctx().resumed).toBe(3) // the first look at the state resumes it again
    expect(onEnd).not.toHaveBeenCalled()
    vi.advanceTimersByTime(3500)
    expect(onEnd).toHaveBeenCalledTimes(1)
    expect(onEnd.mock.calls[0]?.[1]).toBe('interrupted')
    expectReleased()
    cap.cancel()
  })

  it.each(['onLevel', 'onTime'] as const)(
    'still ends at the limit when %s throws on the last block',
    async (name) => {
      const { onEnd } = await begin({
        maxSeconds: 1,
        [name]: () => {
          throw new Error('ui')
        },
      })
      try {
        post(ones(8000))
      } catch {
        // The handler may rethrow; the end must have happened anyway.
      }
      expect(onEnd).toHaveBeenCalledTimes(1)
      expect(onEnd.mock.calls[0]?.[1]).toBe('limit')
      expectReleased()
    },
  )

  it('a finished capture frees the slot for the next one', async () => {
    const { cap } = await begin()
    cap.cancel()
    FakeCtx.all = []
    freshStream()
    gum.mockResolvedValue(stream)
    const next = await begin()
    next.cap.cancel()
    expectReleased()
  })
})

