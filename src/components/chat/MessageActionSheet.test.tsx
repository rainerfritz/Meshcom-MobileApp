import { fireEvent, render, screen } from '@testing-library/react';
import MessageActionSheet from './MessageActionSheet';
import { makeMsg } from './testMsg';

// IonActionSheet is an overlay that is not rendered in jsdom. It is replaced by a thin stand-in that shows
// the buttons it was given and, like Ionic, reports { data, role } of the clicked button in onDidDismiss.
type Btn = { text: string; role?: string; data?: unknown };
vi.mock('@ionic/react', async (importActual) => {
  const React = await import('react');
  type Props = { isOpen: boolean; buttons: Btn[]; onDidDismiss: (ev: { detail: { data?: unknown; role?: string } }) => void };
  const IonActionSheet = ({ isOpen, buttons, onDidDismiss }: Props) =>
    isOpen
      ? React.createElement('div', { 'data-testid': 'sheet' },
        buttons.map(b => React.createElement('button', { key: b.text, onClick: () => onDidDismiss({ detail: { data: b.data, role: b.role } }) }, b.text)))
      : null;
  return { ...(await importActual<typeof import('@ionic/react')>()), IonActionSheet };
});

const OWN = 'DK5EN-1';
const NODE = OWN; // the connected node is the own station
const OTHER = 'OE1ABC-2';

const renderSheet = (over: Partial<React.ComponentProps<typeof MessageActionSheet>> = {}) => {
  const props: React.ComponentProps<typeof MessageActionSheet> = {
    isOpen: true,
    msgArr: [
      makeMsg({ msgNr: 10, fromCall: OWN, toCall: OTHER, isDM: 1 }),
      makeMsg({ msgNr: 20, fromCall: OTHER, toCall: OWN, isDM: 1 }),
    ],
    msgNrAS: 10,
    activeChatFilter: 'ALL',
    ownCall: OWN,
    nodeCall: NODE,
    favCallsigns: [],
    onAction: vi.fn(),
    ...over,
  };
  return { props, ...render(<MessageActionSheet {...props} />) };
};

const labels = () => screen.getAllByRole('button').map(b => b.textContent);

describe('MessageActionSheet', () => {
  it('own message in ALL: copy, resend, DM, reply, filter, no block', () => {
    renderSheet({ msgNrAS: 10, activeChatFilter: 'ALL' });
    expect(labels()).toEqual(['Copy Text', 'Resend Message', 'Direct Message', 'Reply To', 'Filter Text', 'Cancel']);
  });

  it('foreign message in ALL: block instead of resend', () => {
    renderSheet({ msgNrAS: 20, activeChatFilter: 'ALL' });
    expect(labels()).toEqual(['Copy Text', 'Direct Message', 'Reply To', 'Filter Text', 'Block Callsign', 'Cancel']);
  });

  it('Resend only when the message comes from the connected node', () => {
    renderSheet({ msgNrAS: 10, nodeCall: 'DL0OTHER-9' });
    expect(labels()).not.toContain('Resend Message');
  });

  it('own message in the DM view: no Direct Message, favourite offered for the recipient', () => {
    renderSheet({ msgNrAS: 10, activeChatFilter: 'DM' });
    expect(labels()).toEqual(['Copy Text', 'Resend Message', 'Reply To', 'Filter Text', 'Add Favourite', 'Cancel']);
  });

  it('foreign message in the DM view: no Direct Message, favourite for the sender, block offered', () => {
    renderSheet({ msgNrAS: 20, activeChatFilter: 'DM' });
    expect(labels()).toEqual(['Copy Text', 'Reply To', 'Filter Text', 'Add Favourite', 'Block Callsign', 'Cancel']);
  });

  it('no Add Favourite when the chat partner already is a favourite (own and foreign message)', () => {
    renderSheet({ msgNrAS: 10, activeChatFilter: 'DM', favCallsigns: [OTHER] });
    expect(labels()).not.toContain('Add Favourite');
    renderSheet({ msgNrAS: 20, activeChatFilter: 'DM', favCallsigns: [OTHER] });
    expect(screen.queryAllByText('Add Favourite')).toHaveLength(0);
  });

  it('Add Favourite is not offered outside the DM view', () => {
    renderSheet({ msgNrAS: 20, activeChatFilter: '262', favCallsigns: [] });
    expect(labels()).not.toContain('Add Favourite');
    expect(labels()).toContain('Direct Message');
  });

  it('no message selected: only the generic buttons', () => {
    renderSheet({ msgNrAS: undefined, activeChatFilter: 'DM' });
    expect(labels()).toEqual(['Copy Text', 'Reply To', 'Filter Text', 'Cancel']);
  });

  it('nothing is shown while the sheet is closed', () => {
    renderSheet({ isOpen: false });
    expect(screen.queryByTestId('sheet')).toBeNull();
  });

  it.each([
    ['Copy Text', 'copy'],
    ['Resend Message', 'resend'],
    ['Direct Message', 'sendDM'],
    ['Reply To', 'replyTo'],
    ['Filter Text', 'filterText'],
    ['Cancel', 'cancel'],
  ])('click on "%s" reports action %s', (text, action) => {
    const { props } = renderSheet({ msgNrAS: 10, activeChatFilter: 'ALL' });
    fireEvent.click(screen.getByText(text));
    expect(props.onAction).toHaveBeenCalledTimes(1);
    expect((props.onAction as ReturnType<typeof vi.fn>).mock.calls[0][0].data).toEqual({ action });
  });

  it.each([
    ['Add Favourite', 'addFavourite'],
    ['Block Callsign', 'blockCallsign'],
  ])('click on "%s" reports action %s', (text, action) => {
    const { props } = renderSheet({ msgNrAS: 20, activeChatFilter: 'DM' });
    fireEvent.click(screen.getByText(text));
    expect((props.onAction as ReturnType<typeof vi.fn>).mock.calls[0][0].data).toEqual({ action });
  });

  it('Cancel is reported with the cancel role', () => {
    const { props } = renderSheet();
    fireEvent.click(screen.getByText('Cancel'));
    expect((props.onAction as ReturnType<typeof vi.fn>).mock.calls[0][0].role).toBe('cancel');
  });
});
