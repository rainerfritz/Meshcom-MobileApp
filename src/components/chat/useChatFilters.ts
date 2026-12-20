import { useState } from 'react';
import type { OverlayEventDetail } from '@ionic/core';
import DatabaseService, { TextFilter } from '../../DBservices/DataBaseService';
import ChatSettingsStore from '../../store/ChatSettingsStore';

// state and handlers of the block-callsign flow and the callsign / text filter modals
export function useChatFilters() {

  // block callsign flow: action sheet for the scope, then a confirm alert
  const [blockCandidateCall, setBlockCandidateCall] = useState<string>("");
  const [isOpenBlockScopeAS, setIsOpenBlockScopeAS] = useState<boolean>(false);
  const [shConfirmBlockAlert, setShConfirmBlockAlert] = useState<boolean>(false);
  const [confirmBlockScope, setConfirmBlockScope] = useState<string>("");

  // filter management modal
  const [showFilterModal, setShowFilterModal] = useState<boolean>(false);
  const [filterModalChannel, setFilterModalChannel] = useState<string>("");
  // which section's inline "add blocked callsign" input is open ("GLOBAL" | channel | null)
  const [addBlockOpenFor, setAddBlockOpenFor] = useState<string | null>(null);
  const [addBlockText, setAddBlockText] = useState<string>("");

  // create/edit text filter modal
  const [isOpenTextFilterModal, setIsOpenTextFilterModal] = useState<boolean>(false);
  const [tfChannelContext, setTfChannelContext] = useState<string>("ALL");
  const [tfScope, setTfScope] = useState<string>("GLOBAL");
  const [tfMatchType, setTfMatchType] = useState<'exact' | 'contains'>('exact');
  const [tfText, setTfText] = useState<string>("");
  const [tfEditId, setTfEditId] = useState<string | null>(null);
  const [tfEditPrevScope, setTfEditPrevScope] = useState<string | null>(null);

  // handle the Global / This Chat Only / Cancel choice after picking "Block Callsign"
  const handleBlockScopeSheet = (detailAS: OverlayEventDetail) => {
    setIsOpenBlockScopeAS(false);
    if (detailAS.data && detailAS.data.scope && detailAS.data.scope !== "cancel") {
      setConfirmBlockScope(detailAS.data.scope);
      setShConfirmBlockAlert(true);
    }
  }

  // apply the block after user confirms, persist it and refresh the shared store
  const applyBlockCallsign = async () => {
    setShConfirmBlockAlert(false);
    await DatabaseService.blockCallsign(confirmBlockScope, blockCandidateCall);
    ChatSettingsStore.update(s => { s.blockedCallsigns = DatabaseService.getBlockedCallsignsSnapshot(); });
  }

  // remove a single blocked callsign from a channel (or GLOBAL)
  const handleUnblockCallsign = async (channel: string, callsign: string) => {
    await DatabaseService.unblockCallsign(channel, callsign);
    ChatSettingsStore.update(s => { s.blockedCallsigns = DatabaseService.getBlockedCallsignsSnapshot(); });
  }

  // remove all blocked callsigns for a channel (or GLOBAL)
  const handleClearAllBlocks = async (channel: string) => {
    await DatabaseService.clearBlockedCallsigns(channel);
    ChatSettingsStore.update(s => { s.blockedCallsigns = DatabaseService.getBlockedCallsignsSnapshot(); });
  }

  // manually add a blocked callsign from the filter modal's inline input
  const handleAddBlockedCallsign = async (channel: string) => {
    if (!addBlockText.trim()) return;
    await DatabaseService.blockCallsign(channel, addBlockText.trim());
    ChatSettingsStore.update(s => { s.blockedCallsigns = DatabaseService.getBlockedCallsignsSnapshot(); });
    setAddBlockOpenFor(null);
    setAddBlockText("");
  }

  // open the create-text-filter modal, prefilled with a message's text (from the long-press menu)
  const openTextFilterForMessage = (channel: string, msgTxt: string) => {
    setTfChannelContext(channel);
    setTfScope(channel);
    setTfMatchType("exact");
    setTfText(msgTxt);
    setTfEditId(null);
    setTfEditPrevScope(null);
    setIsOpenTextFilterModal(true);
  }

  // open the edit-text-filter modal for an existing filter (from the filter management modal)
  const openEditTextFilter = (channel: string, filter: TextFilter) => {
    setTfChannelContext(channel);
    setTfScope(channel);
    setTfMatchType(filter.matchType);
    setTfText(filter.text);
    setTfEditId(filter.id);
    setTfEditPrevScope(channel);
    setIsOpenTextFilterModal(true);
  }

  // open the create-text-filter modal manually from the filter management modal (not tied to a message)
  const openManualTextFilter = (scope: string) => {
    setTfChannelContext(filterModalChannel);
    setTfScope(scope);
    setTfMatchType("contains");
    setTfText("");
    setTfEditId(null);
    setTfEditPrevScope(null);
    setIsOpenTextFilterModal(true);
  }

  // persist the create/edit text filter form, moving it between scopes if changed
  const applyTextFilter = async () => {
    if (!tfText.trim()) return;
    const filter: TextFilter = {
      id: tfEditId || (Date.now().toString(36) + Math.random().toString(36).slice(2)),
      text: tfText,
      matchType: tfMatchType,
    };
    if (tfEditId && tfEditPrevScope && tfEditPrevScope !== tfScope) {
      await DatabaseService.removeTextFilter(tfEditPrevScope, tfEditId);
    }
    await DatabaseService.addOrUpdateTextFilter(tfScope, filter);
    ChatSettingsStore.update(s => { s.textFilters = DatabaseService.getTextFiltersSnapshot(); });
    setIsOpenTextFilterModal(false);
    setTfEditId(null);
    setTfEditPrevScope(null);
    setTfText("");
  }

  // remove a single text filter from a channel (or GLOBAL)
  const handleRemoveTextFilter = async (channel: string, filterId: string) => {
    await DatabaseService.removeTextFilter(channel, filterId);
    ChatSettingsStore.update(s => { s.textFilters = DatabaseService.getTextFiltersSnapshot(); });
  }

  // remove all text filters for a channel (or GLOBAL)
  const handleClearAllTextFilters = async (channel: string) => {
    await DatabaseService.clearTextFilters(channel);
    ChatSettingsStore.update(s => { s.textFilters = DatabaseService.getTextFiltersSnapshot(); });
  }

  // open the filter management modal for a given channel
  const openFilterModal = (channel: string, e: React.MouseEvent) => {
    e.stopPropagation();
    setFilterModalChannel(channel);
    setShowFilterModal(true);
  }

  return {
    blockCandidateCall, setBlockCandidateCall,
    isOpenBlockScopeAS, setIsOpenBlockScopeAS,
    shConfirmBlockAlert, setShConfirmBlockAlert,
    confirmBlockScope,
    showFilterModal, setShowFilterModal,
    filterModalChannel,
    addBlockOpenFor, setAddBlockOpenFor,
    addBlockText, setAddBlockText,
    isOpenTextFilterModal, setIsOpenTextFilterModal,
    tfChannelContext, tfScope, setTfScope, tfMatchType, setTfMatchType, tfText, setTfText,
    handleBlockScopeSheet, applyBlockCallsign, handleUnblockCallsign, handleClearAllBlocks, handleAddBlockedCallsign,
    openTextFilterForMessage, openEditTextFilter, openManualTextFilter, applyTextFilter,
    handleRemoveTextFilter, handleClearAllTextFilters, openFilterModal,
  };
}

export type ChatFilters = ReturnType<typeof useChatFilters>;
