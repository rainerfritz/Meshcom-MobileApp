import type { MsgType } from '../../utils/AppInterfaces';

// test fixture: a chat message with sensible defaults
export const makeMsg = (over: Partial<MsgType> = {}): MsgType => ({
  timestamp: 1700000000000,
  msgNr: 1,
  msgTime: '12:34',
  fromCall: 'DK5EN-1',
  toCall: '*',
  msgTXT: 'hello',
  via: '',
  ack: 0,
  ackCall: '',
  isDM: 0,
  isGrpMsg: 0,
  grpNum: 0,
  notify: 0,
  ...over,
});
