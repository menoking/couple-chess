import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type Dispatch,
  type SetStateAction
} from 'react';
import type { RoomAction, RoomSnapshot, Seat } from './types';
import { seatScopedKey } from './registry';

export interface ModeRuntimeValue {
  seat: Seat;
  /** 房间号：两端一致，用来生成确定性的题库 / 卡包 */
  roomId: string;
  /** 只有权威端可以跑计时器 */
  authority: boolean;
  get: (key: string) => unknown;
  patch: (key: string, value: unknown) => void;
  subscribe: (listener: () => void) => () => void;
  getVersion: () => number;
  /** 玩法视图读取共享的 turn / players / themes 用 */
  snapshot: () => RoomSnapshot | null;
  /** 发一个带业务语义的房间动作（拍卖密封出价等） */
  dispatch: (action: RoomAction) => void;
}

export const ModeRuntimeContext = createContext<ModeRuntimeValue | null>(null);

/** 联机时判断「现在是不是我的回合」；同屏（无 runtime）永远为 true。 */
export function useMyTurn(currentTurn: number): boolean {
  const runtime = useModeRuntime();
  if (!runtime) return true;
  return runtime.seat === currentTurn;
}

export function useModeRuntime(): ModeRuntimeValue | null {
  return useContext(ModeRuntimeContext);
}

/** 供计时类视图判断自己是否该跑表；同屏恒为 true。 */
export function useModeAuthority(): boolean {
  return useContext(ModeRuntimeContext)?.authority ?? true;
}

const noopSubscribe = () => () => undefined;
const noSharedValue = () => undefined;

/**
 * 洗牌种子。
 *
 * 联机用房间会话与重开序号洗牌，两台设备得到相同的内容顺序。
 * 同屏：每次进游戏随机一次，保证每局内容不一样。
 */
export function useDeckSeed(): string {
  const runtime = useModeRuntime();
  const localSeed = useRef(Math.random().toString(36).slice(2, 10)).current;
  if (!runtime) return `local:${localSeed}`;
  const room = runtime.snapshot();
  return `room:${runtime.roomId}:${room?.roomSessionId ?? ''}:${room?.dataResetSeq ?? 0}`;
}

/** 结构化克隆下 Set/Map 会丢，统一用标记对象序列化。 */
export function serializeValue(value: unknown): unknown {
  if (value instanceof Set) return { __cfc: 'set', values: Array.from(value) };
  if (value instanceof Map) return { __cfc: 'map', values: Array.from(value.entries()) };
  if (Array.isArray(value)) return value.map(serializeValue);
  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>).map(([key, item]) => [key, serializeValue(item)])
    );
  }
  return value;
}

export function reviveValue(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(reviveValue);
  if (value && typeof value === 'object') {
    const record = value as Record<string, unknown>;
    if (record.__cfc === 'set') return new Set((record.values as unknown[]) ?? []);
    if (record.__cfc === 'map') return new Map((record.values as Array<[unknown, unknown]>) ?? []);
    return Object.fromEntries(
      Object.entries(record).map(([key, item]) => [key, reviveValue(item)])
    );
  }
  return value;
}

/**
 * 与 useState 同签名的共享状态 hook，是「同屏 / 联机共用同一份玩法代码」的关键：
 * - 没有 Provider（非登录态、单机同屏）→ 完全等同于 React useState，行为零变化
 * - 有 Provider（登录态联机）→ 值来自房间快照，写入转成 patch 交给房主裁决
 * scope='seat' 时该状态只在本人设备可见（各自手里的骰子等隐藏信息）。
 */
export function useModeState<T>(
  key: string,
  initial: T | (() => T),
  scope?: 'seat'
): [T, Dispatch<SetStateAction<T>>] {
  const runtime = useContext(ModeRuntimeContext);
  const [local, setLocal] = useState<T>(initial);
  const initialValue = useRef(local);
  const scopedKey = scope === 'seat' && runtime ? seatScopedKey(key, runtime.seat) : key;
  const readShared = useCallback(() => runtime?.get(scopedKey), [runtime, scopedKey]);
  const sharedValue = useSyncExternalStore(runtime?.subscribe ?? noopSubscribe, readShared, noSharedValue);

  useEffect(() => {
    if (!runtime) return;
    if (runtime.get(scopedKey) !== undefined) return;
    // 通常只有权威端写初值，避免访客晚到的初始 patch 覆盖已经进行到一半的状态
    if (runtime.authority || scope === 'seat') {
      runtime.patch(scopedKey, initialValue.current);
      return;
    }
    // 兜底：两端都没判成房主时（座位/主机仲裁异常），没人写初值，
    // 界面就会永远停在「同步中」。3 秒后访客也补一份，至少让游戏能继续。
    const timer = window.setTimeout(() => {
      if (runtime.get(scopedKey) === undefined) {
        runtime.patch(scopedKey, initialValue.current);
      }
    }, 3000);
    return () => window.clearTimeout(timer);
  }, [runtime, scopedKey, scope]);

  const setValue = useCallback(
    (next: SetStateAction<T>) => {
      if (!runtime) {
        setLocal(next);
        return;
      }
      const raw = runtime.get(scopedKey);
      const current = (raw === undefined ? initialValue.current : raw) as T;
      const value = typeof next === 'function' ? (next as (prev: T) => T)(current) : next;
      runtime.patch(scopedKey, value);
    },
    [runtime, scopedKey, setLocal]
  );

  if (!runtime) return [local, setLocal];

  const value = (sharedValue === undefined ? initialValue.current : sharedValue) as T;
  return [value, setValue];
}
