import { createElement, useEffect } from 'react';
import { act, render, renderHook } from '@testing-library/react';
import ChatUnseenStore from '../../store/ChatUnseenStore';
import { useChatScroll } from './useChatScroll';

type Scroller = { scrollHeight: number; scrollTop: number; clientHeight: number };

// stand-in for the ion-content element: only the two methods the hook calls
const makeContent = (el: Scroller) => ({
  scrollToBottom: vi.fn().mockResolvedValue(undefined),
  getScrollElement: vi.fn().mockResolvedValue(el),
});

const atBottomEl = (): Scroller => ({ scrollHeight: 1000, scrollTop: 600, clientHeight: 400 });
const scrolledUpEl = (): Scroller => ({ scrollHeight: 1000, scrollTop: 100, clientHeight: 400 });

const setup = (filter: string | null, el: Scroller = atBottomEl()) => {
  const hook = renderHook(({ f }) => useChatScroll(f), { initialProps: { f: filter } });
  const content = makeContent(el);
  (hook.result.current.contentRef as { current: unknown }).current = content;
  return { ...hook, content, el };
};

const unseen = () => ChatUnseenStore.getRawState();

beforeEach(() => {
  ChatUnseenStore.update(s => {
    s.unseenFlags = { DM: true, ALL: true };
    s.unseenCounts = { DM: 4, ALL: 2 };
  });
});
afterEach(() => { vi.useRealTimers(); });

describe('useChatScroll: scrollToBottom', () => {
  it('jumps to the bottom, hides the button and clears the unseen marks of the open chat only', async () => {
    const { result, content } = setup('DM');
    await act(() => result.current.scrollToBottom());
    expect(content.scrollToBottom).toHaveBeenCalledTimes(1);
    expect(content.scrollToBottom).toHaveBeenCalledWith(300);
    expect(result.current.isAtBottomRef.current).toBe(true);
    expect(result.current.showScrollDownBtn).toBe(false);
    expect(unseen().unseenFlags).toEqual({ DM: false, ALL: true });
    expect(unseen().unseenCounts).toEqual({ DM: 0, ALL: 2 });
  });

  it('shows the button again only through a scroll up: scrollToBottom hides a visible button', async () => {
    const { result, el } = setup('DM', scrolledUpEl());
    await act(() => result.current.handleScroll());
    expect(result.current.showScrollDownBtn).toBe(true);
    expect(result.current.isAtBottomRef.current).toBe(false);
    Object.assign(el, atBottomEl());
    await act(() => result.current.scrollToBottom());
    expect(result.current.showScrollDownBtn).toBe(false);
    expect(result.current.isAtBottomRef.current).toBe(true);
  });

  it('without a content element it still resets the state and the unseen marks', async () => {
    const { result } = renderHook(() => useChatScroll('DM'));
    await act(() => result.current.scrollToBottom());
    expect(result.current.isAtBottomRef.current).toBe(true);
    expect(unseen().unseenCounts.DM).toBe(0);
  });

  it('without an open chat no unseen mark is touched', async () => {
    const { result } = setup(null);
    await act(() => result.current.scrollToBottom());
    expect(unseen().unseenFlags).toEqual({ DM: true, ALL: true });
    expect(unseen().unseenCounts).toEqual({ DM: 4, ALL: 2 });
  });

  it('retries while the list is still growing, then stops', async () => {
    vi.useFakeTimers();
    const { result, content, el } = setup('DM', scrolledUpEl());
    // not at the bottom for the first two checks, then the layout has settled
    let checks = 0;
    content.getScrollElement.mockImplementation(async () => {
      checks++;
      if (checks >= 3) Object.assign(el, atBottomEl());
      return el;
    });
    let p!: Promise<void>;
    act(() => { p = result.current.scrollToBottom(); });
    await act(() => vi.advanceTimersByTimeAsync(0));
    expect(content.scrollToBottom).toHaveBeenCalledTimes(1);
    // the next try waits 150 ms
    await act(() => vi.advanceTimersByTimeAsync(149));
    expect(content.scrollToBottom).toHaveBeenCalledTimes(1);
    await act(() => vi.advanceTimersByTimeAsync(1));
    expect(content.scrollToBottom).toHaveBeenCalledTimes(2);
    await act(() => vi.advanceTimersByTimeAsync(1000));
    await p;
    expect(content.scrollToBottom.mock.calls.map(c => c[0])).toEqual([300, 0, 0]);
  });

  it('gives up after six attempts when the bottom is never reached', async () => {
    vi.useFakeTimers();
    const { result, content } = setup('DM', scrolledUpEl());
    let p!: Promise<void>;
    act(() => { p = result.current.scrollToBottom(); });
    await act(() => vi.advanceTimersByTimeAsync(5000));
    await p;
    expect(content.scrollToBottom).toHaveBeenCalledTimes(6);
  });
});

describe('useChatScroll: handleScroll', () => {
  it('scrolled up: not at the bottom, button shown, unseen marks stay', async () => {
    const { result } = setup('DM', scrolledUpEl());
    await act(() => result.current.handleScroll());
    expect(result.current.isAtBottomRef.current).toBe(false);
    expect(result.current.showScrollDownBtn).toBe(true);
    expect(unseen().unseenCounts.DM).toBe(4);
  });

  it('within 60px of the bottom counts as at the bottom and clears the unseen marks', async () => {
    const { result, el } = setup('DM', scrolledUpEl());
    await act(() => result.current.handleScroll());
    Object.assign(el, { scrollTop: 541 }); // 1000 - 541 - 400 = 59
    await act(() => result.current.handleScroll());
    expect(result.current.isAtBottomRef.current).toBe(true);
    expect(result.current.showScrollDownBtn).toBe(false);
    expect(unseen().unseenFlags.DM).toBe(false);
    expect(unseen().unseenCounts.DM).toBe(0);
    expect(unseen().unseenCounts.ALL).toBe(2);
  });

  it('60px from the bottom is already scrolled up', async () => {
    const { result } = setup('DM', { scrollHeight: 1000, scrollTop: 540, clientHeight: 400 });
    await act(() => result.current.handleScroll());
    expect(result.current.showScrollDownBtn).toBe(true);
  });

  it('is ignored in the chat list (no open chat) and without a content element', async () => {
    const list = setup(null, scrolledUpEl());
    await act(() => list.result.current.handleScroll());
    expect(list.content.getScrollElement).not.toHaveBeenCalled();
    expect(list.result.current.showScrollDownBtn).toBe(false);

    const { result } = renderHook(() => useChatScroll('DM'));
    await act(() => result.current.handleScroll());
    expect(result.current.showScrollDownBtn).toBe(false);
  });

  it('is ignored while scrollToBottom animates', async () => {
    const { result, content } = setup('DM', scrolledUpEl());
    let release!: () => void;
    content.scrollToBottom.mockImplementationOnce(() => new Promise<void>(r => { release = r; }));
    let p!: Promise<void>;
    act(() => { p = result.current.scrollToBottom(); });
    await act(() => result.current.handleScroll());
    expect(result.current.showScrollDownBtn).toBe(false);
    expect(content.getScrollElement).not.toHaveBeenCalled();
    Object.assign((await content.getScrollElement()) as Scroller, atBottomEl());
    content.getScrollElement.mockClear();
    release();
    await act(() => p);
    // and works again afterwards
    Object.assign((await content.getScrollElement()) as Scroller, scrolledUpEl());
    await act(() => result.current.handleScroll());
    expect(result.current.showScrollDownBtn).toBe(true);
  });
});

describe('useChatScroll: restoreScrollPosition', () => {
  const leaveScrolledUp = async (h: ReturnType<typeof setup>, channel: string) => {
    h.rerender({ f: channel });
    Object.assign(h.el, scrolledUpEl());
    await act(() => h.result.current.handleScroll());
  };

  it('channel never seen: jumps to the bottom', async () => {
    const { result, content } = setup('DM');
    await act(() => result.current.restoreScrollPosition('DM'));
    expect(content.scrollToBottom).toHaveBeenCalledWith(300);
  });

  it('channel left scrolled up: scrollTop is put back and the button shown', async () => {
    const h = setup('ALL');
    await leaveScrolledUp(h, 'ALL');
    h.el.scrollTop = 0; // the list was re-rendered from the top
    h.content.scrollToBottom.mockClear();
    await act(() => h.result.current.restoreScrollPosition('ALL'));
    expect(h.el.scrollTop).toBe(100);
    expect(h.content.scrollToBottom).not.toHaveBeenCalled();
    expect(h.result.current.showScrollDownBtn).toBe(true);
    expect(h.result.current.isAtBottomRef.current).toBe(false);
  });

  it('channel left at the bottom: jumps to the new bottom instead of the old position', async () => {
    const h = setup('ALL', { scrollHeight: 1000, scrollTop: 590, clientHeight: 400 });
    await act(() => h.result.current.handleScroll()); // 10px above the bottom: at the bottom, 590 remembered
    // the list grew while away: the real jump lands at 900
    h.content.scrollToBottom.mockImplementation(async () => { Object.assign(h.el, { scrollHeight: 1300, scrollTop: 900 }); });
    h.el.scrollTop = 0;
    await act(() => h.result.current.restoreScrollPosition('ALL'));
    expect(h.content.scrollToBottom).toHaveBeenCalledWith(300);
    expect(h.el.scrollTop).toBe(900);
  });

  it('positions are kept per channel', async () => {
    const h = setup('ALL');
    await leaveScrolledUp(h, 'ALL');          // ALL: 100, not at bottom
    h.rerender({ f: 'DM' });
    Object.assign(h.el, { scrollTop: 250 });
    await act(() => h.result.current.handleScroll()); // DM: 250, not at bottom
    h.el.scrollTop = 0;
    await act(() => h.result.current.restoreScrollPosition('ALL'));
    expect(h.el.scrollTop).toBe(100);
    h.el.scrollTop = 0;
    await act(() => h.result.current.restoreScrollPosition('DM'));
    expect(h.el.scrollTop).toBe(250);
  });

  it('restored position that is near the bottom now clears the unseen marks of that channel', async () => {
    const h = setup('DM');
    await leaveScrolledUp(h, 'DM');
    Object.assign(h.el, { scrollHeight: 520 }); // list got shorter: 520 - 100 - 400 = 20
    await act(() => h.result.current.restoreScrollPosition('DM'));
    expect(h.result.current.isAtBottomRef.current).toBe(true);
    expect(h.result.current.showScrollDownBtn).toBe(false);
    expect(unseen().unseenFlags).toEqual({ DM: false, ALL: true });
    expect(unseen().unseenCounts).toEqual({ DM: 0, ALL: 2 });
  });

  it('without a content element nothing happens', async () => {
    const { result } = renderHook(() => useChatScroll('DM'));
    await act(() => result.current.restoreScrollPosition('DM'));
    expect(unseen().unseenCounts.DM).toBe(4);
  });
});

describe('useChatScroll: keyboard and seen', () => {
  it('the keyboard keeps the newest message in view and clears the marks, also with the function of an older render', async () => {
    const { result, rerender } = setup('DM');
    rerender({ f: 'DM' });
    await act(async () => { result.current.keepAtBottom(); });
    expect(unseen().unseenCounts.DM).toBe(0);
  });

  it('the keyboard does not move somebody who reads older messages', async () => {
    const { result, content } = setup('DM', scrolledUpEl());
    await act(() => result.current.handleScroll());
    await act(async () => { result.current.keepAtBottom(); });
    expect(content.scrollToBottom).not.toHaveBeenCalled();
    expect(unseen().unseenCounts.DM).toBe(4);
  });

  it('onSeen names the channel whose end is on the screen', async () => {
    const onSeen = vi.fn();
    const { result } = renderHook(() => useChatScroll('DM', onSeen));
    await act(() => result.current.scrollToBottom());
    expect(onSeen).toHaveBeenCalledExactlyOnceWith('DM');
  });

  it('a list that grows keeps the end in view, but not for somebody who reads older messages', async () => {
    let grow = () => {};
    vi.stubGlobal('ResizeObserver', class { constructor(cb: () => void) { grow = cb; } observe() {} disconnect() {} });
    for (const [el, moved] of [[{ scrollHeight: 1000, scrollTop: 500, clientHeight: 500 }, true], [{ scrollHeight: 1000, scrollTop: 10, clientHeight: 500 }, false]] as const) {
      const box: Scroller = { ...el };
      const List = () => {
        const s = useChatScroll('DM');
        (s.contentRef as { current: unknown }).current = { getScrollElement: async () => box, scrollToBottom: vi.fn() };
        useEffect(() => { void s.handleScroll(); });
        return createElement('div', { ref: s.listRef });
      };
      ChatUnseenStore.update(s => { s.unseenCounts = { DM: 4 }; });
      const { unmount } = render(createElement(List));
      await act(async () => {});
      ChatUnseenStore.update(s => { s.unseenCounts = { DM: 4 }; });
      box.scrollHeight = 1400;
      await act(async () => { grow(); });
      expect(box.scrollTop).toBe(moved ? 1400 : 10);
      expect(ChatUnseenStore.getRawState().unseenCounts.DM).toBe(4);
      unmount();
    }
    vi.unstubAllGlobals();
  });

  it('nothing is marked as seen while the page is not visible', async () => {
    const onSeen = vi.fn();
    const { result } = renderHook(() => useChatScroll('DM', onSeen, () => false));
    await act(() => result.current.scrollToBottom());
    expect(onSeen).not.toHaveBeenCalled();
  });
});
