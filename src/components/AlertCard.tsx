import { IonAlert } from "@ionic/react";
import './AlertCard.css';


interface IonAlertProps {
    isOpen: boolean;
    header: string;
    message: string;
    onDismiss: () => void;
    className?: string;
  }

export const AlertCard: React.FunctionComponent<IonAlertProps> = ({isOpen, header, message, onDismiss, className}) => {

    return (
        <>
            <IonAlert
                isOpen={isOpen}
                onDidDismiss={onDismiss}
                header={header}
                message={message}
                buttons={['OK']}
                className={className ? `alert ${className}` : "alert"}
            />
        </>
    );
}
    
export default AlertCard;