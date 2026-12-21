import { act, renderHook } from '@testing-library/react';
import { LocalNotifications } from '@capacitor/local-notifications';
import { useLocalNotify } from './useLocalNotify';
import { notifyChannel } from './chatUtils';

vi.mock('@capacitor/local-notifications', () => ({
  LocalNotifications: {
    checkPermissions: vi.fn(),
    createChannel: vi.fn(),
    listChannels: vi.fn(),
    schedule: vi.fn(),
  },
}));

const ln = vi.mocked(LocalNotifications);
const NOW = new Date('2025-01-02T03:04:05Z');

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  vi.spyOn(console, 'log').mockImplementation(() => {});
  ln.checkPermissions.mockReset().mockResolvedValue({ display: 'granted' });
  ln.createChannel.mockReset().mockResolvedValue(undefined);
  ln.listChannels.mockReset().mockResolvedValue({ channels: [] });
  ln.schedule.mockReset().mockResolvedValue({ notifications: [] });
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const setup = async (platform: string, granted = true) => {
  ln.checkPermissions.mockResolvedValue({ display: granted ? 'granted' : 'denied' });
  const hook = renderHook(() => useLocalNotify(platform));
  await act(() => hook.result.current.hasNotifyPermission());
  return hook;
};

const scheduled = () => ln.schedule.mock.calls[0][0].notifications[0];

describe('notifyChannel', () => {
  it.each([
    [0, 0, 0, 'ALL'],
    [1, 0, 0, 'DM'],
    [1, 1, 262, '262'],
    [1, 1, 0, '0'],
    // not produced by the message parser: falls back to ALL
    [0, 1, 262, 'ALL'],
  ])('isDM=%i isGrpMsg=%i grpNum=%i -> %s', (isDM, isGrpMsg, grpNum, expected) => {
    expect(notifyChannel(isDM, isGrpMsg, grpNum)).toBe(expected);
  });
});

describe('useLocalNotify', () => {
  it('nothing is scheduled before the permission was checked', async () => {
    const { result } = renderHook(() => useLocalNotify('android'));
    await act(() => result.current.notifyMsgUser('t', 'b'));
    expect(ln.schedule).not.toHaveBeenCalled();
  });

  it('nothing is scheduled when the permission is not granted', async () => {
    const { result } = await setup('android', false);
    await act(() => result.current.notifyMsgUser('t', 'b'));
    expect(ln.schedule).not.toHaveBeenCalled();
    expect(ln.createChannel).not.toHaveBeenCalled();
  });

  it('android: creates the sound and the silent channel once permission is granted', async () => {
    await setup('android');
    expect(ln.createChannel).toHaveBeenCalledTimes(2);
    expect(ln.createChannel).toHaveBeenCalledWith(expect.objectContaining({ id: '1', sound: 'morse_r.wav' }));
    expect(ln.createChannel).toHaveBeenCalledWith(expect.objectContaining({ id: 'silent', sound: '', vibration: false }));
  });

  it('ios: no channels are created', async () => {
    await setup('ios');
    expect(ln.createChannel).not.toHaveBeenCalled();
  });

  it('a failing channel creation does not block notifications', async () => {
    ln.createChannel.mockRejectedValue(new Error('boom'));
    const { result } = await setup('android');
    await act(() => result.current.notifyMsgUser('t', 'b'));
    expect(ln.schedule).toHaveBeenCalledTimes(1);
  });

  it('android with sound: channel 1, sound file, own title and body, in one second', async () => {
    const { result } = await setup('android');
    await act(() => result.current.notifyMsgUser('From OE1ABC-2', 'hello', true));
    expect(ln.schedule).toHaveBeenCalledTimes(1);
    expect(scheduled()).toMatchObject({ title: 'From OE1ABC-2', body: 'hello', channelId: '1', sound: 'morse_r.wav' });
    expect(scheduled().schedule?.at?.getTime()).toBe(NOW.getTime() + 1000);
  });

  it('android without sound: silent channel and no sound file', async () => {
    const { result } = await setup('android');
    await act(() => result.current.notifyMsgUser('t', 'b', false));
    expect(scheduled()).toMatchObject({ channelId: 'silent', sound: '' });
  });

  it('sound is the default when playSound is not given', async () => {
    const { result } = await setup('android');
    await act(() => result.current.notifyMsgUser('t', 'b'));
    expect(scheduled()).toMatchObject({ channelId: '1', sound: 'morse_r.wav' });
  });

  it('ios with sound: default sound, no android channel', async () => {
    const { result } = await setup('ios');
    await act(() => result.current.notifyMsgUser('t', 'b', true));
    expect(scheduled()).toMatchObject({ title: 't', body: 'b', sound: 'default' });
    expect(scheduled()).not.toHaveProperty('channelId');
    expect(scheduled().schedule?.at?.getTime()).toBe(NOW.getTime() + 1000);
  });

  it('ios without sound: no sound key at all', async () => {
    const { result } = await setup('ios');
    await act(() => result.current.notifyMsgUser('t', 'b', false));
    expect(scheduled()).not.toHaveProperty('sound');
  });

  it('other platforms (web) schedule nothing', async () => {
    const { result } = await setup('web');
    await act(() => result.current.notifyMsgUser('t', 'b'));
    expect(ln.schedule).not.toHaveBeenCalled();
  });
});
