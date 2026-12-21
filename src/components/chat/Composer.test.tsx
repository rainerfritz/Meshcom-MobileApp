import { createRef } from 'react';
import { fireEvent, render } from '@testing-library/react';
import Composer from './Composer';

const renderComposer = (over: Partial<React.ComponentProps<typeof Composer>> = {}) => {
  const props: React.ComponentProps<typeof Composer> = {
    shCallsign: false,
    toCallsign: '',
    bleConnected: true,
    callsignInputRef: createRef<HTMLIonInputElement>(),
    textAreaInputRef: createRef<HTMLIonTextareaElement>(),
    msgBytes: 0,
    msgMaxBytes: 150,
    onCallsignInput: vi.fn(),
    onTextInput: vi.fn(),
    onOpenFavourites: vi.fn(),
    onSend: vi.fn(),
    ...over,
  };
  return { props, ...render(<Composer {...props} />) };
};

describe('Composer', () => {
  it('byte counter is empty while nothing is typed', () => {
    const { container } = renderComposer();
    expect(container.querySelector('.byte-counter')).toBeEmptyDOMElement();
  });

  it('byte counter shows used and maximum bytes', () => {
    const { container } = renderComposer({ msgBytes: 12, msgMaxBytes: 150 });
    const counter = container.querySelector('.byte-counter');
    expect(counter).toHaveTextContent('12 / 150 bytes');
    expect(counter).not.toHaveClass('byte-counter-over');
  });

  it('byte counter is marked when over the limit', () => {
    const { container } = renderComposer({ msgBytes: 160, msgMaxBytes: 150 });
    expect(container.querySelector('.byte-counter')).toHaveClass('byte-counter-over');
  });

  it('To field only in the DM view', () => {
    expect(renderComposer({ shCallsign: false }).container.querySelector('ion-input')).toBeNull();
    const { container } = renderComposer({ shCallsign: true, toCallsign: 'OE1ABC-2' });
    expect(container.querySelector('ion-input')).not.toBeNull();
    expect(container.querySelectorAll('.textarea_field')).toHaveLength(2);
  });

  it('send button calls onSend', () => {
    const { container, props } = renderComposer();
    fireEvent.click(container.querySelector('.send_btn ion-icon') as Element);
    expect(props.onSend).toHaveBeenCalledTimes(1);
  });

  it('send callback can read the typed text through the textarea ref', () => {
    const textAreaInputRef = createRef<HTMLIonTextareaElement>();
    let sent = '';
    const onSend = () => { sent = textAreaInputRef.current?.value ?? ''; };
    const { container } = renderComposer({ textAreaInputRef, onSend });
    // the Ionic component is not upgraded in jsdom: its value property is a plain property
    (textAreaInputRef.current as HTMLIonTextareaElement).value = 'typed text';
    fireEvent.click(container.querySelector('.send_btn ion-icon') as Element);
    expect(sent).toBe('typed text');
  });
});
