import { act, renderHook, waitFor } from '@testing-library/react';
import DatabaseService from '../../DBservices/DataBaseService';
import { mc5App } from '../../mc5/app';
import type { StoredObject } from '../../mc5/types';
import Mc5Store, { addObject, initialMc5State, putText, putTransfer, updateMc5 } from '../../store/Mc5Store';
import { makeMsg } from './testMsg';
import { markObjectsSeen, useMc5Chat } from './useMc5Chat';

const app = vi.hoisted(() => ({
  markSeen: vi.fn(async () => undefined), objectData: vi.fn(async (): Promise<Uint8Array | null> => new Uint8Array([1])), removeObject: vi.fn(async () => undefined),
  session: { startObject: vi.fn(async () => ({ xid: 1, objectId: 1 })) },
}));
vi.mock('../../mc5/app', () => ({ mc5App: () => app }));

const obj = (over: Partial<StoredObject> = {}): StoredObject => ({
  id: 1, direction: 1, peer: 'DK5EN-98', ownCall: 'DK5EN-1', kind: 1, format: 2, name: 'a.webp', size: 10, at: 2_000, seen: false, state: 'done', reason: 0, ...over,
});
const setup = (filter: string | null = 'DM', seen = false) => {
  const o = {
    msgArr: [makeMsg({ msgNr: 1, timestamp: 1_000 })], activeChatFilter: filter, groups: ['262'],
    isSeen: vi.fn(() => seen), notify: vi.fn(), onUnseenObject: vi.fn(), onError: vi.fn(),
  };
  return { o, ...renderHook((p) => useMc5Chat(p), { initialProps: o }) };
};

beforeEach(() => { Mc5Store.replace(initialMc5State()); vi.clearAllMocks(); });
afterEach(() => { vi.restoreAllMocks(); });

describe('useMc5Chat', () => {
  it('objects stand in the direct messages only', () => {
    updateMc5(s => addObject(s, obj()));
    expect(setup('DM').result.current.rows.map(r => r.kind)).toEqual(['msg', 'object']);
    for (const f of ['ALL', '262', null]) expect(setup(f).result.current.rows.map(r => r.kind)).toEqual(['msg']);
  });

  it('notifies once for a new object, not again after a new render', () => {
    const { o, rerender } = setup('ALL');
    act(() => updateMc5(s => addObject(s, obj())));
    rerender({ ...o, activeChatFilter: 'DM' });
    expect(o.notify).toHaveBeenCalledExactlyOnceWith('New Message from DK5EN-98', 'Image', true);
    expect(o.onUnseenObject).toHaveBeenCalledWith(2_000);
    expect(app.markSeen).not.toHaveBeenCalled();
  });

  it('an object that comes in on the screen is seen at once', () => {
    const { o } = setup('DM', true);
    act(() => updateMc5(s => addObject(s, obj())));
    expect(app.markSeen).toHaveBeenCalledTimes(1);
    expect(o.onUnseenObject).not.toHaveBeenCalled();
  });

  it('a blocked station: no notification, no row, no transfer, no count', () => {
    vi.spyOn(DatabaseService, 'isBlocked').mockReturnValue(true);
    const { o, result } = setup('DM');
    act(() => updateMc5(s => putTransfer(addObject(s, obj()), { direction: 1, xid: 4, peer: 'DK5EN-98', state: 'in_progress', reason: 0, done: 1, total: 2, meta: null }, 0)));
    expect(o.notify).not.toHaveBeenCalled();
    expect(result.current.rows).toHaveLength(1);
    expect(result.current.incoming).toEqual([]);
    expect(result.current.mergeUnseen({}).DM).toBeUndefined();
  });

  it('texts that are not sent stand in their own chat', () => {
    updateMc5(s => putText(putText(s, { id: 1, ref: 1, state: 'not_sent', reason: null, dst: '262', text: 'a', priority: 0, sign: false, at: 1, msgId: null }),
      { id: 2, ref: 2, state: 'sent', reason: null, dst: '262', text: 'b', priority: 0, sign: false, at: 1, msgId: 3 }));
    expect(setup('262').result.current.openTexts.map(t => t.id)).toEqual([1]);
    expect(setup('DM').result.current.openTexts).toEqual([]);
    updateMc5(s => putText(s, { id: 3, ref: 3, state: 'not_sent', reason: null, dst: '999', text: 'c', priority: 0, sign: false, at: 1, msgId: null }));
    expect(setup('DM').result.current.openTexts.map(t => t.id)).toEqual([3]); // no chat for this group
  });

  it('send again: the old object goes only after the new one has started', async () => {
    const { result, o } = setup();
    app.session.startObject.mockRejectedValueOnce(Object.assign(new Error('x'), { reason: 'busy' }));
    await act(async () => result.current.actions.onResend(obj({ direction: 0 })));
    expect(app.removeObject).not.toHaveBeenCalled();
    expect(o.onError).toHaveBeenCalledWith('Not sent', expect.stringContaining('Another transfer is running'));
    await act(async () => result.current.actions.onResend(obj({ direction: 0 })));
    await waitFor(() => expect(app.removeObject).toHaveBeenCalledWith(1));
  });

  it('send again: a new object that was not stored does not replace the old one, a failing removal is no failed transfer', async () => {
    const { result, o } = setup();
    app.session.startObject.mockResolvedValueOnce({ xid: 1, objectId: null } as never);
    await act(async () => result.current.actions.onResend(obj({ direction: 0 })));
    expect(app.removeObject).not.toHaveBeenCalled();
    app.removeObject.mockRejectedValueOnce(new Error('db'));
    await act(async () => result.current.actions.onResend(obj({ direction: 0 })));
    expect(o.onError).not.toHaveBeenCalled();
  });

  it('send again twice at once starts one transfer; the actions stay the same on every render', async () => {
    const { result, rerender, o } = setup();
    const before = result.current.actions;
    await act(async () => { before.onResend(obj({ direction: 0 })); before.onResend(obj({ direction: 0 })); });
    expect(app.session.startObject).toHaveBeenCalledTimes(1);
    rerender({ ...o });
    expect(result.current.actions).toBe(before);
  });

  it('only the direct messages mark objects as seen', () => {
    markObjectsSeen('ALL');
    expect(mc5App().markSeen).not.toHaveBeenCalled();
    markObjectsSeen('DM');
    expect(mc5App().markSeen).toHaveBeenCalledTimes(1);
  });
});
