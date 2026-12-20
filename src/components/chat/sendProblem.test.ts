import { sendProblem } from './chatUtils';

const ok = { text: 'hello', dest: 'DL1ABC-2', toField: true, priority: 0 as const, emcomAvailable: true };

describe('sendProblem', () => {
  it('a direct message without a callsign is not sent to all stations', () => {
    expect(sendProblem({ ...ok, dest: '' })?.[0]).toBe('No callsign');
    expect(sendProblem(ok)).toBeNull();
  });

  it('the channel to all and commands need no callsign', () => {
    expect(sendProblem({ ...ok, dest: '', toField: false })).toBeNull();
    expect(sendProblem({ ...ok, dest: '', text: '--listen 5' })).toBeNull();
  });

  it('an EMCOM message never goes out as a normal one', () => {
    for (const priority of [1, 2] as const) {
      expect(sendProblem({ ...ok, priority, emcomAvailable: false })?.[0]).toBe('Not sent as EMCOM');
      expect(sendProblem({ ...ok, priority, text: '--reboot' })?.[0]).toBe('Not sent as EMCOM');
      expect(sendProblem({ ...ok, priority })).toBeNull();
    }
    expect(sendProblem({ ...ok, emcomAvailable: false })).toBeNull();
  });
});
