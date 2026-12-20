import type { ReactNode, RefObject } from 'react';
import { IonButton, IonFooter, IonIcon, IonInput, IonItem, IonTextarea } from '@ionic/react';
import { caretForwardCircle, star } from 'ionicons/icons';
import { MAX_CHAR_CALLSIGN, MAX_CHAR_TEXTINPUT } from './chatUtils';

interface ComposerProps {
  // To Callsign field is only shown in the DM view
  shCallsign: boolean;
  toCallsign: string;
  bleConnected: boolean;
  callsignInputRef: RefObject<HTMLIonInputElement>;
  textAreaInputRef: RefObject<HTMLIonTextareaElement>;
  // byte counter below the message input, 0 = nothing typed
  msgBytes: number;
  msgMaxBytes: number;
  onCallsignInput: (ev: Event) => void;
  onTextInput: () => void;
  onOpenFavourites: () => void;
  onSend: () => void;
  // MeshCom 5: row above the input (attach, priority) and the longest text the node takes
  tools?: ReactNode;
  // MeshCom 5: the attach menu with its dialogs; stays mounted so that an open dialog survives a loss of the link
  attach?: ReactNode;
  maxChars?: number;
}

// footer: optional To Callsign field, message textarea with byte counter and the send button
const Composer: React.FC<ComposerProps> = ({ shCallsign, toCallsign, bleConnected, callsignInputRef, textAreaInputRef, msgBytes, msgMaxBytes, onCallsignInput, onTextInput, onOpenFavourites, onSend, tools, attach, maxChars = MAX_CHAR_TEXTINPUT }) => (
  <IonFooter>
    <div className="mc5-tools">{attach}{tools}</div>
    <div className="send-text">

      <div className='input_bar'>
        {shCallsign &&
          <div className="textarea_field">
            <IonItem>
              <IonInput
                className='custominput'
                ref={callsignInputRef}
                placeholder='To Callsign'
                type='text'
                maxlength={MAX_CHAR_CALLSIGN}
                onIonInput={(ev) => onCallsignInput(ev)}
                disabled={!bleConnected}
                value={toCallsign}>
              </IonInput>
              <IonButton slot="end" fill="clear" disabled={!bleConnected} onClick={() => onOpenFavourites()}>
                <IonIcon className="fav-star" icon={star} color="warning" />
              </IonButton>
            </IonItem>
          </div>}

        <div className="textarea_field">
          <IonItem>
            <IonTextarea 
              className='customTextAreaInput'
              ref={textAreaInputRef}
              autoCorrect='on' 
              spellcheck={true} 
              autoGrow={false} 
              maxlength={maxChars} 
              rows={1}
              placeholder='Type Message'
              onIonInput={() => onTextInput()}
              disabled={!bleConnected}>
            </IonTextarea>
          </IonItem>
          {/* always rendered, so the footer does not change its height while typing */}
          <div className={msgBytes > msgMaxBytes ? "byte-counter byte-counter-over" : "byte-counter"}>
            {msgBytes > 0 ? `${msgBytes} / ${msgMaxBytes} bytes` : ""}
          </div>
        </div>
      </div>

      <div className='send_btn'>
        <IonIcon slot='end' icon={caretForwardCircle} onClick={() => onSend()} {...{ color: bleConnected ? "primary" : "danger" }} size='large'></IonIcon>
      </div>
    </div>
  </IonFooter>
);

export default Composer;
