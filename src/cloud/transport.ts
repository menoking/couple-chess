import { RealtimeChannel } from '@supabase/supabase-js';
import { supabase } from './client';
import { getDeviceId } from './device';
import { Seat } from './types';

export type TransportKind = 'supabase' | 'local';

export interface PresenceMeta {
  seat: Seat;
  /** 上报的设备号：Presence key 用它，才能发现「两台设备抢同一座位」 */
  deviceId?: string;
  roomSessionId?: string;
  lobbyLocked?: boolean;
  themeIds?: string[];
}

export interface TransportHandlers {
  onPublic?: (kind: string, data: unknown) => void;
  onSeat?: (kind: string, data: unknown) => void;
  onPresence?: (seats: Seat[], metas?: PresenceMeta[]) => void;
}

export interface RoomTransport {
  kind: TransportKind;
  connect(): Promise<void>;
  send(kind: string, data: unknown): void;
  sendTo(seat: Seat, kind: string, data: unknown): void;
  /** 更新 Presence（锁卡包等关键状态走这条已验证可用的通道兜底） */
  track(meta: Omit<PresenceMeta, 'seat'>): void;
  close(): void;
}

const HEARTBEAT_MS = 2000;
const PRESENCE_TTL_MS = 6000;

/** 同一浏览器多标签页联机（用于本地验证，不依赖 Supabase） */
class LocalRoomTransport implements RoomTransport {
  kind: TransportKind = 'local';
  private pub: BroadcastChannel | null = null;
  private mine: BroadcastChannel | null = null;
  private peerChannel: BroadcastChannel | null = null;
  private peers = new Map<string, { time: number; meta: PresenceMeta }>();
  private heartbeat: number | null = null;
  private ownMeta: PresenceMeta;

  constructor(
    private roomId: string,
    private mySeat: Seat,
    private handlers: TransportHandlers
  ) {
    this.ownMeta = { seat: mySeat, deviceId: getDeviceId(true) };
  }

  private notifyPresence() {
    const now = Date.now();
    for (const [id, peer] of this.peers) {
      if (now - peer.time >= PRESENCE_TTL_MS) this.peers.delete(id);
    }
    const metas = [this.ownMeta, ...Array.from(this.peers.values(), peer => peer.meta)];
    this.handlers.onPresence?.([...new Set(metas.map(meta => meta.seat))].sort(), metas);
  }

  async connect(): Promise<void> {
    if (typeof BroadcastChannel === 'undefined') throw new Error('当前浏览器不支持本地联机测试');
    const topic = `cfc-room:${this.roomId}`;
    this.pub = new BroadcastChannel(topic);
    this.mine = new BroadcastChannel(`${topic}:s${this.mySeat}`);
    this.peerChannel = new BroadcastChannel(`${topic}:s${1 - this.mySeat}`);

    this.pub.onmessage = event => {
      const { kind, data } = event.data ?? {};
      if (kind === 'join' || kind === 'presence' || kind === 'ping' || kind === 'leave') {
        if (!data?.deviceId || (data.seat !== 0 && data.seat !== 1)) return;
        if (kind === 'leave') this.peers.delete(data.deviceId);
        else this.peers.set(data.deviceId, { time: Date.now(), meta: data });
        if (kind === 'join') this.send('presence', this.ownMeta);
        this.notifyPresence();
        return;
      }
      this.handlers.onPublic?.(kind, data);
    };
    this.mine.onmessage = event => {
      const { kind, data } = event.data ?? {};
      this.handlers.onSeat?.(kind, data);
    };
    this.send('join', this.ownMeta);
    this.notifyPresence();
    this.heartbeat = window.setInterval(() => {
      this.send('ping', this.ownMeta);
      this.notifyPresence();
    }, HEARTBEAT_MS);
  }

  send(kind: string, data: unknown): void {
    this.pub?.postMessage({ kind, data, seat: this.mySeat });
  }

  sendTo(seat: Seat, kind: string, data: unknown): void {
    if (seat === this.mySeat) this.handlers.onSeat?.(kind, data);
    else this.peerChannel?.postMessage({ kind, data });
  }

  track(meta: Omit<PresenceMeta, 'seat'>): void {
    this.ownMeta = { ...this.ownMeta, ...meta, seat: this.mySeat };
    this.send('presence', this.ownMeta);
  }

  close(): void {
    if (this.heartbeat !== null) window.clearInterval(this.heartbeat);
    this.send('leave', this.ownMeta);
    this.pub?.close();
    this.mine?.close();
    this.peerChannel?.close();
    this.pub = null;
    this.mine = null;
    this.peerChannel = null;
  }
}

// Supabase 按 topic 复用对象。退出异步完成后才能重新订阅同房间，尤其是 StrictMode 重挂。
const closingRooms = new Map<string, Promise<void>>();

/** Supabase Realtime 联机（跨设备） */
class SupabaseRoomTransport implements RoomTransport {
  kind: TransportKind = 'supabase';
  private closed = false;
  private presenceMeta: Omit<PresenceMeta, 'seat'> = {};
  private publicChannel: RealtimeChannel | null = null;
  private seatChannels = new Map<Seat, RealtimeChannel>();
  /** 频道还没 SUBSCRIBED 时先排队，避免首包（往往就是房主的开局视图）直接丢掉 */
  private pendingSeats = new Map<Seat, Array<{ kind: string; data: unknown }>>();

  constructor(
    private roomId: string,
    private mySeat: Seat,
    private handlers: TransportHandlers,
    private authority: boolean
  ) {}

  private subscribeSeatChannel(seat: Seat, receive: boolean): Promise<void> {
    if (!supabase) return Promise.resolve();
    const existing = this.seatChannels.get(seat);
    if (existing && !this.pendingSeats.has(seat)) return Promise.resolve();

    const channel = existing ?? supabase.channel(`cfc-room-${this.roomId}-s${seat}`, {
      config: { private: true, broadcast: { self: true } }
    });
    if (!existing) {
      if (receive) {
        channel.on('broadcast', { event: 'msg' }, payload => {
          const message = payload.payload as { kind?: string; data?: unknown } | undefined;
          if (!message) return;
          this.handlers.onSeat?.(message.kind ?? '', message.data);
        });
      }
      this.seatChannels.set(seat, channel);
      this.pendingSeats.set(seat, []);
    }

    return this.subscribe(channel, () => {
      const queued = this.pendingSeats.get(seat) ?? [];
      this.pendingSeats.delete(seat);
      queued.forEach(item => {
        void channel.send({ type: 'broadcast', event: 'msg', payload: item });
      });
    });
  }

  async connect(): Promise<void> {
    if (!supabase) throw new Error('云服务未配置');
    const closing = closingRooms.get(this.roomId);
    if (closing) await closing;
    if (this.closed) return;
    const topic = `cfc-room-${this.roomId}`;
    // Presence key 必须用设备号，不能用座位号：
    // 两台设备撞同一座位时会落在同一个 key 下，后写覆盖先写，
    // 冲突永远检测不到，UI 也只会亮一个头像。
    const channel = supabase.channel(topic, {
      config: { private: true, presence: { key: getDeviceId() } }
    });

    channel.on('broadcast', { event: 'msg' }, payload => {
      const message = payload.payload as { kind?: string; data?: unknown } | undefined;
      if (!message) return;
      this.handlers.onPublic?.(message.kind ?? '', message.data);
    });

    channel.on('presence', { event: 'sync' }, () => {
      const state = channel.presenceState() as Record<string, Array<Record<string, unknown>>>;
      const seats: Seat[] = [];
      const metas: PresenceMeta[] = [];
      Object.entries(state).forEach(([deviceId, entries]) => {
        const meta = entries?.[0] ?? {};
        const rawSeat = meta.seat;
        const seat: Seat | null = rawSeat === 0 || rawSeat === 1 ? rawSeat : null;
        if (seat === null) return;
        if (!seats.includes(seat)) seats.push(seat);
        metas.push({
          seat,
          deviceId,
          roomSessionId: typeof meta.roomSessionId === 'string' ? meta.roomSessionId : undefined,
          lobbyLocked: meta.lobbyLocked === true,
          themeIds: Array.isArray(meta.themeIds)
            ? meta.themeIds.filter((item): item is string => typeof item === 'string')
            : []
        });
      });
      if (!seats.includes(this.mySeat)) seats.push(this.mySeat);
      this.handlers.onPresence?.(
        seats.sort(),
        metas.sort((a, b) => a.seat - b.seat)
      );
    });

    this.publicChannel = channel;
    // 公共频道与私有收件频道并行握手；房主同时预热对方的发件频道，
    // 避免首个权威视图到了发布阶段才额外等待一次 SUBSCRIBED。
    const publicReady = this.subscribe(channel, () => {
      // 频道可发消息时立即开局，Presence 独立更新；重连时同时恢复锁包信息。
      void channel.track({ ...this.presenceMeta, seat: this.mySeat });
    });

    // 房主直接裁决自己的操作，只订阅访客座位用于下发；访客只订阅自己的收件频道。
    const seat: Seat = this.authority ? (this.mySeat === 0 ? 1 : 0) : this.mySeat;
    await Promise.all([publicReady, this.subscribeSeatChannel(seat, !this.authority)]);
  }

  private subscribe(channel: RealtimeChannel, onReady: () => void): Promise<void> {
    return new Promise((resolve, reject) => {
      const fail = () => reject(new Error('房间连接失败，请检查网络及小屋的 Realtime 授权设置后重试'));
      const timer = window.setTimeout(fail, 10000);
      channel.subscribe(status => {
        if (status === 'SUBSCRIBED' && !this.closed) {
          window.clearTimeout(timer);
          onReady();
          resolve();
        } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT' || status === 'CLOSED') {
          window.clearTimeout(timer);
          fail();
        }
      });
    });
  }

  private channelFor(seat: Seat): RealtimeChannel | null {
    if (!supabase) return null;
    const existing = this.seatChannels.get(seat);
    if (existing) return existing;
    void this.subscribeSeatChannel(seat, seat === this.mySeat).catch(() => undefined);
    return this.seatChannels.get(seat) ?? null;
  }

  send(kind: string, data: unknown): void {
    this.publicChannel?.send({
      type: 'broadcast',
      event: 'msg',
      payload: { kind, data }
    });
  }

  sendTo(seat: Seat, kind: string, data: unknown): void {
    const channel = this.channelFor(seat);
    if (!channel) return;
    // 频道刚创建、还没订阅完成：先入队，SUBSCRIBED 后自动补发
    const queue = this.pendingSeats.get(seat);
    if (queue) {
      queue.push({ kind, data });
      return;
    }
    channel.send({
      type: 'broadcast',
      event: 'msg',
      payload: { kind, data }
    });
  }

  track(meta: Record<string, unknown>): void {
    this.presenceMeta = { ...this.presenceMeta, ...meta };
    void this.publicChannel?.track({ ...this.presenceMeta, seat: this.mySeat });
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    const client = supabase;
    const channels = [...this.seatChannels.values()];
    if (this.publicChannel) channels.push(this.publicChannel);
    if (client && channels.length) {
      const closing = Promise.allSettled(channels.map(channel => client.removeChannel(channel))).then(() => {
        if (closingRooms.get(this.roomId) === closing) closingRooms.delete(this.roomId);
      });
      closingRooms.set(this.roomId, closing);
    }
    this.seatChannels.clear();
    this.pendingSeats.clear();
    this.publicChannel = null;
  }
}

export function createTransport(
  kind: TransportKind,
  roomId: string,
  mySeat: Seat,
  handlers: TransportHandlers,
  authority = false
): RoomTransport {
  return kind === 'supabase'
    ? new SupabaseRoomTransport(roomId, mySeat, handlers, authority)
    : new LocalRoomTransport(roomId, mySeat, handlers);
}
