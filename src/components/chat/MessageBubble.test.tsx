import { fireEvent, render } from '@testing-library/react';
import MessageBubble from './MessageBubble';
import { makeMsg } from './testMsg';

const OWN = 'DK5EN-1';

const renderBubble = (over: Parameters<typeof makeMsg>[0], props: Partial<React.ComponentProps<typeof MessageBubble>> = {}) => {
  const onPress = vi.fn();
  const onRelease = vi.fn();
  const utils = render(
    <MessageBubble msg={makeMsg(over)} ownCall={OWN} activeChatFilter="ALL" ackState="sent" onPress={onPress} onRelease={onRelease} {...props} />
  );
  return { ...utils, onPress, onRelease, bubble: utils.container.firstElementChild as HTMLElement };
};

describe('MessageBubble', () => {
  it('an EMCOM marker is shown as a label, not in the text', () => {
    const { container } = renderBubble({ fromCall: 'OE1ABC-2', msgTXT: '[EMCOM!] fire at the hut' });
    expect(container.querySelector('.emcom-badge')).toHaveTextContent('EMCOM urgent');
    expect(container.querySelector('.msg_text')).not.toHaveTextContent('[EMCOM!]');
    expect(renderBubble({ msgTXT: 'about [EMCOM] as a word' }).container.querySelector('.emcom-badge')).toBeNull();
  });

  it('own message: own-message class, sent mark', () => {
    const { bubble, container } = renderBubble({ fromCall: OWN });
    expect(bubble).toHaveClass('own-message');
    expect(container.querySelector('ion-icon[title="sent"]')).not.toBeNull();
  });

  it('received message: received-message class, sender prefix, no ack mark', () => {
    const { bubble, container } = renderBubble({ fromCall: 'OE1ABC-2' });
    expect(bubble).toHaveClass('received-message');
    expect(container.querySelector('.msg-sender')).toHaveTextContent('OE1ABC-2:');
    expect(container.querySelector('.ack-icon')).toBeNull();
  });

  it('group message shows the sender, text and time', () => {
    const { container } = renderBubble({ fromCall: 'OE1ABC-2', isGrpMsg: 1, grpNum: 262, msgTXT: 'grp text', msgTime: '08:15' });
    expect(container.querySelector('.msg_text')).toHaveTextContent('grp text');
    expect(container.querySelector('.msg-time')).toHaveTextContent('08:15');
    expect(container.querySelector('.msg-sender')).toHaveTextContent('OE1ABC-2:');
  });

  it('own DM shows "To:" only in the ALL and DM views', () => {
    const dm = { fromCall: OWN, toCall: 'OE1ABC-2', isDM: 1 };
    expect(renderBubble(dm, { activeChatFilter: 'DM' }).container.querySelector('.msg-sender')).toHaveTextContent('To: OE1ABC-2');
    expect(renderBubble(dm, { activeChatFilter: 'ALL' }).container.querySelector('.msg-sender')).toHaveTextContent('To: OE1ABC-2');
    expect(renderBubble(dm, { activeChatFilter: '262' }).container.querySelector('.msg-sender')).toBeNull();
  });

  it('received DM shows the sender', () => {
    const { container } = renderBubble({ fromCall: 'OE1ABC-2', isDM: 1, toCall: OWN }, { activeChatFilter: 'DM' });
    expect(container.querySelector('.msg-sender')).toHaveTextContent('OE1ABC-2:');
  });

  it('via is shown only when longer than one character', () => {
    expect(renderBubble({ via: 'OE1XYZ-1' }).container.querySelector('.msg-via')).toHaveTextContent('via OE1XYZ-1');
    expect(renderBubble({ via: '' }).container.querySelector('.msg-via')).toBeNull();
  });

  it.each([
    ['heard', 'heard by OE9X'],
    ['acked', 'acked by OE9X'],
  ] as const)('ack state %s: icon title and ack callsign', (ackState, title) => {
    const { container } = renderBubble({ fromCall: OWN, ackCall: 'OE9X', ack: 1 }, { ackState });
    expect(container.querySelector(`ion-icon[title="${title}"]`)).not.toBeNull();
    expect(container.querySelector('.msg-ack-call')).toHaveTextContent('OE9X');
  });

  it('ack state unconfirmed: warning icon, no ack callsign', () => {
    const { container } = renderBubble({ fromCall: OWN, ackCall: 'OE9X' }, { ackState: 'unconfirmed' });
    expect(container.querySelector('.ack-icon-unconfirmed')).not.toBeNull();
    expect(container.querySelector('.msg-ack-call')).toBeNull();
  });

  it('forwards touch start and end (with the msgNr)', () => {
    const { bubble, onPress, onRelease } = renderBubble({ msgNr: 42 });
    fireEvent.touchStart(bubble);
    fireEvent.touchEnd(bubble);
    expect(onPress).toHaveBeenCalledTimes(1);
    expect(onRelease).toHaveBeenCalledWith(42);
  });
});
