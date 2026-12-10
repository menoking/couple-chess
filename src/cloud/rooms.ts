import type { RealtimeChannel } from '@supabase/supabase-js';
import type { GameMode } from '../types';
import type { Role, Seat } from '../rules/types';
import { assignSeats, otherSeat, roleOfSeat, seatOfRole } from '../rules/identity';
import { supabase } from './client';
import { SpaceInfo } from './types';
import { getDeviceId } from './device';
import { diagLog } from './diagnostics';

export interface RoomTicket {
  roomId: string;
  mode: GameMode;
  isHost: boolean;
  /** 本机实际坐的座位（已处理撞座） */
  mySeat: Seat;
  /** 权威端（房主）坐的座位 */
  hostSeat: Seat;
  /** 本机实际生效的性别（撞座时可能被调整） */
  myRole: Role;
  hostRole: Role;
}

export interface RoomAnnounce {
  roomId: string;
  mode: GameMode;
  hostRole?: Role;
  fromDevice?: string;
  closed?: boolean;
}

export function roomIdOf(spaceId: string, mode: GameMode): string {
  return `${spaceId}-${mode}`;
}

const SPACE_ROOM_TOPIC = (spaceId: string) => `cfc-space-rooms-${spaceId}`;

type RoomRole = 'host' | 'guest' | 'peer';

interface RoomPresenceTrack {
  roomId: string;
  mode: GameMode;
  role: RoomRole;
  at: number;
  gender: Role;
  seat?: Seat;
}

export interface RoomPresence {
  deviceId: string;
  roomId: string;
  role: RoomRole;
  at: number;
  gender?: Role;
  /** 设备实际坐的座位，后来者据此避开撞座 */
  seat?: Seat;
}

const presenceListeners = new Set<() => void>();
const sharedReadyWaiters = new Set<(ready: boolean) => void>();
let activeRoomId: string | null = null;
let activePresenceMeta: RoomPresenceTrack | null = null;

async function trackRoomPresence(channel: RealtimeChannel, meta: RoomPresenceTrack): Promise<void> {
  activePresenceMeta = meta;
  activeRoomId = meta.roomId;
  const result = await channel.track(meta);
  if (result !== 'ok') throw new Error('房间在线状态登记失败，请重新连接');
}

function readPresence(channel: RealtimeChannel, roomId: string): RoomPresence[] {
  const state = channel.presenceState() as Record<string, Array<{
    roomId?: string;
    role?: string;
    at?: number;
    gender?: string;
    seat?: number;
  }>>;
  const result: RoomPresence[] = [];
  Object.entries(state ?? {}).forEach(([deviceId, metas]) => {
    const meta = metas?.[0] ?? {};
    if (meta.roomId !== roomId) return;
    result.push({
      deviceId,
      roomId,
      role: meta.role === 'host' || meta.role === 'guest' ? meta.role : 'peer',
      at: typeof meta.at === 'number' ? meta.at : 0,
      gender: meta.gender === 'male' || meta.gender === 'female' ? meta.gender : undefined,
      seat: meta.seat === 0 || meta.seat === 1 ? meta.seat : undefined
    });
  });
  return result;
}

const rankOf = (entry: RoomPresence) => `${String(entry.at).padStart(16, '0')}#${entry.deviceId}`;

/** 纯函数：根据在场设备决定我是否是房主，便于回归验证「后来者绝不抢房主」。 */
export function decideHost(peers: RoomPresence[], myId: string, at: number): boolean {
  const everyone = [...peers];
  if (!everyone.some(entry => entry.deviceId === myId)) {
    everyone.push({ deviceId: myId, roomId: peers[0]?.roomId ?? '', role: 'peer', at });
  }
  const earliest = everyone.slice().sort((a, b) => rankOf(a).localeCompare(rankOf(b)))[0];
  const others = peers.filter(entry => entry.deviceId !== myId);

  if (others.some(entry => entry.role === 'host')) return false;
  if (others.length > 0 && others.every(entry => entry.role === 'guest')) return true;
  return earliest?.deviceId === myId;
}

// 已坐稳的两位优先，近乎同时开房的设备按同一顺序争取剩余座位。
export function roomHasSeat(peers: RoomPresence[], myId: string, at: number): boolean {
  const others = peers.filter(peer => peer.deviceId !== myId);
  if (others.length < 2) return true;
  const candidates = [...others, peers.find(peer => peer.deviceId === myId) ?? {
    deviceId: myId, at, role: 'peer' as const, roomId: ''
  }];
  candidates.sort((a, b) => Number(a.role === 'peer') - Number(b.role === 'peer') ||
    rankOf(a).localeCompare(rankOf(b)));
  return candidates.slice(0, 2).some(peer => peer.deviceId === myId);
}

/** Presence 事件驱动等待：看到对方立即返回；无人时只留一个很短的稳定窗口。 */
async function waitForPresence(
  channel: RealtimeChannel,
  roomId: string,
  minPeers: number,
  timeoutMs: number,
  settleMs = 120
): Promise<RoomPresence[]> {
  const initial = readPresence(channel, roomId);
  if (initial.length >= minPeers) return initial;
  return new Promise(resolve => {
    let done = false;
    let settleTimer: number | null = null;
    const timeout = window.setTimeout(() => finish(), timeoutMs);
    const finish = () => {
      if (done) return;
      done = true;
      if (settleTimer !== null) window.clearTimeout(settleTimer);
      window.clearTimeout(timeout);
      presenceListeners.delete(onPresence);
      resolve(readPresence(channel, roomId));
    };
    const scheduleSettle = () => {
      if (settleTimer !== null) window.clearTimeout(settleTimer);
      settleTimer = window.setTimeout(finish, settleMs);
    };
    const onPresence = () => {
      if (readPresence(channel, roomId).length >= minPeers) finish();
      else scheduleSettle();
    };
    presenceListeners.add(onPresence);
    // 如果 track 的 sync 在注册监听前已经到达，也不会退回过去的 600ms 轮询。
    scheduleSettle();
  });
}

/**
 * 进入「账号 + 玩法」这唯一一间房，并决定我是房主还是访客。
 * 规则：先到先当房主，后来者无条件加入；性别随 Presence 广播，供座位分配用。
 */
export async function enterOnlineRoom(
  space: SpaceInfo,
  mode: GameMode,
  myRole: Role,
  forceHost = false
): Promise<RoomTicket | null> {
  const client = supabase;
  if (!client) {
    diagLog('room:no-client', { mode });
    return null;
  }

  const roomId = roomIdOf(space.id, mode);
  const myId = getDeviceId();
  const at = Date.now();
  diagLog('room:begin', { room: roomId.slice(-8), device: myId.slice(0, 8), gender: myRole });

  if (activeRoomId && activeRoomId !== roomId) await leaveOnlineRoom(activeRoomId);

  // 大厅发现与房主选举复用同一个常驻小屋频道，不再为每次进房额外握手。
  const channel = getRoomChannel(client, space.id);
  await waitForSharedChannel();
  await trackRoomPresence(channel, { roomId, mode, role: 'peer', at, gender: myRole });
  diagLog('room:presence-ready', { ms: Date.now() - at });

  const peers = await waitForPresence(channel, roomId, 2, 600, 140);
  // forceHost：对方已离线时由本机接管，避免永远停在「正在连接房间」
  if (!roomHasSeat(peers, myId, at)) {
    await leaveOnlineRoom(roomId);
    throw new Error('房间已有两位玩家，请等一位退出后再加入');
  }
  const others = peers.filter(peer => peer.deviceId !== myId);
  let isHost = (forceHost && others.every(peer => peer.role === 'guest')) || decideHost(peers, myId, at);

  // 房主坐自己性别对应的座位；访客优先自己座位，只有撞座才换到另一端。
  // 旧版本 Presence 可能没有 seat，用 gender 兜底，再不行就占另一个座。
  // 房主离线后，接替者使用空出的座位，已在房间里的访客保持原座位。
  const existingGuest = isHost ? others.find(entry => entry.role === 'guest') : undefined;
  const effectiveRole = existingGuest?.seat !== undefined ? roleOfSeat(otherSeat(existingGuest.seat)) : myRole;
  const preferred = seatOfRole(effectiveRole);
  const hostSeatOf = (entry: RoomPresence | undefined, fallback: Seat): Seat =>
    entry?.seat !== undefined
      ? entry.seat
      : entry?.gender
        ? seatOfRole(entry.gender)
        : fallback;

  const hostMeta = others.find(entry => entry.role === 'host')
    ?? others.filter(entry => entry.role === 'peer').sort((a, b) => rankOf(a).localeCompare(rankOf(b)))[0];
  let hostSeat: Seat = isHost ? preferred : hostSeatOf(hostMeta, otherSeat(preferred));
  let seats = assignSeats({ myRole: effectiveRole, hostSeat, isHost });

  await trackRoomPresence(channel, {
    roomId,
    mode,
    role: isHost ? 'host' : 'guest',
    at,
    gender: seats.effectiveRole,
    seat: seats.mySeat
  });

  // 二次仲裁：两端几乎同时进房时，Presence 可能还没互相同步，会双双自认房主。
  // 只有「自认房主」才需要再确认一轮；访客直接返回，省掉一次等待。
  let settledPeers = peers;
  if (isHost) {
    settledPeers = await waitForPresence(channel, roomId, 2, 450, 100);
  }
  if (!roomHasSeat(settledPeers, myId, at)) {
    await leaveOnlineRoom(roomId);
    throw new Error('房间已有两位玩家，请等一位退出后再加入');
  }
  const rivalHost = settledPeers
    .filter(entry => entry.role === 'host' && entry.deviceId !== myId)
    .sort((a, b) => rankOf(a).localeCompare(rankOf(b)))[0];
  if (isHost && rivalHost && rankOf(rivalHost) < rankOf({ deviceId: myId, roomId, role: 'host', at })) {
    isHost = false;
    hostSeat = hostSeatOf(rivalHost, otherSeat(preferred));
    seats = assignSeats({ myRole, hostSeat, isHost });
    await trackRoomPresence(channel, {
      roomId,
      mode,
      role: 'guest',
      at,
      gender: seats.effectiveRole,
      seat: seats.mySeat
    });
    diagLog('room:demoted', { rival: rivalHost.deviceId.slice(0, 8), mySeat: seats.mySeat });
  }

  diagLog('room:decided', {
    ms: Date.now() - at,
    peers: settledPeers.map(entry => `${entry.deviceId.slice(0, 8)}:${entry.role}:${entry.gender ?? '-'}:${entry.seat ?? '-'}`),
    isHost,
    mySeat: seats.mySeat,
    hostSeat: seats.hostSeat,
    flipped: seats.flipped
  });
  diagLog('room:done', { ms: Date.now() - at });

  return {
    roomId,
    mode,
    isHost,
    mySeat: seats.mySeat,
    hostSeat: seats.hostSeat,
    myRole: seats.effectiveRole,
    hostRole: roleOfSeat(seats.hostSeat)
  };
}

export async function leaveOnlineRoom(roomId: string): Promise<void> {
  if (activeRoomId !== roomId || !sharedChannel) return;
  activeRoomId = null;
  activePresenceMeta = null;
  await sharedChannel.untrack();
  releaseUnusedChannel();
}

/** 同一间屋子只开一个频道：房主用它广播，另一方用它接收。 */
const roomListeners = new Set<(room: RoomAnnounce) => void>();
let sharedChannel: RealtimeChannel | null = null;
let sharedSpaceId: string | null = null;
let sharedSubscribed = false;
let hostedRoom: RoomAnnounce | null = null;
const pendingRoomAnnouncements = new Map<string, RoomAnnounce>();

function releaseUnusedChannel(): void {
  // StrictMode 会立刻重新订阅同一小屋，等这一轮 effect 全部执行完再释放。
  queueMicrotask(() => {
    if (roomListeners.size || activeRoomId || hostedRoom || !sharedChannel || !supabase) return;
    const channel = sharedChannel;
    sharedChannel = null;
    sharedSpaceId = null;
    sharedSubscribed = false;
    sharedReadyWaiters.forEach(finish => finish(false));
    void supabase.removeChannel(channel);
  });
}

function getRoomChannel(client: NonNullable<typeof supabase>, spaceId: string): RealtimeChannel {
  if (sharedChannel && sharedSpaceId === spaceId) return sharedChannel;
  if (sharedChannel) {
    sharedReadyWaiters.forEach(finish => finish(false));
    void client.removeChannel(sharedChannel);
  }
  hostedRoom = null;

  sharedSubscribed = false;
  activeRoomId = null;
  activePresenceMeta = null;
  pendingRoomAnnouncements.clear();
  const channel = client.channel(SPACE_ROOM_TOPIC(spaceId), {
    config: { private: true, presence: { key: getDeviceId() } }
  });
  sharedChannel = channel;
  sharedSpaceId = spaceId;
  channel.on('broadcast', { event: 'room-open' }, payload => {
    if (sharedChannel !== channel) return;
    const data = payload.payload as RoomAnnounce | undefined;
    if (!data || data.roomId !== roomIdOf(spaceId, data.mode) || data.fromDevice === getDeviceId()) return;
    roomListeners.forEach(listener => listener(data));
  });
  channel.on('broadcast', { event: 'room-query' }, () => {
    if (sharedChannel === channel && hostedRoom) broadcastRoom(channel, hostedRoom);
  });
  channel.on('presence', { event: 'sync' }, () => {
    if (sharedChannel !== channel) return;
    presenceListeners.forEach(listener => listener());
  });
  channel.subscribe(status => {
    if (sharedChannel !== channel) return;
    if (status !== 'SUBSCRIBED') {
      sharedSubscribed = false;
      sharedReadyWaiters.forEach(finish => finish(false));
      return;
    }
    sharedSubscribed = true;
    if (activePresenceMeta) void channel.track(activePresenceMeta);
    sharedReadyWaiters.forEach(finish => finish(true));
    if (roomListeners.size) void channel.send({ type: 'broadcast', event: 'room-query', payload: {} });
    sharedReadyWaiters.clear();
    // startRoomHeartbeat 可能早于 SUBSCRIBED；订阅成功后立即补发，不再等下一次心跳。
    pendingRoomAnnouncements.forEach(announce => {
      channel.send({
        type: 'broadcast',
        event: 'room-open',
        payload: { ...announce, fromDevice: getDeviceId() }
      });
    });
    pendingRoomAnnouncements.clear();
  });
  return channel;
}

function waitForSharedChannel(): Promise<void> {
  if (sharedSubscribed) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const finish = (ready: boolean) => {
      window.clearTimeout(timeout);
      sharedReadyWaiters.delete(finish);
      if (ready) resolve();
      else reject(new Error('小屋连接失败，请检查网络并确认已执行新版 supabase/fix-cloud.sql'));
    };
    const timeout = window.setTimeout(() => finish(false), 10000);
    sharedReadyWaiters.add(finish);
  });
}

function broadcastRoom(channel: RealtimeChannel, announce: RoomAnnounce): void {
  if (!sharedSubscribed) {
    pendingRoomAnnouncements.set(announce.roomId, announce);
    return;
  }
  channel.send({
    type: 'broadcast',
    event: 'room-open',
    payload: { ...announce, fromDevice: getDeviceId() }
  });
}

export function startRoomHeartbeat(
  space: SpaceInfo,
  roomId: string,
  mode: GameMode,
  hostRole: Role = 'male'
): () => void {
  const client = supabase;
  if (!client) return () => undefined;

  const channel = getRoomChannel(client, space.id);
  const announcement = { roomId, mode, hostRole };
  hostedRoom = announcement;
  const send = () => broadcastRoom(channel, announcement);
  send();
  const timer = window.setInterval(send, 5000);

  return () => {
    window.clearInterval(timer);
    if (hostedRoom !== announcement) return;
    hostedRoom = null;
    pendingRoomAnnouncements.delete(roomId);
    broadcastRoom(channel, { roomId, mode, hostRole, closed: true });
  };
}

/** 常驻监听别的设备「我来玩了」的通知 */
export function subscribeSpaceRooms(
  space: SpaceInfo,
  onAnnounce: (room: RoomAnnounce) => void
): () => void {
  const client = supabase;
  if (!client) return () => undefined;

  const channel = getRoomChannel(client, space.id);
  roomListeners.add(onAnnounce);
  if (sharedSubscribed) void channel.send({ type: 'broadcast', event: 'room-query', payload: {} });

  return () => {
    roomListeners.delete(onAnnounce);
    releaseUnusedChannel();
  };
}
