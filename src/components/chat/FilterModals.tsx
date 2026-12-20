import { IonButton, IonButtons, IonContent, IonHeader, IonIcon, IonInput, IonItem, IonLabel, IonList, IonModal, IonRadio, IonRadioGroup, IonText, IonTextarea, IonTitle, IonToolbar } from '@ionic/react';
import { add as addIcon, close as closeIcon, createOutline } from 'ionicons/icons';
import type { TextFilter } from '../../DBservices/DataBaseService';
import type { ChatFilters } from './useChatFilters';
import { getChannelLabel } from './chatUtils';

interface FilterModalsProps {
  filters: ChatFilters;
  blockedCallsigns: Record<string, string[]>;
  textFilters: Record<string, TextFilter[]>;
}

// the filter management modal (blocked callsigns and text filters, global and per channel)
// and the create/edit text filter modal
const FilterModals: React.FC<FilterModalsProps> = ({ filters, blockedCallsigns, textFilters }) => {
  const {
    showFilterModal, setShowFilterModal, filterModalChannel, addBlockOpenFor, setAddBlockOpenFor, addBlockText, setAddBlockText,
    isOpenTextFilterModal, setIsOpenTextFilterModal, tfChannelContext, tfScope, setTfScope, tfMatchType, setTfMatchType, tfText, setTfText,
    handleAddBlockedCallsign, handleUnblockCallsign, handleClearAllBlocks, openManualTextFilter, openEditTextFilter,
    handleRemoveTextFilter, handleClearAllTextFilters, applyTextFilter,
  } = filters;

  return (
    <>
      <IonModal isOpen={showFilterModal} onDidDismiss={() => { setShowFilterModal(false); setAddBlockOpenFor(null); }}>
        <IonHeader>
          <IonToolbar>
            <IonTitle>Filters</IonTitle>
            <IonButtons slot="end">
              <IonButton onClick={() => setShowFilterModal(false)}>Close</IonButton>
            </IonButtons>
          </IonToolbar>
        </IonHeader>
        <IonContent className="ion-padding">
          <IonText color="primary"><h2>Filter Global</h2></IonText>

          <div className="filter-subgroup-header">
            <IonText><h3>Blocked Callsigns</h3></IonText>
            <IonButton size="small" fill="clear" onClick={() => { setAddBlockOpenFor(addBlockOpenFor === "GLOBAL" ? null : "GLOBAL"); setAddBlockText(""); }}>
              <IonIcon icon={addIcon} />
            </IonButton>
          </div>
          {addBlockOpenFor === "GLOBAL" && (
            <IonItem>
              <IonInput placeholder="Callsign" value={addBlockText} onIonInput={e => setAddBlockText((e.detail.value ?? "").toString())}></IonInput>
              <IonButton slot="end" onClick={() => handleAddBlockedCallsign("GLOBAL")}>Apply</IonButton>
              <IonButton slot="end" fill="clear" onClick={() => { setAddBlockOpenFor(null); setAddBlockText(""); }}>
                <IonIcon icon={closeIcon} />
              </IonButton>
            </IonItem>
          )}
          <IonList>
            {(blockedCallsigns["GLOBAL"] || []).map(call => (
              <IonItem key={"global-block-" + call}>
                <IonLabel>{call}</IonLabel>
                <IonButton slot="end" fill="clear" onClick={() => handleUnblockCallsign("GLOBAL", call)}>
                  <IonIcon icon={closeIcon} color="danger" />
                </IonButton>
              </IonItem>
            ))}
          </IonList>
          <IonButton expand="block" fill="outline" color="danger" onClick={() => handleClearAllBlocks("GLOBAL")}>Delete All Callsign Blocks</IonButton>

          <div id="spacer_modal"></div>

          <div className="filter-subgroup-header">
            <IonText><h3>Text Filters</h3></IonText>
            <IonButton size="small" fill="clear" onClick={() => openManualTextFilter("GLOBAL")}>
              <IonIcon icon={addIcon} />
            </IonButton>
          </div>
          <IonList>
            {(textFilters["GLOBAL"] || []).map(filter => (
              <IonItem key={"global-text-" + filter.id}>
                <IonLabel>{filter.text} ({filter.matchType === "exact" ? "Exact" : "Consists Of"})</IonLabel>
                <IonButton slot="end" fill="clear" onClick={() => openEditTextFilter("GLOBAL", filter)}>
                  <IonIcon icon={createOutline} />
                </IonButton>
                <IonButton slot="end" fill="clear" onClick={() => handleRemoveTextFilter("GLOBAL", filter.id)}>
                  <IonIcon icon={closeIcon} color="danger" />
                </IonButton>
              </IonItem>
            ))}
          </IonList>
          <IonButton expand="block" fill="outline" color="danger" onClick={() => handleClearAllTextFilters("GLOBAL")}>Delete All Textfilters</IonButton>

          <div id="spacer_modal"></div>

          <IonText color="primary"><h2>Filter {getChannelLabel(filterModalChannel)}</h2></IonText>

          <div className="filter-subgroup-header">
            <IonText><h3>Blocked Callsigns</h3></IonText>
            <IonButton size="small" fill="clear" onClick={() => { setAddBlockOpenFor(addBlockOpenFor === filterModalChannel ? null : filterModalChannel); setAddBlockText(""); }}>
              <IonIcon icon={addIcon} />
            </IonButton>
          </div>
          {addBlockOpenFor === filterModalChannel && (
            <IonItem>
              <IonInput placeholder="Callsign" value={addBlockText} onIonInput={e => setAddBlockText((e.detail.value ?? "").toString())}></IonInput>
              <IonButton slot="end" onClick={() => handleAddBlockedCallsign(filterModalChannel)}>Apply</IonButton>
              <IonButton slot="end" fill="clear" onClick={() => { setAddBlockOpenFor(null); setAddBlockText(""); }}>
                <IonIcon icon={closeIcon} />
              </IonButton>
            </IonItem>
          )}
          <IonList>
            {(blockedCallsigns[filterModalChannel] || []).map(call => (
              <IonItem key={"channel-block-" + call}>
                <IonLabel>{call}</IonLabel>
                <IonButton slot="end" fill="clear" onClick={() => handleUnblockCallsign(filterModalChannel, call)}>
                  <IonIcon icon={closeIcon} color="danger" />
                </IonButton>
              </IonItem>
            ))}
          </IonList>
          <IonButton expand="block" fill="outline" color="danger" onClick={() => handleClearAllBlocks(filterModalChannel)}>Delete All Callsign Blocks</IonButton>

          <div id="spacer_modal"></div>

          <div className="filter-subgroup-header">
            <IonText><h3>Text Filters</h3></IonText>
            <IonButton size="small" fill="clear" onClick={() => openManualTextFilter(filterModalChannel)}>
              <IonIcon icon={addIcon} />
            </IonButton>
          </div>
          <IonList>
            {(textFilters[filterModalChannel] || []).map(filter => (
              <IonItem key={"channel-text-" + filter.id}>
                <IonLabel>{filter.text} ({filter.matchType === "exact" ? "Exact" : "Consists Of"})</IonLabel>
                <IonButton slot="end" fill="clear" onClick={() => openEditTextFilter(filterModalChannel, filter)}>
                  <IonIcon icon={createOutline} />
                </IonButton>
                <IonButton slot="end" fill="clear" onClick={() => handleRemoveTextFilter(filterModalChannel, filter.id)}>
                  <IonIcon icon={closeIcon} color="danger" />
                </IonButton>
              </IonItem>
            ))}
          </IonList>
          <IonButton expand="block" fill="outline" color="danger" onClick={() => handleClearAllTextFilters(filterModalChannel)}>Delete All Textfilters</IonButton>
        </IonContent>
      </IonModal>

      <IonModal isOpen={isOpenTextFilterModal} onDidDismiss={() => setIsOpenTextFilterModal(false)}>
        <IonHeader>
          <IonToolbar>
            <IonTitle>Filter Text</IonTitle>
            <IonButtons slot="end">
              <IonButton onClick={() => setIsOpenTextFilterModal(false)}>Close</IonButton>
            </IonButtons>
          </IonToolbar>
        </IonHeader>
        <IonContent className="ion-padding">
          <IonText><h3>Apply To</h3></IonText>
          <IonRadioGroup value={tfScope} onIonChange={e => setTfScope(e.detail.value)}>
            <IonItem>
              <IonLabel>Globally</IonLabel>
              <IonRadio slot="end" value="GLOBAL" />
            </IonItem>
            <IonItem>
              <IonLabel>{getChannelLabel(tfChannelContext)}</IonLabel>
              <IonRadio slot="end" value={tfChannelContext} />
            </IonItem>
          </IonRadioGroup>

          <div id="spacer_modal"></div>

          <IonText><h3>Match Type</h3></IonText>
          <IonRadioGroup value={tfMatchType} onIonChange={e => setTfMatchType(e.detail.value)}>
            <IonItem>
              <IonLabel>Exact Match</IonLabel>
              <IonRadio slot="end" value="exact" />
            </IonItem>
            <IonItem>
              <IonLabel>Consists Of</IonLabel>
              <IonRadio slot="end" value="contains" />
            </IonItem>
          </IonRadioGroup>

          <div id="spacer_modal"></div>

          <IonItem>
            <IonTextarea
              value={tfText}
              onIonInput={e => setTfText(e.detail.value ?? "")}
              autoGrow={true}
              rows={3}
              placeholder="Text to filter">
            </IonTextarea>
          </IonItem>

          <div id="spacer_modal"></div>

          <IonButton expand="block" onClick={() => applyTextFilter()}>Apply</IonButton>
        </IonContent>
      </IonModal>
    </>
  );
};

export default FilterModals;
