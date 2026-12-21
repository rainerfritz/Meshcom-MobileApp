import { createRef, forwardRef } from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import Composer from './Composer';

// Ionic's React wrappers do not attach props and ionInput listeners in vitest (the node build of @lit/react
// is resolved, so IonInput stays a bare <ion-input> without value, disabled or event handler).
// IonInput and IonTextarea are therefore replaced here by thin native elements that keep the same props:
// value, disabled and onIonInput(CustomEvent with detail.value). Everything else stays the real Ionic.
vi.mock('@ionic/react', async (importActual) => {
  const React = await import('react');
  type Props = { value?: string; disabled?: boolean; placeholder?: string; onIonInput?: (ev: CustomEvent) => void };
  const emit = (cb: Props['onIonInput'], value: string) => cb?.(new CustomEvent('ionInput', { detail: { value } }));
  const IonInputStub = forwardRef<HTMLInputElement, Props>(function IonInputStub({ value, disabled, placeholder, onIonInput }, ref) {
    return React.createElement('input', { ref, value: value ?? '', disabled, placeholder, onChange: (e: React.ChangeEvent<HTMLInputElement>) => emit(onIonInput, e.target.value) });
  });
  const IonTextareaStub = forwardRef<HTMLTextAreaElement, Props>(function IonTextareaStub({ disabled, placeholder, onIonInput }, ref) {
    return React.createElement('textarea', { ref, disabled, placeholder, onChange: (e: React.ChangeEvent<HTMLTextAreaElement>) => emit(onIonInput, e.target.value) });
  });
  return { ...(await importActual<typeof import('@ionic/react')>()), IonInput: IonInputStub, IonTextarea: IonTextareaStub };
});

const renderComposer = (over: Partial<React.ComponentProps<typeof Composer>> = {}) => {
  const props: React.ComponentProps<typeof Composer> = {
    shCallsign: true,
    toCallsign: 'OE1ABC-2',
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

const toField = () => screen.getByPlaceholderText('To Callsign') as HTMLInputElement;
const textField = () => screen.getByPlaceholderText('Type Message') as HTMLTextAreaElement;
const favButton = (container: HTMLElement) => container.querySelector('ion-button') as HTMLElement;

describe('Composer inputs', () => {
  it('To field shows the given callsign', () => {
    renderComposer({ toCallsign: 'OE1ABC-2' });
    expect(toField().value).toBe('OE1ABC-2');
  });

  it('To field follows a changed callsign', () => {
    const { rerender, props } = renderComposer({ toCallsign: 'OE1ABC-2' });
    rerender(<Composer {...props} toCallsign="DL9XYZ-1" />);
    expect(toField().value).toBe('DL9XYZ-1');
  });

  it('typing in the To field calls onCallsignInput with the input event, not onTextInput', () => {
    const { props } = renderComposer();
    fireEvent.change(toField(), { target: { value: 'OE1ABC-3' } });
    expect(props.onCallsignInput).toHaveBeenCalledTimes(1);
    expect((props.onCallsignInput as ReturnType<typeof vi.fn>).mock.calls[0][0].detail.value).toBe('OE1ABC-3');
    expect(props.onTextInput).not.toHaveBeenCalled();
  });

  it('typing in the message field calls onTextInput, not onCallsignInput', () => {
    const { props } = renderComposer();
    fireEvent.change(textField(), { target: { value: 'hello' } });
    expect(props.onTextInput).toHaveBeenCalledTimes(1);
    expect(props.onCallsignInput).not.toHaveBeenCalled();
  });

  it('favourites button calls onOpenFavourites', () => {
    const { container, props } = renderComposer();
    fireEvent.click(favButton(container));
    expect(props.onOpenFavourites).toHaveBeenCalledTimes(1);
  });

  it('with a connection all fields and the favourites button are enabled', () => {
    const { container } = renderComposer({ bleConnected: true });
    expect(toField()).toBeEnabled();
    expect(textField()).toBeEnabled();
    expect(favButton(container).hasAttribute('disabled')).toBe(false);
  });

  it('without a connection both fields and the favourites button are disabled', () => {
    const { container } = renderComposer({ bleConnected: false });
    expect(toField()).toBeDisabled();
    expect(textField()).toBeDisabled();
    expect(favButton(container).hasAttribute('disabled')).toBe(true);
  });

  it('the message field exists in the channel view, the To field does not', () => {
    renderComposer({ shCallsign: false });
    expect(screen.queryByPlaceholderText('To Callsign')).toBeNull();
    expect(textField()).toBeInTheDocument();
  });
});
