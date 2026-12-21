import { IonBackButton, IonButtons, IonContent, IonHeader, IonPage, IonTitle, IonToolbar } from '@ionic/react';
import { useEffect, useMemo, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { KeysContent } from '../components/mc5/KeysContent';
import type { KeyActions } from '../components/mc5/KeysContent';
import { mc5App } from '../mc5/app';
import { keyFileName, readKeyFile, writeKeyFile } from '../mc5/keyFile';
import { setSignSwitch } from '../mc5/signSwitch';
import { shareBytes } from '../mc5/shareObject';
import { Feature } from '../mc5/types';
import Mc5Store, { canUse } from '../store/Mc5Store';

// The own signature key and the keys of other stations. ?call=DK5EN-1 shows the keys of this station first.
const Mc5Keys: React.FC = () => {
  const view = Mc5Store.useState(s => s.keys);
  const canSign = Mc5Store.useState(s => canUse(s.status, Feature.proof));
  const nodeCall = Mc5Store.useState(s => s.status.call);
  const focusCall = new URLSearchParams(useLocation().search).get('call');

  // "again in 35 min" counts down
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(timer);
  }, []);

  const actions = useMemo((): KeyActions => {
    const keys = () => mc5App().signing.keys;
    return {
      // who makes a key wants to sign; the switch in the chat turns it off
      createOwn: async () => { await keys().createOwn(); setSignSwitch(true); },
      retryStore: () => keys().retryStore(),
      replaceOwn: () => keys().replaceOwn(),
      sendOwn: () => keys().sendOwn(),
      exportKey: async password => {
        const own = await keys().exportOwn();
        try {
          const text = await writeKeyFile(own, password);
          return await shareBytes(keyFileName(own.call), new TextEncoder().encode(text), 'application/json');
        } finally { own.pair.seed.fill(0); }
      },
      importKey: async (text, password, replace) => {
        const file = await readKeyFile(text, password);
        try {
          const result = await keys().importOwn(file.pair, file.created, replace, file.call);
          if (result === 'stored') setSignSwitch(true);
          return result;
        } finally { file.pair.seed.fill(0); }
      },
      confirm: (call, fp) => keys().confirm(call, fp),
      unconfirm: call => keys().unconfirm(call),
      remove: (call, fp) => keys().remove(call, fp),
    };
  }, []);

  return (
    <IonPage>
      <IonHeader>
        <IonToolbar>
          <IonButtons slot="start"><IonBackButton defaultHref="/info" /></IonButtons>
          <IonTitle>Signature keys</IonTitle>
        </IonToolbar>
      </IonHeader>
      <IonContent className="ion-padding">
        <KeysContent view={view} canSign={canSign} focusCall={focusCall} nodeCall={nodeCall} now={now} actions={actions} />
      </IonContent>
    </IonPage>
  );
};

export default Mc5Keys;
