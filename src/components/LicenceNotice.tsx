// Licence texts of the third-party code the app ships as its own file (Codec2, LGPL 2.1): notice and full texts.
import { useState } from 'react';
import { IonButton, IonButtons, IonContent, IonHeader, IonModal, IonTitle, IonToolbar } from '@ionic/react';

const FILES = ['NOTICE', 'COPYING', 'COPYING.kissfft'] as const;

const read = async (name: string): Promise<string> => {
  const r = await fetch(`${import.meta.env.BASE_URL}assets/codec2/${name}`);
  if (!r.ok) throw new Error(name);
  return r.text();
};

const LicenceNotice: React.FC = () => {
  const [open, setOpen] = useState(false);
  const [texts, setTexts] = useState<string[]>([]);

  const show = () => {
    setOpen(true);
    Promise.all(FILES.map(read)).then(setTexts, () => setTexts(["The licence texts could not be read."]));
  };

  return (
    <>
      <p>Voice messages use Codec2 (David Rowe and others, GNU LGPL 2.1) and KISS FFT (Mark Borgerding, BSD).</p>
      <IonButton className="mc-pill" fill="outline" color="primary" onClick={show}>Licences</IonButton>
      <IonModal isOpen={open} onDidDismiss={() => setOpen(false)}>
        <IonHeader>
          <IonToolbar>
            <IonTitle>Licences</IonTitle>
            <IonButtons slot="end"><IonButton onClick={() => setOpen(false)}>Close</IonButton></IonButtons>
          </IonToolbar>
        </IonHeader>
        <IonContent className="ion-padding">
          {texts.map((t, i) => <pre key={i} style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', fontSize: '0.75rem' }}>{t}</pre>)}
        </IonContent>
      </IonModal>
    </>
  );
};

export default LicenceNotice;
