import { fireEvent, render } from '@testing-library/react';
import ChatList from './ChatList';
import { makeMsg } from './testMsg';

const nodeInfo = { GCB0: 262, GCB1: 0, GCB2: 0, GCB3: 0, GCB4: 0, GCB5: 0 };

const renderList = (over: Partial<React.ComponentProps<typeof ChatList>> = {}) => {
  const props: React.ComponentProps<typeof ChatList> = {
    nodeInfo,
    unseenFlags: {},
    unseenCounts: {},
    chatPreviews: {},
    audioFlags: {},
    blockedCallsigns: {},
    textFilters: {},
    onOpenChat: vi.fn(),
    onOpenFilter: vi.fn(),
    onToggleAudio: vi.fn(),
    ...over,
  };
  return { props, ...render(<ChatList {...props} />) };
};

describe('ChatList', () => {
  it('shows ALL, DM and the configured groups only', () => {
    const { container } = renderList({ nodeInfo: { ...nodeInfo, GCB3: 99 } });
    const labels = Array.from(container.querySelectorAll('h3')).map(h => h.textContent);
    expect(labels).toEqual(['To All Channel', 'Direct Messages', 'Group 262', 'Group 99']);
  });

  it('unseen marker and counter only for channels with unseen messages', () => {
    const { container } = renderList({ unseenFlags: { DM: true }, unseenCounts: { DM: 3 } });
    const items = container.querySelectorAll('ion-item.chat-list-item');
    expect(items[0].querySelector('ion-icon[slot="start"]')).toBeNull();
    expect(items[0].querySelector('.unseen-count-badge')).toBeNull();
    expect(items[1].querySelector('ion-icon[slot="start"]')).not.toBeNull();
    expect(items[1].querySelector('.unseen-count-badge')).toHaveTextContent('3');
  });

  it('shows the preview line of a channel', () => {
    const { container } = renderList({ chatPreviews: { ALL: makeMsg({ fromCall: 'OE1ABC-2', msgTXT: 'hi all' }) } });
    expect(container.querySelector('.chat-list-preview')).toHaveTextContent('OE1ABC-2: hi all');
  });

  it('click on a row opens the chat, groups are flagged', () => {
    const { container, props } = renderList();
    const items = container.querySelectorAll('ion-item.chat-list-item');
    fireEvent.click(items[0]);
    fireEvent.click(items[1]);
    fireEvent.click(items[2]);
    expect(props.onOpenChat).toHaveBeenNthCalledWith(1, 'ALL', false);
    expect(props.onOpenChat).toHaveBeenNthCalledWith(2, 'DM', false);
    expect(props.onOpenChat).toHaveBeenNthCalledWith(3, '262', true);
  });

  it('filter and audio buttons call their callbacks with the channel', () => {
    const { container, props } = renderList();
    const buttons = container.querySelectorAll('ion-item.chat-list-item')[1].querySelectorAll('ion-button');
    fireEvent.click(buttons[0]);
    fireEvent.click(buttons[1]);
    expect(props.onOpenFilter).toHaveBeenCalledWith('DM', expect.anything());
    expect(props.onToggleAudio).toHaveBeenCalledWith('DM', expect.anything());
  });
});
