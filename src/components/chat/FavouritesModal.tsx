import { IonButton, IonButtons, IonContent, IonHeader, IonIcon, IonInput, IonItem, IonLabel, IonList, IonModal, IonTitle, IonToolbar } from '@ionic/react';
import { close as closeIcon, starOutline } from 'ionicons/icons';
import { MAX_CHAR_CALLSIGN } from './chatUtils';

interface FavouritesModalProps {
  isOpen: boolean;
  onClose: () => void;
  favCallsigns: string[];
  addFavText: string;
  setAddFavText: (text: string) => void;
  addFavCallsign: (call: string) => void;
  removeFavCallsign: (call: string) => void;
  selectFavCallsign: (call: string) => void;
}

// favourite callsigns for the To Callsign field of Direct Messages
const FavouritesModal: React.FC<FavouritesModalProps> = ({ isOpen, onClose, favCallsigns, addFavText, setAddFavText, addFavCallsign, removeFavCallsign, selectFavCallsign }) => (
      <IonModal isOpen={isOpen} onDidDismiss={() => { onClose(); setAddFavText(""); }}>
        <IonHeader>
          <IonToolbar>
            <IonTitle>Favourites</IonTitle>
            <IonButtons slot="end">
              <IonButton onClick={() => onClose()}>Close</IonButton>
            </IonButtons>
          </IonToolbar>
        </IonHeader>
        <IonContent className="ion-padding">
          <IonItem className="fav-add">
            <IonInput placeholder="Add Callsign" maxlength={MAX_CHAR_CALLSIGN} value={addFavText} onIonInput={e => setAddFavText((e.detail.value ?? "").toString())}></IonInput>
            <IonButton slot="end" onClick={() => { addFavCallsign(addFavText); setAddFavText(""); }}>Add</IonButton>
          </IonItem>
          <IonList>
            {favCallsigns.map(call => (
              <IonItem className="fav-item" key={"fav-" + call} button onClick={() => selectFavCallsign(call)}>
                <IonIcon className="fav-item-star" icon={starOutline} slot="start" color="warning" />
                <IonLabel>{call}</IonLabel>
                <IonButton slot="end" fill="clear" onClick={e => { e.stopPropagation(); removeFavCallsign(call); }}>
                  <IonIcon className="fav-item-del" icon={closeIcon} color="danger" />
                </IonButton>
              </IonItem>
            ))}
            {favCallsigns.length === 0 && <IonItem><IonLabel color="medium">No favourites yet</IonLabel></IonItem>}
          </IonList>
        </IonContent>
      </IonModal>
);

export default FavouritesModal;
