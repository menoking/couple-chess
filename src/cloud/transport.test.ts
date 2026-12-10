import { afterEach, describe, expect, it, vi } from 'vitest';
import { createTransport } from './transport';

const fake = vi.hoisted(() => {
  const channels = new Map<string, {
    config: { private?: boolean };
    ready: (status: string) => void;
    track: ReturnType<typeof vi.fn>;
    send: ReturnType<typeof vi.fn>;
  }>();
  const removeChannel = vi.fn(async () => 'ok');
  return {
    channels, removeChannel,
    client: {
      removeChannel,
      channel: (topic: string, options: { config: { private?: boolean } }) => {
        const stub = {
          config: options.config,
          on: vi.fn(),
          ready: vi.fn<(status: string) => void>(),
          track: vi.fn(() => new Promise(() => undefined)),
          send: vi.fn(),
          subscribe(callback: (status: string) => void) { this.ready.mockImplementation(callback); }
        };
        channels.set(topic, stub);
        return stub;
      }
    }
  };
});
vi.mock('./client', () => ({ supabase: fake.client }));

describe('room transport handshake', () => {
  afterEach(() => { vi.unstubAllGlobals(); fake.channels.clear(); });

  it('prepares two private topics, replays a queued seat view, and starts while Presence registration is in flight', async () => {
    vi.stubGlobal('window', { setTimeout, clearTimeout });
    const room = createTransport('supabase', 'handshake', 0, {}, true);
    const connecting = room.connect();
    const lobby = fake.channels.get('cfc-room-handshake')!;
    const seat = fake.channels.get('cfc-room-handshake-s1')!;
    expect(fake.channels.size).toBe(2);
    expect([...fake.channels.values()].every(channel => channel.config.private)).toBe(true);
    room.sendTo(1, 'view', { seq: 3 });
    expect(seat.send).not.toHaveBeenCalled();
    lobby.ready('SUBSCRIBED');
    seat.ready('SUBSCRIBED');
    await connecting;
    expect(lobby.track).toHaveBeenCalledWith({ seat: 0 });
    expect(seat.send).toHaveBeenCalledWith({ type: 'broadcast', event: 'msg', payload: { kind: 'view', data: { seq: 3 } } });
    room.track({ lobbyLocked: true, themeIds: ['picked'] });
    lobby.ready('SUBSCRIBED');
    expect(lobby.track).toHaveBeenLastCalledWith({ seat: 0, lobbyLocked: true, themeIds: ['picked'] });
    room.close();
  });

  it('surfaces a failed handshake before reporting the room ready', async () => {
    vi.stubGlobal('window', { setTimeout, clearTimeout });
    const room = createTransport('supabase', 'offline', 1, {});
    const connecting = room.connect();
    Array.from(fake.channels.values()).forEach(channel => channel.ready('CHANNEL_ERROR'));
    await expect(connecting).rejects.toThrow('房间连接失败');
    room.close();
  });
});
