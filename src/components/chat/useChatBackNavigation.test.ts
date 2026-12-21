import { renderHook } from '@testing-library/react';
import type { MockInstance } from 'vitest';
import { Capacitor } from '@capacitor/core';
import ChatViewStore from '../../store/ChatViewStore';
import { useChatBackNavigation } from './useChatBackNavigation';

let platform: MockInstance<() => string>;

const touch = (type: 'touchstart' | 'touchend', x: number, y: number) => {
  const ev = new Event(type);
  const t = { clientX: x, clientY: y };
  Object.assign(ev, type === 'touchstart' ? { touches: [t] } : { changedTouches: [t] });
  window.dispatchEvent(ev);
};
const swipe = (x0: number, y0: number, x1: number, y1: number) => { touch('touchstart', x0, y0); touch('touchend', x1, y1); };

const backButton = () => {
  const register = vi.fn();
  document.dispatchEvent(new CustomEvent('ionBackButton', { detail: { register } }));
  return register;
};

const mount = (tabActive: boolean, filter: string | null, goBack = vi.fn()) => {
  const hook = renderHook(({ t, f }) => useChatBackNavigation(t, f, goBack), { initialProps: { t: tabActive, f: filter } });
  return { ...hook, goBack };
};

beforeEach(() => {
  platform = vi.spyOn(Capacitor, 'getPlatform').mockReturnValue('android');
  ChatViewStore.update(s => { s.inChatView = false; });
});
afterEach(() => { vi.restoreAllMocks(); });

describe('useChatBackNavigation: inChatView flag', () => {
  it('true while the chat tab shows a chat', () => {
    mount(true, 'ALL');
    expect(ChatViewStore.getRawState().inChatView).toBe(true);
  });

  it('false in the chat list (no open chat) and when another tab is shown', () => {
    mount(true, null);
    expect(ChatViewStore.getRawState().inChatView).toBe(false);
    mount(false, 'ALL');
    expect(ChatViewStore.getRawState().inChatView).toBe(false);
  });

  it('follows opening and leaving a chat, and is reset on unmount', () => {
    const { rerender, unmount } = mount(true, null);
    rerender({ t: true, f: 'DM' });
    expect(ChatViewStore.getRawState().inChatView).toBe(true);
    rerender({ t: true, f: null });
    expect(ChatViewStore.getRawState().inChatView).toBe(false);
    rerender({ t: true, f: '262' });
    expect(ChatViewStore.getRawState().inChatView).toBe(true);
    unmount();
    expect(ChatViewStore.getRawState().inChatView).toBe(false);
  });
});

describe('useChatBackNavigation: Android hardware back button', () => {
  it('registers a priority 5 handler that leads back to the chat list', () => {
    const { goBack } = mount(true, 'ALL');
    const register = backButton();
    expect(register).toHaveBeenCalledTimes(1);
    expect(register).toHaveBeenCalledWith(5, expect.any(Function));
    expect(goBack).not.toHaveBeenCalled();
    register.mock.calls[0][1]();
    expect(goBack).toHaveBeenCalledTimes(1);
  });

  it('listens on document only while a chat is open on the chat tab', () => {
    mount(true, null);
    expect(backButton()).not.toHaveBeenCalled();
    mount(false, 'ALL');
    expect(backButton()).not.toHaveBeenCalled();
  });

  it('listener is removed on unmount', () => {
    const add = vi.spyOn(document, 'addEventListener');
    const remove = vi.spyOn(document, 'removeEventListener');
    const { unmount } = mount(true, 'ALL');
    const added = add.mock.calls.filter(c => c[0] === 'ionBackButton');
    expect(added).toHaveLength(1);
    unmount();
    expect(remove.mock.calls.filter(c => c[0] === 'ionBackButton' && c[1] === added[0][1])).toHaveLength(1);
    expect(backButton()).not.toHaveBeenCalled();
  });

  it('listener is removed when the chat is left, added again when one is opened', () => {
    const { rerender } = mount(true, 'ALL');
    rerender({ t: true, f: null });
    expect(backButton()).not.toHaveBeenCalled();
    rerender({ t: true, f: 'DM' });
    expect(backButton()).toHaveBeenCalledTimes(1);
  });

  it('listener is removed when the chat tab is left while a chat stays open', () => {
    const { rerender } = mount(true, 'ALL');
    rerender({ t: false, f: 'ALL' });
    expect(backButton()).not.toHaveBeenCalled();
  });

  it('does not register the iOS touch listeners', () => {
    const add = vi.spyOn(window, 'addEventListener');
    mount(true, 'ALL');
    expect(add.mock.calls.filter(c => c[0] === 'touchstart' || c[0] === 'touchend')).toHaveLength(0);
  });
});

describe('useChatBackNavigation: iOS edge swipe', () => {
  beforeEach(() => platform.mockReturnValue('ios'));

  it('swipe from the left edge to the right leads back to the list', () => {
    const { goBack } = mount(true, 'ALL');
    swipe(5, 200, 120, 210);
    expect(goBack).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['not starting at the edge', 50, 200, 200, 200],
    ['too short', 5, 200, 60, 200],
    ['mostly vertical', 5, 200, 120, 300],
    ['to the left', 5, 200, -80, 200],
  ])('swipe %s does nothing', (_n, x0, y0, x1, y1) => {
    const { goBack } = mount(true, 'ALL');
    swipe(x0, y0, x1, y1);
    expect(goBack).not.toHaveBeenCalled();
  });

  it('one swipe leads back once: a second touchend without a new touchstart does nothing', () => {
    const { goBack } = mount(true, 'ALL');
    touch('touchstart', 5, 200);
    touch('touchend', 120, 200);
    touch('touchend', 120, 200);
    expect(goBack).toHaveBeenCalledTimes(1);
  });

  it('no swipe handling in the chat list or on another tab', () => {
    const a = mount(true, null);
    swipe(5, 200, 120, 200);
    expect(a.goBack).not.toHaveBeenCalled();
    const b = mount(false, 'ALL');
    swipe(5, 200, 120, 200);
    expect(b.goBack).not.toHaveBeenCalled();
  });

  it('swipe handling ends when the chat is left or the chat tab is hidden', () => {
    const { rerender, goBack } = mount(true, 'ALL');
    rerender({ t: true, f: null });
    swipe(5, 200, 120, 200);
    rerender({ t: true, f: 'ALL' });
    rerender({ t: false, f: 'ALL' });
    swipe(5, 200, 120, 200);
    expect(goBack).not.toHaveBeenCalled();
    rerender({ t: true, f: 'ALL' });
    swipe(5, 200, 120, 200);
    expect(goBack).toHaveBeenCalledTimes(1);
  });

  it('touch listeners are added and removed again on unmount', () => {
    const add = vi.spyOn(window, 'addEventListener');
    const remove = vi.spyOn(window, 'removeEventListener');
    const { unmount, goBack } = mount(true, 'ALL');
    const added = add.mock.calls.filter(c => c[0] === 'touchstart' || c[0] === 'touchend');
    expect(added.map(c => c[0]).sort()).toEqual(['touchend', 'touchstart']);
    unmount();
    for (const [type, fn] of added) {
      expect(remove.mock.calls.filter(c => c[0] === type && c[1] === fn)).toHaveLength(1);
    }
    swipe(5, 200, 120, 200);
    expect(goBack).not.toHaveBeenCalled();
  });
});
