import React from 'react';
import { IonButton, IonContent, IonHeader, IonPage, IonTitle, IonToolbar } from '@ionic/react';
import LogS from '../utils/LogService';

// Catches a render error of one tab page. Without it React unmounts the whole app and only a white
// screen is left. The other tabs stay usable, the page shows a hint and can be rendered again.
interface Props {
  name: string,
  children: React.ReactNode
}

interface State {
  error: string | null
}

class PageErrorBoundary extends React.Component<Props, State> {
  state: State = { error: null };

  static getDerivedStateFromError(error: unknown): State {
    return { error: error instanceof Error ? error.message : String(error) };
  }

  componentDidCatch(error: unknown, info: React.ErrorInfo) {
    LogS.log(1, "Page " + this.props.name + " crashed: " + (error instanceof Error ? error.stack ?? error.message : String(error))
      + (info.componentStack ? " at" + info.componentStack.split("\n").slice(0, 4).join(" ") : ""));
  }

  render() {
    if (this.state.error === null) return this.props.children;
    return (
      <IonPage>
        <IonHeader>
          <IonToolbar className="mc-toolbar">
            <IonTitle>{this.props.name}</IonTitle>
          </IonToolbar>
        </IonHeader>
        <IonContent className="ion-padding">
          <p>This page could not be shown. The other tabs still work, the error is written to the app log.</p>
          <p><small>{this.state.error}</small></p>
          <IonButton fill="outline" onClick={() => this.setState({ error: null })}>Try again</IonButton>
        </IonContent>
      </IonPage>
    );
  }
}

export default PageErrorBoundary;
