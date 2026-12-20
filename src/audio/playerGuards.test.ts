import { afterEach, describe, expect, it, vi } from 'vitest'

const active = vi.hoisted(() => ({ value: false }))
vi.mock('./capture', () => ({ captureActive: () => active.value }))

import { playPcm8k, stopPlayback } from './player'
import { FakeCtx, pending, tick, useFakeAudio } from './playerFakes'

useFakeAudio()
afterEach(() => {
  active.value = false
  Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true })
})

describe('playback while a recording holds the microphone', () => {
  it('is refused: no context, duration 0, onEnd once, no throw', async () => {
    active.value = true
    const onEnd = vi.fn()
    const pb = await playPcm8k(new Int16Array(80), { onEnd })
    await tick()
    expect(FakeCtx.all).toHaveLength(0)
    expect(pb.duration).toBe(0)
    expect(onEnd).toHaveBeenCalledTimes(1)
    pb.stop()
    expect(onEnd).toHaveBeenCalledTimes(1)
  })

  it('does not touch a playback that already runs', async () => {
    const first = vi.fn()
    await playPcm8k(new Int16Array(80), { onEnd: first })
    active.value = true
    await playPcm8k(new Int16Array(80), { onEnd: vi.fn() })
    expect(first).not.toHaveBeenCalled()
    stopPlayback()
    expect(first).toHaveBeenCalledTimes(1)
  })

  it('plays again once the microphone is free', async () => {
    active.value = true
    await playPcm8k(new Int16Array(80), { onEnd: vi.fn() })
    active.value = false
    await playPcm8k(new Int16Array(80), { onEnd: vi.fn() })
    expect(FakeCtx.all).toHaveLength(1)
    expect(FakeCtx.all[0]?.source.started).toBe(true)
  })
})

describe('playback that is cut off after the start', () => {
  async function playing(): Promise<{ ctx: FakeCtx; onEnd: ReturnType<typeof vi.fn>; onTime: ReturnType<typeof vi.fn> }> {
    vi.useFakeTimers()
    const onEnd = vi.fn()
    const onTime = vi.fn()
    await playPcm8k(new Int16Array(16000), { onEnd, onTime })
    const ctx = FakeCtx.all[0]
    return { ctx, onEnd, onTime }
  }
  function expectReleased(ctx: FakeCtx, onEnd: ReturnType<typeof vi.fn>, onTime: ReturnType<typeof vi.fn>): void {
    expect(onEnd).toHaveBeenCalledTimes(1)
    expect(ctx.closed).toBe(1)
    expect(ctx.source.stopped).toBe(1)
    onTime.mockClear()
    vi.advanceTimersByTime(1000)
    expect(onTime).not.toHaveBeenCalled() // the interval is gone
  }

  it.each(['interrupted', 'suspended', 'closed'])('stops and releases when the context is %s', async (state) => {
    const { ctx, onEnd, onTime } = await playing()
    ctx.state = state
    ctx.dispatchEvent(new Event('statechange'))
    expectReleased(ctx, onEnd, onTime)
  })

  it('keeps playing on a statechange that leaves it running', async () => {
    const { ctx, onEnd } = await playing()
    ctx.dispatchEvent(new Event('statechange'))
    expect(onEnd).not.toHaveBeenCalled()
    expect(ctx.closed).toBe(0)
  })

  it('stops when the page is hidden, not when it becomes visible', async () => {
    const { ctx, onEnd, onTime } = await playing()
    document.dispatchEvent(new Event('visibilitychange'))
    expect(onEnd).not.toHaveBeenCalled()
    Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true })
    document.dispatchEvent(new Event('visibilitychange'))
    expectReleased(ctx, onEnd, onTime)
  })

  it('stops on pagehide', async () => {
    const { ctx, onEnd, onTime } = await playing()
    window.dispatchEvent(new Event('pagehide'))
    expectReleased(ctx, onEnd, onTime)
  })

  it('stops listening to the page when the playback is over', async () => {
    const remove = vi.spyOn(document, 'removeEventListener')
    const removeWin = vi.spyOn(window, 'removeEventListener')
    const { ctx, onEnd } = await playing()
    const removeCtx = vi.spyOn(ctx, 'removeEventListener')
    ctx.source.onended?.()
    expect(onEnd).toHaveBeenCalledTimes(1)
    expect(remove).toHaveBeenCalledWith('visibilitychange', expect.any(Function))
    expect(removeWin).toHaveBeenCalledWith('pagehide', expect.any(Function))
    expect(removeCtx).toHaveBeenCalledWith('statechange', expect.any(Function))
    remove.mockRestore()
    removeWin.mockRestore()
  })
})

describe('cut off while the content is still loading', () => {
  it.each(['interrupted', 'hidden'])('%s: ends once and releases', async (how) => {
    const onEnd = vi.fn()
    const pcm = pending()
    const started = playPcm8k(pcm.promise, { onEnd })
    await tick()
    if (how === 'hidden') Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true })
    else FakeCtx.all[0].state = how
    pcm.resolve(new Int16Array(80))
    await started
    await tick()
    expect(onEnd).toHaveBeenCalledTimes(1)
    expect(FakeCtx.all[0].closed).toBe(1)
  })
})

describe('a stop while the context has not started yet', () => {
  it('lets a waiting start go on at once instead of hanging', async () => {
    FakeCtx.initialState = 'suspended'
    const onEnd = vi.fn()
    const pcm = pending()
    const p = playPcm8k(pcm.promise, { onEnd })
    pcm.resolve(new Int16Array(80))
    await tick() // the PCM is in, the context still does not run
    stopPlayback()
    const outcome = await Promise.race([p.then(() => 'resolved'), tick().then(() => 'hanging')])
    expect(outcome).toBe('resolved')
    await tick()
    expect(onEnd).toHaveBeenCalledTimes(1)
    expect(FakeCtx.all[0]?.source.started).toBe(false)
  })
})
