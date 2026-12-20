import { render } from '@testing-library/react';
import MessageList from './MessageList';
import { makeMsg } from './testMsg';

// local noon on two consecutive days: the day changes in every time zone
const DAY1 = new Date(2024, 5, 10, 12, 0).getTime();
const DAY2 = new Date(2024, 5, 11, 12, 0).getTime();

const renderList = (msgArr: ReturnType<typeof makeMsg>[], over: Partial<React.ComponentProps<typeof MessageList>> = {}) => {
  const props: React.ComponentProps<typeof MessageList> = {
    msgArr,
    ownCall: 'DK5EN-1',
    activeChatFilter: 'ALL',
    ackStates: msgArr.map(() => 'sent' as const),
    dividerTimestamp: null,
    lastMsgTime: { current: DAY1 },
    onPress: vi.fn(),
    onRelease: vi.fn(),
    ...over,
  };
  return { props, ...render(<MessageList {...props} />) };
};

const bubbles = (container: HTMLElement) => Array.from(container.querySelectorAll('.own-message, .received-message'));

describe('MessageList', () => {
  it('one bubble per message', () => {
    const { container } = renderList([
      makeMsg({ msgNr: 1, timestamp: DAY1, msgTXT: 'first' }),
      makeMsg({ msgNr: 2, timestamp: DAY1 + 1000, msgTXT: 'second' }),
    ]);
    expect(bubbles(container).map(b => b.querySelector('.msg_text')?.textContent)).toEqual(['first', 'second']);
  });

  it('date panel only where the day changes, above that message', () => {
    const { container } = renderList([
      makeMsg({ msgNr: 1, timestamp: DAY1, msgTXT: 'day one' }),
      makeMsg({ msgNr: 2, timestamp: DAY2, msgTXT: 'day two' }),
      makeMsg({ msgNr: 3, timestamp: DAY2 + 1000, msgTXT: 'day two again' }),
    ]);
    const panels = container.querySelectorAll('.date-panel');
    expect(panels).toHaveLength(1);
    expect(panels[0]).toHaveTextContent(new Date(DAY2).toLocaleDateString());
    expect(panels[0].nextElementSibling).toHaveTextContent('day two');
    expect(panels[0].nextElementSibling).not.toHaveTextContent('again');
  });

  it('no date panel while all messages are on the day of lastMsgTime', () => {
    const { container } = renderList([
      makeMsg({ msgNr: 1, timestamp: DAY1 }),
      makeMsg({ msgNr: 2, timestamp: DAY1 + 1000 }),
    ]);
    expect(container.querySelector('.date-panel')).toBeNull();
  });

  it('the shared lastMsgTime ref follows the last date panel', () => {
    const lastMsgTime = { current: DAY1 };
    renderList([makeMsg({ msgNr: 1, timestamp: DAY2 })], { lastMsgTime });
    expect(lastMsgTime.current).toBe(DAY2);
  });

  it('"New Messages" divider sits directly above the first unseen message only', () => {
    const { container } = renderList([
      makeMsg({ msgNr: 1, timestamp: DAY1, msgTXT: 'seen' }),
      makeMsg({ msgNr: 2, timestamp: DAY1 + 1000, msgTXT: 'unseen one' }),
      makeMsg({ msgNr: 3, timestamp: DAY1 + 2000, msgTXT: 'unseen two' }),
    ], { dividerTimestamp: DAY1 + 1000 });
    const dividers = container.querySelectorAll('.new-msg-divider');
    expect(dividers).toHaveLength(1);
    expect(dividers[0]).toHaveTextContent('New Messages');
    expect(dividers[0].previousElementSibling).toHaveTextContent('seen');
    expect(dividers[0].nextElementSibling).toHaveTextContent('unseen one');
  });

  it('no divider without a divider timestamp or when no message matches it', () => {
    const msgs = [makeMsg({ msgNr: 1, timestamp: DAY1 }), makeMsg({ msgNr: 2, timestamp: DAY1 + 1000 })];
    expect(renderList(msgs, { dividerTimestamp: null }).container.querySelector('.new-msg-divider')).toBeNull();
    expect(renderList(msgs, { dividerTimestamp: DAY1 + 5 }).container.querySelector('.new-msg-divider')).toBeNull();
  });

  it('a message with msgNr 0 renders no bubble', () => {
    const { container } = renderList([
      makeMsg({ msgNr: 0, timestamp: DAY1, msgTXT: 'placeholder' }),
      makeMsg({ msgNr: 5, timestamp: DAY1 + 1000, msgTXT: 'real' }),
    ]);
    const shown = bubbles(container);
    expect(shown).toHaveLength(1);
    expect(shown[0]).toHaveTextContent('real');
    expect(container).not.toHaveTextContent('placeholder');
  });

  it('each bubble gets the ack state of its own index', () => {
    const { container } = renderList([
      makeMsg({ msgNr: 1, timestamp: DAY1, fromCall: 'DK5EN-1' }),
      makeMsg({ msgNr: 2, timestamp: DAY1 + 1000, fromCall: 'DK5EN-1' }),
    ], { ackStates: ['acked', 'unconfirmed'] });
    const [a, b] = bubbles(container);
    expect(a.querySelector('ion-icon[title="acked"]')).not.toBeNull();
    expect(b.querySelector('.ack-icon-unconfirmed')).not.toBeNull();
  });
});
