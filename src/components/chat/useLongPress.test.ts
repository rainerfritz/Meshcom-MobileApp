import { act, renderHook } from '@testing-library/react';
import { MIN_PRESS_TIME, useLongPress } from './useLongPress';

describe('useLongPress', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.spyOn(console, 'log').mockImplementation(() => {});
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('no long press below the limit', () => {
    const onLongPress = vi.fn();
    const { result } = renderHook(() => useLongPress(onLongPress));
    act(() => result.current.handleButtonPress());
    vi.advanceTimersByTime(MIN_PRESS_TIME - 1);
    act(() => result.current.handleButtonRelease(7));
    expect(onLongPress).not.toHaveBeenCalled();
  });

  it('long press at and above the limit reports the msgNr', () => {
    const onLongPress = vi.fn();
    const { result } = renderHook(() => useLongPress(onLongPress));
    act(() => result.current.handleButtonPress());
    vi.advanceTimersByTime(MIN_PRESS_TIME);
    act(() => result.current.handleButtonRelease(7));
    expect(onLongPress).toHaveBeenCalledWith(7);
  });

  // a ref replaced by a per-render object would lose the press time: the release then measures from 0 and always fires
  it('re-render between press and release keeps the press time: short press still no long press', () => {
    const onLongPress = vi.fn();
    const { result, rerender } = renderHook(() => useLongPress(onLongPress));
    act(() => result.current.handleButtonPress());
    rerender();
    vi.advanceTimersByTime(500);
    act(() => result.current.handleButtonRelease(9));
    expect(onLongPress).not.toHaveBeenCalled();
  });

  it('re-render between press and release keeps the press time: long press still fires', () => {
    const onLongPress = vi.fn();
    const { result, rerender } = renderHook(() => useLongPress(onLongPress));
    act(() => result.current.handleButtonPress());
    rerender();
    vi.advanceTimersByTime(MIN_PRESS_TIME + 500);
    act(() => result.current.handleButtonRelease(9));
    expect(onLongPress).toHaveBeenCalledTimes(1);
    expect(onLongPress).toHaveBeenCalledWith(9);
  });
});
