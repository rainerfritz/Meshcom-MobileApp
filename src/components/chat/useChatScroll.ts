import { useEffect, useRef, useState } from 'react';
import ChatUnseenStore from '../../store/ChatUnseenStore';

// scrolling of the message list: jump to bottom, track the position per channel, show/hide the scroll-down button
// onSeen: the end of this channel is on the screen, so everything in it was seen
// isVisible: the page is shown and the app is in front; otherwise nothing on it counts as seen
export function useChatScroll(activeChatFilter: string | null, onSeen?: (channel: string) => void, isVisible: () => boolean = () => true) {
  const clearUnseen = (channel: string) => {
    if (!isVisible()) return;
    ChatUnseenStore.update(s => { s.unseenFlags = { ...s.unseenFlags, [channel]: false }; s.unseenCounts = { ...s.unseenCounts, [channel]: 0 }; });
    onSeen?.(channel);
  }
  // reference to the content, needed to scroll
  const contentRef = useRef<HTMLIonContentElement>(null);
  // true while the user is at the bottom of the message list - used to decide whether to auto-scroll on new messages
  const isAtBottomRef = useRef<boolean>(true);
  // show the scroll-down button while the user is scrolled up
  const [showScrollDownBtn, setShowScrollDownBtn] = useState<boolean>(false);
  // last scrollTop per channel, restored when the channel is opened again
  const scrollPositions = useRef<Record<string, number>>({});
  // whether the channel was at the bottom when it was left
  const atBottomPositions = useRef<Record<string, boolean>>({});
  // set while scrollToBottom animates, so handleScroll ignores the events it causes
  const isProgrammaticScroll = useRef<boolean>(false);

  // always show last message in chat
  const scrollToBottom = async () => {
    if (contentRef.current) {
      isProgrammaticScroll.current = true;
      // retry a few times: the list content can still grow (late layout, images,
      // messages appended after coming back from background) right after the
      // first jump, which otherwise leaves the view short of the real bottom
      for (let attempt = 0; attempt < 6; attempt++) {
        await contentRef.current.scrollToBottom(attempt === 0 ? 300 : 0);
        const el = await contentRef.current.getScrollElement();
        if (el.scrollHeight - el.scrollTop - el.clientHeight < 2) break;
        await new Promise(resolve => setTimeout(resolve, 150));
      }
      isProgrammaticScroll.current = false;
    }
    isAtBottomRef.current = true;
    setShowScrollDownBtn(false);
    if (activeChatFilter) {
      clearUnseen(activeChatFilter);
    }
  }

  // the keyboard opens or closes, which changes the height of the list: keep the newest message in view, but
  // do not move somebody who reads older messages
  const keepAtBottom = () => {
    if (isAtBottomRef.current) void scrollToBottom();
  }

  // the list grew under the newest message (a picture is decoded, a progress row appears): stay at the end.
  // Marks nothing as seen, the page may be in the background.
  const listRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!listRef.current) return;
    const observer = new ResizeObserver(() => {
      if (!isAtBottomRef.current || isProgrammaticScroll.current) return;
      void contentRef.current?.getScrollElement().then(el => { if (el.clientHeight > 0 && isAtBottomRef.current) el.scrollTop = el.scrollHeight; });
    });
    observer.observe(listRef.current);
    return () => observer.disconnect();
  }, [activeChatFilter]);

  // detect scroll position to know if the user is at the bottom, show/hide the scroll-down button and remember position per channel
  const handleScroll = async () => {
    if (!contentRef.current || activeChatFilter === null || isProgrammaticScroll.current) return;
    const el = await contentRef.current.getScrollElement();
    const threshold = 60;
    const atBottom = el.scrollHeight - el.scrollTop - el.clientHeight < threshold;
    isAtBottomRef.current = atBottom;
    setShowScrollDownBtn(!atBottom);
    scrollPositions.current[activeChatFilter] = el.scrollTop;
    atBottomPositions.current[activeChatFilter] = atBottom;
    if (atBottom) {
      clearUnseen(activeChatFilter);
    }
  }

  // restore a channel's saved scroll position, or scroll to bottom if it has none yet
  const restoreScrollPosition = async (channel: string) => {
    if (!contentRef.current) return;
    const saved = scrollPositions.current[channel];
    // if the channel was previously at the bottom, always jump to the (possibly new) bottom
    // instead of restoring the old scrollTop, since messages may have arrived while away
    if (saved !== undefined && !atBottomPositions.current[channel]) {
      const el = await contentRef.current.getScrollElement();
      el.scrollTop = saved;
      const atBottom = el.scrollHeight - saved - el.clientHeight < 60;
      isAtBottomRef.current = atBottom;
      setShowScrollDownBtn(!atBottom);
      if (atBottom) {
        clearUnseen(channel);
      }
    } else {
      await scrollToBottom();
    }
  }

  return { contentRef, listRef, isAtBottomRef, showScrollDownBtn, scrollToBottom, keepAtBottom, clearUnseen, handleScroll, restoreScrollPosition };
}
