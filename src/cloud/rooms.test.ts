import { describe, expect, it } from 'vitest';
import { decideHost, roomHasSeat, type RoomPresence } from './rooms';

const peer = (deviceId: string, role: RoomPresence['role'], at: number): RoomPresence => ({
  deviceId,
  roomId: 'space-story',
  role,
  at
});

describe('room host election', () => {
  it('keeps settled players seated and admits only two simultaneous arrivals', () => {
    expect(roomHasSeat([peer('host', 'host', 8), peer('guest', 'guest', 10)], 'late', 1)).toBe(false);
    const arrivals = [peer('c', 'peer', 4), peer('b', 'peer', 4), peer('a', 'peer', 4)];
    expect(arrivals.filter(item => roomHasSeat(arrivals, item.deviceId, item.at)).map(item => item.deviceId)).toEqual(['b', 'a']);
  });

  it('keeps an existing host authoritative', () => {
    expect(decideHost([peer('host', 'host', 1), peer('guest', 'peer', 2)], 'guest', 2)).toBe(false);
  });

  it('uses stable arrival rank for simultaneous peers', () => {
    const peers = [peer('first', 'peer', 10), peer('second', 'peer', 10)];
    expect(decideHost(peers, 'first', 10)).toBe(true);
    expect(decideHost(peers, 'second', 10)).toBe(false);
  });

  it('allows takeover when every other device is only a guest', () => {
    expect(decideHost([peer('old-guest', 'guest', 1)], 'replacement', 2)).toBe(true);
  });
});
