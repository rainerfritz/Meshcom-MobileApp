import { afterEach, describe, expect, it, vi } from 'vitest'

import { CaptureError } from './capture'
import { end, fake, recording, settle } from './voiceRecorderFakes'
import { VoiceRecorder, limitFrames } from './voiceRecorder'

afterEach(() => {
  Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true })
})

describe('limitFrames', () => {
  it('uses whole frames and caps at 9000 bytes', () => {
    expect(limitFrames(599)).toBe(99)
    expect(limitFrames(100000)).toBe(1500)
    expect(limitFrames(5)).toBe(0)
    expect(limitFrames(Number.NaN)).toBe(0)
  })
})

describe('VoiceRecorder', () => {
  it('goes idle -> starting -> recording -> encoding -> ready with a decoded result', async () => {
    const f = fake()
    const r = new VoiceRecorder(600, f.deps)
    expect(r.getSnapshot().state).toBe('idle')
    expect(r.getSnapshot().limitMs).toBe(4000)
    void r.start()
    expect(r.getSnapshot().state).toBe('starting')
    expect(f.stopPlayback).toHaveBeenCalled()
    expect(f.opts[0].maxSeconds).toBe(4)
    f.grant()
    await settle()
    expect(r.getSnapshot().state).toBe('recording')
    f.opts[0].onLevel?.(0.4)
    f.opts[0].onTime?.(1.5)
    expect(r.getSnapshot()).toMatchObject({ level: 0.4, elapsedMs: 1500 })
    r.stop()
    expect(f.handle.stop).toHaveBeenCalled()
    await end(f, 8000)
    const s = r.getSnapshot()
    expect(s.state).toBe('ready')
    expect(s.problem).toBeNull()
    expect(s.result?.data.length).toBe(25 * 6)
    expect(s.result?.pcm.length).toBe(25 * 320)
    expect(s.result?.durationMs).toBe(1000)
  })

  it('caps the encoded size at the limit when the limit was reached', async () => {
    const f = fake()
    const r = await recording(f, 60)
    await end(f, 8000, 'limit')
    expect(r.getSnapshot().result?.data.length).toBe(60)
  })

  it('too short is a problem value', async () => {
    const f = fake()
    const r = await recording(f)
    await end(f, 100)
    expect(r.getSnapshot()).toMatchObject({ state: 'failed', problem: 'too_short' })
  })

  it('an interruption keeps the audio and reports interrupted', async () => {
    const f = fake()
    const r = await recording(f)
    await end(f, 8000, 'interrupted')
    expect(r.getSnapshot()).toMatchObject({ state: 'ready', problem: 'interrupted' })
    expect(r.getSnapshot().result).not.toBeNull()
  })

  it('an encoder failure is encode_failed', async () => {
    const f = fake()
    f.deps.loadCodec = () => Promise.reject(new Error('wasm'))
    const r = await recording(f)
    await end(f, 8000)
    expect(r.getSnapshot()).toMatchObject({ state: 'failed', problem: 'encode_failed' })
  })

  it.each([
    ['denied', 'no_permission'],
    ['no_microphone', 'no_microphone'],
    ['busy', 'busy'],
    ['hidden', 'interrupted'],
    ['insecure', 'not_supported'],
    ['unsupported', 'not_supported'],
  ] as const)('maps capture problem %s to %s', async (cp, vp) => {
    const f = fake()
    const r = new VoiceRecorder(600, f.deps)
    void r.start()
    f.reject(new CaptureError(cp))
    await settle()
    expect(r.getSnapshot()).toMatchObject({ state: 'failed', problem: vp })
    expect(f.streams.open).toBe(0)
  })

  it('not supported fails without touching the microphone', async () => {
    const f = fake('unsupported')
    const r = new VoiceRecorder(600, f.deps)
    await r.start()
    expect(r.getSnapshot()).toMatchObject({ state: 'failed', problem: 'not_supported' })
    expect(f.opts).toHaveLength(0)
  })

  it('a limit below one frame is not recordable', async () => {
    const f = fake()
    const r = new VoiceRecorder(3, f.deps)
    await r.start()
    expect(r.getSnapshot().problem).toBe('not_supported')
    expect(f.opts).toHaveLength(0)
  })

  it('start twice does not open a second stream', async () => {
    const f = fake()
    const r = new VoiceRecorder(600, f.deps)
    void r.start()
    void r.start()
    expect(f.opts).toHaveLength(1)
    f.grant()
    await settle()
    void r.start()
    expect(f.opts).toHaveLength(1)
  })
})

describe('VoiceRecorder release paths', () => {
  it('stop while starting aborts, releases, and drops a late grant', async () => {
    const f = fake()
    const r = new VoiceRecorder(600, f.deps)
    void r.start()
    r.stop()
    expect(r.getSnapshot().state).toBe('idle')
    expect(f.opts[0].signal?.aborted).toBe(true)
    expect(f.streams.open).toBe(0)
    f.grant() // the permission was answered after the abort
    await settle()
    expect(f.handle.cancel).toHaveBeenCalled()
    expect(r.getSnapshot().state).toBe('idle')
  })

  it('reset while recording cancels the capture', async () => {
    const f = fake()
    const r = await recording(f)
    r.reset()
    expect(f.handle.cancel).toHaveBeenCalled()
    expect(f.streams.open).toBe(0)
    expect(r.getSnapshot().state).toBe('idle')
    await end(f, 8000) // a late end does nothing
    expect(r.getSnapshot().state).toBe('idle')
  })

  it('dispose (unmount) releases the microphone', async () => {
    const f = fake()
    const r = await recording(f)
    r.dispose()
    expect(f.handle.cancel).toHaveBeenCalled()
    expect(f.streams.open).toBe(0)
  })

  it('page hidden while recording stops it and keeps the audio as interrupted', async () => {
    const f = fake()
    const r = await recording(f)
    Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true })
    document.dispatchEvent(new Event('visibilitychange'))
    expect(f.handle.stop).toHaveBeenCalled()
    await end(f, 8000) // capture reports a plain stop
    expect(r.getSnapshot()).toMatchObject({ state: 'ready', problem: 'interrupted' })
  })

  it('app paused while recording stops it', async () => {
    const f = fake()
    await recording(f)
    document.dispatchEvent(new Event('pause'))
    expect(f.handle.stop).toHaveBeenCalled()
  })

  it('app paused while the permission is open is ignored (Android pauses for the dialog)', async () => {
    const f = fake()
    const r = new VoiceRecorder(600, f.deps)
    void r.start()
    document.dispatchEvent(new Event('pause'))
    expect(f.opts[0].signal?.aborted).toBe(false)
    expect(r.getSnapshot().state).toBe('starting')
    f.grant()
    await settle()
    expect(r.getSnapshot().state).toBe('recording')
    expect(f.handle.cancel).not.toHaveBeenCalled()
  })

  it('page hidden while the permission is open aborts and releases', async () => {
    const f = fake()
    const r = new VoiceRecorder(600, f.deps)
    void r.start()
    Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true })
    document.dispatchEvent(new Event('visibilitychange'))
    expect(f.opts[0].signal?.aborted).toBe(true)
    expect(f.streams.open).toBe(0)
    expect(r.getSnapshot()).toMatchObject({ state: 'failed', problem: 'interrupted' })
    f.grant()
    await settle()
    expect(f.handle.cancel).toHaveBeenCalled()
  })

  it('stops listening to the page once the recording is over', async () => {
    const f = fake()
    const r = await recording(f)
    await end(f, 8000)
    f.handle.stop.mockClear()
    document.dispatchEvent(new Event('pause'))
    expect(f.handle.stop).not.toHaveBeenCalled()
    expect(r.getSnapshot().state).toBe('ready')
  })

  it('reset after ready allows a fresh recording', async () => {
    const f = fake()
    const r = await recording(f)
    await end(f, 8000)
    r.reset()
    expect(r.getSnapshot().result).toBeNull()
    void r.start()
    expect(f.opts).toHaveLength(2)
  })

  it('notifies subscribers and stops after unsubscribe', async () => {
    const f = fake()
    const r = new VoiceRecorder(600, f.deps)
    const cb = vi.fn()
    const off = r.subscribe(cb)
    void r.start()
    expect(cb).toHaveBeenCalled()
    off()
    cb.mockClear()
    r.reset()
    expect(cb).not.toHaveBeenCalled()
  })
})
