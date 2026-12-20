import { act, renderHook } from '@testing-library/react';
import ChatSettingsStore from '../../store/ChatSettingsStore';
import { useChatFilters } from './useChatFilters';

const db = vi.hoisted(() => ({
  blockCallsign: vi.fn(),
  unblockCallsign: vi.fn(),
  clearBlockedCallsigns: vi.fn(),
  getBlockedCallsignsSnapshot: vi.fn(),
  addOrUpdateTextFilter: vi.fn(),
  removeTextFilter: vi.fn(),
  clearTextFilters: vi.fn(),
  getTextFiltersSnapshot: vi.fn(),
}));
vi.mock('../../DBservices/DataBaseService', () => ({ default: db }));

const BLOCKED = { GLOBAL: ['OE1BAD-1'] };
const FILTERS = { ALL: [{ id: 'f1', text: 'spam', matchType: 'contains' as const }] };

beforeEach(() => {
  Object.values(db).forEach(fn => fn.mockReset().mockResolvedValue(undefined));
  db.getBlockedCallsignsSnapshot.mockReturnValue(BLOCKED);
  db.getTextFiltersSnapshot.mockReturnValue(FILTERS);
  ChatSettingsStore.update(s => { s.blockedCallsigns = {}; s.textFilters = {}; });
});

describe('useChatFilters: block callsign flow', () => {
  it('scope choice closes the sheet and opens the confirm alert with that scope', () => {
    const { result } = renderHook(() => useChatFilters());
    act(() => result.current.setIsOpenBlockScopeAS(true));
    act(() => result.current.handleBlockScopeSheet({ data: { scope: 'GLOBAL' } }));
    expect(result.current.isOpenBlockScopeAS).toBe(false);
    expect(result.current.shConfirmBlockAlert).toBe(true);
    expect(result.current.confirmBlockScope).toBe('GLOBAL');
  });

  it.each([
    ['cancel scope', { data: { scope: 'cancel' } }],
    ['no data (backdrop)', {}],
  ])('%s closes the sheet without a confirm alert', (_name, detail) => {
    const { result } = renderHook(() => useChatFilters());
    act(() => result.current.setIsOpenBlockScopeAS(true));
    act(() => result.current.handleBlockScopeSheet(detail));
    expect(result.current.isOpenBlockScopeAS).toBe(false);
    expect(result.current.shConfirmBlockAlert).toBe(false);
  });

  it('confirm blocks the candidate in the chosen scope and refreshes the store', async () => {
    const { result } = renderHook(() => useChatFilters());
    act(() => result.current.setBlockCandidateCall('OE1BAD-1'));
    act(() => result.current.handleBlockScopeSheet({ data: { scope: '262' } }));
    await act(() => result.current.applyBlockCallsign());
    expect(db.blockCallsign).toHaveBeenCalledWith('262', 'OE1BAD-1');
    expect(result.current.shConfirmBlockAlert).toBe(false);
    expect(ChatSettingsStore.getRawState().blockedCallsigns).toEqual(BLOCKED);
  });

  it('unblock and clear-all go to the database and refresh the store', async () => {
    const { result } = renderHook(() => useChatFilters());
    await act(() => result.current.handleUnblockCallsign('DM', 'OE1BAD-1'));
    expect(db.unblockCallsign).toHaveBeenCalledWith('DM', 'OE1BAD-1');
    expect(ChatSettingsStore.getRawState().blockedCallsigns).toEqual(BLOCKED);

    ChatSettingsStore.update(s => { s.blockedCallsigns = {}; });
    await act(() => result.current.handleClearAllBlocks('DM'));
    expect(db.clearBlockedCallsigns).toHaveBeenCalledWith('DM');
    expect(ChatSettingsStore.getRawState().blockedCallsigns).toEqual(BLOCKED);
  });

  it('manual add ignores an empty or blank text', async () => {
    const { result } = renderHook(() => useChatFilters());
    act(() => result.current.setAddBlockOpenFor('GLOBAL'));
    act(() => result.current.setAddBlockText('   '));
    await act(() => result.current.handleAddBlockedCallsign('GLOBAL'));
    expect(db.blockCallsign).not.toHaveBeenCalled();
    expect(result.current.addBlockOpenFor).toBe('GLOBAL');
  });

  it('manual add blocks the trimmed callsign, closes the inline input and clears the text', async () => {
    const { result } = renderHook(() => useChatFilters());
    act(() => result.current.setAddBlockOpenFor('DM'));
    act(() => result.current.setAddBlockText('  OE1BAD-1 '));
    await act(() => result.current.handleAddBlockedCallsign('DM'));
    expect(db.blockCallsign).toHaveBeenCalledWith('DM', 'OE1BAD-1');
    expect(result.current.addBlockOpenFor).toBeNull();
    expect(result.current.addBlockText).toBe('');
    expect(ChatSettingsStore.getRawState().blockedCallsigns).toEqual(BLOCKED);
  });
});

describe('useChatFilters: filter modals', () => {
  it('openFilterModal stops the click from reaching the list row and opens the modal for the channel', () => {
    const { result } = renderHook(() => useChatFilters());
    const stopPropagation = vi.fn();
    act(() => result.current.openFilterModal('262', { stopPropagation } as unknown as React.MouseEvent));
    expect(stopPropagation).toHaveBeenCalledTimes(1);
    expect(result.current.showFilterModal).toBe(true);
    expect(result.current.filterModalChannel).toBe('262');
  });

  it('text filter from a message: prefilled, exact match, scope is the channel', () => {
    const { result } = renderHook(() => useChatFilters());
    act(() => result.current.openTextFilterForMessage('DM', 'buy now'));
    expect(result.current.isOpenTextFilterModal).toBe(true);
    expect(result.current.tfChannelContext).toBe('DM');
    expect(result.current.tfScope).toBe('DM');
    expect(result.current.tfMatchType).toBe('exact');
    expect(result.current.tfText).toBe('buy now');
  });

  it('manual text filter: empty, "contains", context is the open filter modal channel', () => {
    const { result } = renderHook(() => useChatFilters());
    act(() => result.current.openFilterModal('262', { stopPropagation: vi.fn() } as unknown as React.MouseEvent));
    act(() => result.current.openManualTextFilter('GLOBAL'));
    expect(result.current.isOpenTextFilterModal).toBe(true);
    expect(result.current.tfChannelContext).toBe('262');
    expect(result.current.tfScope).toBe('GLOBAL');
    expect(result.current.tfMatchType).toBe('contains');
    expect(result.current.tfText).toBe('');
  });

  it('applying an empty text filter does nothing', async () => {
    const { result } = renderHook(() => useChatFilters());
    act(() => result.current.openManualTextFilter('GLOBAL'));
    act(() => result.current.setTfText('  '));
    await act(() => result.current.applyTextFilter());
    expect(db.addOrUpdateTextFilter).not.toHaveBeenCalled();
    expect(result.current.isOpenTextFilterModal).toBe(true);
  });

  it('applying a new text filter saves it with a fresh id, closes the modal and refreshes the store', async () => {
    const { result } = renderHook(() => useChatFilters());
    act(() => result.current.openTextFilterForMessage('ALL', 'spam'));
    await act(() => result.current.applyTextFilter());
    expect(db.addOrUpdateTextFilter).toHaveBeenCalledTimes(1);
    const [scope, filter] = db.addOrUpdateTextFilter.mock.calls[0];
    expect(scope).toBe('ALL');
    expect(filter).toEqual({ id: expect.any(String), text: 'spam', matchType: 'exact' });
    expect(filter.id.length).toBeGreaterThan(0);
    expect(db.removeTextFilter).not.toHaveBeenCalled();
    expect(result.current.isOpenTextFilterModal).toBe(false);
    expect(result.current.tfText).toBe('');
    expect(ChatSettingsStore.getRawState().textFilters).toEqual(FILTERS);
  });

  it('editing keeps the id and does not remove anything while the scope stays', async () => {
    const { result } = renderHook(() => useChatFilters());
    act(() => result.current.openEditTextFilter('ALL', { id: 'f1', text: 'spam', matchType: 'contains' }));
    expect(result.current.tfText).toBe('spam');
    expect(result.current.tfMatchType).toBe('contains');
    act(() => result.current.setTfText('spam2'));
    await act(() => result.current.applyTextFilter());
    expect(db.removeTextFilter).not.toHaveBeenCalled();
    expect(db.addOrUpdateTextFilter).toHaveBeenCalledWith('ALL', { id: 'f1', text: 'spam2', matchType: 'contains' });
  });

  it('editing with a changed scope removes the filter from the old scope first', async () => {
    const { result } = renderHook(() => useChatFilters());
    const order: string[] = [];
    db.removeTextFilter.mockImplementation(async () => { order.push('remove'); });
    db.addOrUpdateTextFilter.mockImplementation(async () => { order.push('add'); });
    act(() => result.current.openEditTextFilter('ALL', { id: 'f1', text: 'spam', matchType: 'contains' }));
    act(() => result.current.setTfScope('GLOBAL'));
    await act(() => result.current.applyTextFilter());
    expect(db.removeTextFilter).toHaveBeenCalledWith('ALL', 'f1');
    expect(db.addOrUpdateTextFilter).toHaveBeenCalledWith('GLOBAL', { id: 'f1', text: 'spam', matchType: 'contains' });
    expect(order).toEqual(['remove', 'add']);
  });

  it('remove and clear-all text filters go to the database and refresh the store', async () => {
    const { result } = renderHook(() => useChatFilters());
    await act(() => result.current.handleRemoveTextFilter('ALL', 'f1'));
    expect(db.removeTextFilter).toHaveBeenCalledWith('ALL', 'f1');
    expect(ChatSettingsStore.getRawState().textFilters).toEqual(FILTERS);

    ChatSettingsStore.update(s => { s.textFilters = {}; });
    await act(() => result.current.handleClearAllTextFilters('ALL'));
    expect(db.clearTextFilters).toHaveBeenCalledWith('ALL');
    expect(ChatSettingsStore.getRawState().textFilters).toEqual(FILTERS);
  });
});
