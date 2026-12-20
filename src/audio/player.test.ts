import { describe, expect, it, vi } from 'vitest'

import { playPcm8k, stopPlayback } from './player'
import { FakeCtx, pending, tick, useFakeAudio } from './playerFakes'

useFakeAudio()

describe('playPcm8k', () => {
  it('creates and resumes the context synchronously, plays at 8 kHz', async () => {
    const onEnd = vi.fn()
    const p = playPcm8k(Int16Array.of(16384, -32768), { onEnd })
    expect(FakeCtx.all).toHaveLength(1)
    expect(FakeCtx.all[0]?.resumed).toBe(1)
    const pb = await p
    const ctx = FakeCtx.all[0]
    expect(ctx.buffers[0]?.rate).toBe(8000)
    expect(Array.from(ctx.buffers[0]?.data ?? [])).toEqual([0.5, -1])
    expect(ctx.source.started).toBe(true)
    expect(pb.duration).toBe(2 / 8000)
  })

  it('ends once on natural end and closes the context', async () => {
    const onEnd = vi.fn()
    const pb = await playPcm8k(new Int16Array(80), { onEnd })
    const ctx = FakeCtx.all[0]
    ctx.source.onended?.()
    pb.stop()
    expect(onEnd).toHaveBeenCalledTimes(1)
    expect(ctx.closed).toBe(1)
  })

  it('ends once after stop()', async () => {
    const onEnd = vi.fn()
    const pb = await playPcm8k(new Int16Array(80), { onEnd })
    const ctx = FakeCtx.all[0]
    pb.stop()
    pb.stop()
    ctx.source.onended?.()
    expect(onEnd).toHaveBeenCalledTimes(1)
    expect(ctx.source.stopped).toBe(1)
    expect(ctx.closed).toBe(1)
  })

  it('a new playback stops the old one, whose onEnd fires once', async () => {
    const first = vi.fn()
    const second = vi.fn()
    await playPcm8k(new Int16Array(80), { onEnd: first })
    await playPcm8k(new Int16Array(80), { onEnd: second })
    expect(first).toHaveBeenCalledTimes(1)
    expect(second).not.toHaveBeenCalled()
    expect(FakeCtx.all[0]?.closed).toBe(1)
    expect(FakeCtx.all[1]?.closed).toBe(0)
  })

  it('reports time while playing and stops reporting after the end', async () => {
    vi.useFakeTimers()
    const onTime = vi.fn()
    const pcm = pending()
    const playing = playPcm8k(pcm.promise, { onTime, onEnd: vi.fn() })
    FakeCtx.all[0].currentTime = 1 // the context runs while the message still loads
    pcm.resolve(new Int16Array(8000))
    const pb = await playing
    FakeCtx.all[0].currentTime = 1.25
    vi.advanceTimersByTime(100)
    expect(onTime).toHaveBeenLastCalledWith(0.25)
    pb.stop()
    onTime.mockClear()
    vi.advanceTimersByTime(500)
    expect(onTime).not.toHaveBeenCalled()
  })

  it('empty pcm ends without creating a context', async () => {
    const onEnd = vi.fn()
    const pb = await playPcm8k(new Int16Array(0), { onEnd })
    await Promise.resolve()
    expect(onEnd).toHaveBeenCalledTimes(1)
    expect(pb.duration).toBe(0)
    expect(FakeCtx.all).toHaveLength(0)
  })
})

describe('playPcm8k with PCM still loading', () => {
  it('creates and resumes the context before the PCM arrives; duration is right after', async () => {
    const pcm = pending()
    const onEnd = vi.fn()
    const p = playPcm8k(pcm.promise, { onEnd })
    expect(FakeCtx.all).toHaveLength(1)
    expect(FakeCtx.all[0]?.resumed).toBe(1)
    expect(FakeCtx.all[0]?.source.started).toBe(false)
    pcm.resolve(new Int16Array(4000))
    const pb = await p
    expect(pb.duration).toBe(0.5)
    expect(FakeCtx.all[0]?.source.started).toBe(true)
    pb.stop()
    expect(onEnd).toHaveBeenCalledTimes(1)
  })

  it('a newer playback stops the loading one: context freed at once, onEnd once after load', async () => {
    const pcm = pending()
    const first = vi.fn()
    const p1 = playPcm8k(pcm.promise, { onEnd: first })
    const second = vi.fn()
    await playPcm8k(new Int16Array(80), { onEnd: second })
    expect(FakeCtx.all[0]?.closed).toBe(1)
    expect(FakeCtx.all[0]?.source.started).toBe(false)
    expect(FakeCtx.all[1]?.closed).toBe(0)
    pcm.resolve(new Int16Array(80))
    const pb = await p1
    await tick()
    expect(pb.duration).toBe(0.01)
    expect(first).toHaveBeenCalledTimes(1)
    expect(second).not.toHaveBeenCalled()
    expect(FakeCtx.all[0]?.source.started).toBe(false)
  })

  it('a rejected PCM promise rejects, releases everything and never calls onEnd', async () => {
    const pcm = pending()
    const onEnd = vi.fn()
    const p = playPcm8k(pcm.promise, { onEnd })
    pcm.reject(new Error('decode failed'))
    await expect(p).rejects.toThrow('decode failed')
    await tick()
    expect(FakeCtx.all[0]?.closed).toBe(1)
    expect(onEnd).not.toHaveBeenCalled()
    // Not stuck as the current playback.
    const next = vi.fn()
    await playPcm8k(new Int16Array(80), { onEnd: next })
    expect(onEnd).not.toHaveBeenCalled()
  })

  it('a rejection after stop() still rejects without onEnd', async () => {
    const pcm = pending()
    const onEnd = vi.fn()
    const p = playPcm8k(pcm.promise, { onEnd })
    await playPcm8k(new Int16Array(80), { onEnd: vi.fn() })
    pcm.reject(new Error('late'))
    await expect(p).rejects.toThrow('late')
    expect(onEnd).not.toHaveBeenCalled()
  })

  it('rejects and releases when the context does not run within about 2 s', async () => {
    vi.useFakeTimers()
    FakeCtx.initialState = 'suspended'
    const onEnd = vi.fn()
    const p = playPcm8k(Promise.resolve(new Int16Array(80)), { onEnd })
    const outcome = p.then(
      () => 'resolved',
      (e: unknown) => e,
    )
    await vi.advanceTimersByTimeAsync(1900)
    expect(FakeCtx.all[0]?.closed).toBe(0)
    await vi.advanceTimersByTimeAsync(300)
    expect(await outcome).toBeInstanceOf(Error)
    expect(FakeCtx.all[0]?.closed).toBe(1)
    expect(FakeCtx.all[0]?.source.started).toBe(false)
    expect(onEnd).not.toHaveBeenCalled()
  })

  it('waits for a context that starts running in time', async () => {
    vi.useFakeTimers()
    FakeCtx.initialState = 'suspended'
    const p = playPcm8k(Promise.resolve(new Int16Array(80)), { onEnd: vi.fn() })
    await vi.advanceTimersByTimeAsync(1000)
    expect(FakeCtx.all[0]?.source.started).toBe(false)
    const ctx = FakeCtx.all[0]
    ctx.state = 'running'
    ctx.dispatchEvent(new Event('statechange'))
    const pb = await p
    expect(ctx.source.started).toBe(true)
    await vi.advanceTimersByTimeAsync(5000)
    expect(ctx.closed).toBe(0)
    pb.stop()
  })
})

describe('playPcm8k audio session', () => {
  it('is playback while playing and auto afterwards', async () => {
    const session = { type: 'auto' }
    Object.defineProperty(navigator, 'audioSession', { value: session, configurable: true })
    const pb = await playPcm8k(new Int16Array(80), { onEnd: vi.fn() })
    expect(session.type).toBe('playback')
    pb.stop()
    expect(session.type).toBe('auto')
  })

  it('goes back to auto when the PCM fails', async () => {
    const session = { type: 'auto' }
    Object.defineProperty(navigator, 'audioSession', { value: session, configurable: true })
    const pcm = pending()
    const p = playPcm8k(pcm.promise, { onEnd: vi.fn() })
    pcm.reject(new Error('x'))
    await expect(p).rejects.toThrow('x')
    expect(session.type).toBe('auto')
  })

  it('works where the API does not exist', async () => {
    const pb = await playPcm8k(new Int16Array(80), { onEnd: vi.fn() })
    pb.stop()
    expect('audioSession' in navigator).toBe(false)
  })
})

describe('playPcm8k start timer', () => {
  it('does not count a slow load: a running context waits for the PCM', async () => {
    vi.useFakeTimers()
    const pcm = pending()
    const p = playPcm8k(pcm.promise, { onEnd: vi.fn() })
    await vi.advanceTimersByTimeAsync(10_000)
    expect(FakeCtx.all[0]?.closed).toBe(0)
    pcm.resolve(new Int16Array(80))
    const pb = await p
    expect(FakeCtx.all[0]?.source.started).toBe(true)
    pb.stop()
  })

  it('a context that starts at 1.5 s is no longer watched when the PCM comes at 5 s', async () => {
    vi.useFakeTimers()
    FakeCtx.initialState = 'suspended'
    const pcm = pending()
    const p = playPcm8k(pcm.promise, { onEnd: vi.fn() })
    await vi.advanceTimersByTimeAsync(1500)
    const ctx = FakeCtx.all[0]
    ctx.state = 'running'
    ctx.dispatchEvent(new Event('statechange'))
    await vi.advanceTimersByTimeAsync(3500)
    expect(ctx.closed).toBe(0)
    pcm.resolve(new Int16Array(80))
    const pb = await p
    expect(ctx.source.started).toBe(true)
    pb.stop()
  })

  it('a context that never runs fails at 2 s even while the PCM still loads', async () => {
    vi.useFakeTimers()
    FakeCtx.initialState = 'suspended'
    const p = playPcm8k(pending().promise, { onEnd: vi.fn() })
    const outcome = p.then(
      () => 'resolved',
      (e: unknown) => e,
    )
    await vi.advanceTimersByTimeAsync(2100)
    expect(await outcome).toBeInstanceOf(Error)
    expect(FakeCtx.all[0]?.closed).toBe(1)
  })
})

describe('stopPlayback', () => {
  it('stops the running playback, onEnd once', async () => {
    const onEnd = vi.fn()
    await playPcm8k(new Int16Array(80), { onEnd })
    stopPlayback()
    stopPlayback()
    expect(onEnd).toHaveBeenCalledTimes(1)
    expect(FakeCtx.all[0]?.closed).toBe(1)
  })

  it('frees the context of a playback that is still loading', async () => {
    const pcm = pending()
    const onEnd = vi.fn()
    const p = playPcm8k(pcm.promise, { onEnd })
    stopPlayback()
    expect(FakeCtx.all[0]?.closed).toBe(1)
    pcm.resolve(new Int16Array(80))
    await p
    expect(FakeCtx.all[0]?.source.started).toBe(false)
  })

  it('does nothing when nothing plays', () => {
    expect(() => {
      stopPlayback()
    }).not.toThrow()
  })
})
