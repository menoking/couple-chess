import { useEffect, useRef, useState } from 'react';
import { useModeRuntime, useModeState } from '../rules/ModeRuntime';
import { Dices, User, UserRound } from 'lucide-react';
import { Player } from '../types';
import { Dice } from './Dice';
import { motionDelay } from './motion';

interface DiceRollOffProps {
  /** 参与比点的玩家（取前两位） */
  players: Player[];
  title?: string;
  hint?: string;
  confirmLabel?: string;
  /** 共享状态的 key 前缀，不同玩法要分开，避免串状态 */
  stateKey?: string;
  /** 点数大的一方获得选择权后回调 */
  onComplete: (winnerId: number) => void;
}

type SeatRoll = { round: number; value: number } | null;

/**
 * 开局权骰子模块：双方各掷一次，点数大者获得后续选择权。
 * 可复用于任意需要「谁先决定」的开局场景。
 */
export function DiceRollOff({
  players,
  title = '掷骰定开局权',
  hint = '双方各掷一次，点数大的一方获得选择权',
  confirmLabel = '确认，由我选择',
  stateKey = 'DiceRollOff',
  onComplete
}: DiceRollOffProps) {
  const duo = players.slice(0, 2);
  const runtime = useModeRuntime();
  // 联机时只能掷自己的骰子、只有赢家能确认；同屏（null）不限制
  const mySeat = runtime?.seat ?? null;
  const [round, setRound] = useModeState(`${stateKey}.diceRound`, 0);
  const legacy = runtime?.get(`${stateKey}.diceRolls`) as Record<number, number | null> | undefined;
  const oldRoll = (id: number): SeatRoll => typeof legacy?.[id] === 'number' ? { round: 0, value: legacy[id] } : null;
  const [first, setFirst] = useModeState<SeatRoll>(`${stateKey}.die.0`, () => oldRoll(0));
  const [second, setSecond] = useModeState<SeatRoll>(`${stateKey}.die.1`, () => oldRoll(1));
  const rolls = [first, second].map(entry => entry?.round === round ? entry.value : null);
  const [rollingId, setRollingId] = useState<number | null>(null);
  const timerRef = useRef<number | null>(null);
  // 确认先手后，若 1.8 秒还没进入游戏（组件未卸载），自动重发，最多 3 次。
  // 只发一次的话，这一包丢了就永远停在掷骰页。
  const confirmRef = useRef<number | null>(null);
  const confirmTries = useRef(0);
  const [confirmFailed, setConfirmFailed] = useState(false);

  const confirmStart = (id: number) => {
    if (mySeat !== null && mySeat !== id) return;
    if (confirmRef.current !== null) return;
    confirmTries.current = 1;
    setConfirmFailed(false);
    onComplete(id);
    const retry = () => {
      if (confirmTries.current >= 3) {
        // 重发用尽仍没进游戏：告诉用户可以再点一次，而不是无声卡住
        confirmRef.current = null;
        setConfirmFailed(true);
        return;
      }
      confirmTries.current += 1;
      onComplete(id);
      confirmRef.current = window.setTimeout(retry, 1800);
    };
    confirmRef.current = window.setTimeout(retry, 1800);
  };

  useEffect(() => () => {
    if (confirmRef.current !== null) window.clearTimeout(confirmRef.current);
  }, []);

  useEffect(() => () => {
    if (timerRef.current !== null) window.clearTimeout(timerRef.current);
  }, []);

  const bothRolled = duo.length === 2 && rolls[0] !== null && rolls[1] !== null;
  const tie = bothRolled && rolls[0] === rolls[1];
  const winner = bothRolled && !tie ? duo[(rolls[0] ?? 0) > (rolls[1] ?? 0) ? 0 : 1] : null;

  const roll = (id: number) => {
    if (mySeat !== null && mySeat !== id) return;
    if (rolls[id] != null || rollingId !== null) return;
    const write = id === 0 ? setFirst : setSecond;
    write({ round, value: Math.floor(Math.random() * 6) + 1 });
    const duration = motionDelay(300);
    if (duration > 0) {
      setRollingId(id);
      timerRef.current = window.setTimeout(() => setRollingId(null), duration);
    }
  };

  const resetRolls = () => setRound(round + 1);

  return (
    <div className="space-y-4">
      <div className="rounded-3xl border border-white/10 bg-white/[0.06] p-5 text-center">
        <Dices size={30} className="mx-auto text-[#FFD60A]" />
        <div className="mt-2 text-lg font-bold text-white">{title}</div>
        <div className="mt-1 text-xs text-gray-500">{hint}</div>
      </div>

      <div className="grid grid-cols-2 gap-3">
        {duo.map(player => {
          const isRolling = rollingId === player.id;
          const value = rolls[player.id];
          const hasRolled = value !== null;
          const isWinner = winner?.id === player.id;
          const canRoll = rollingId === null && !hasRolled && (mySeat === null || mySeat === player.id);

          return (
            <div
              key={player.id}
              className={`flex flex-col items-center gap-3 rounded-3xl border p-4 transition-all ${
                isWinner
                  ? 'border-white/40 bg-white/[0.12]'
                  : 'border-white/10 bg-white/[0.04]'
              }`}
            >
              <div className="flex items-center gap-1.5 text-xs font-bold" style={{ color: player.color }}>
                {player.id === 0 ? <User size={13} /> : <UserRound size={13} />}
                {player.name}
              </div>

              <div className="flex h-20 items-center justify-center">
                {!hasRolled && !isRolling ? (
                  <button
                    type="button"
                    aria-label={`为${player.name}掷骰`}
                    onClick={() => roll(player.id)}
                    disabled={!canRoll}
                    className={`ios-btn flex h-16 w-16 flex-col items-center justify-center rounded-2xl border-2 border-dashed text-xl font-bold transition-colors ${
                      canRoll
                        ? 'border-white/30 text-white/70 active:bg-white/10'
                        : 'border-white/10 text-white/25'
                    }`}
                  >
                    ?
                  </button>
                ) : (
                  <Dice isRolling={isRolling} result={value} />
                )}
              </div>

              <div className="text-sm font-bold text-white">
                {isRolling ? '掷骰中…' : hasRolled ? `${value} 点` : '待掷'}
              </div>
            </div>
          );
        })}
      </div>

      {!bothRolled && rollingId === null && (
        <div className="text-center text-xs text-gray-500">
          点击「?」掷出你的点数
        </div>
      )}

      {tie && rollingId === null && (
        <div className="space-y-3">
          <div className="rounded-2xl border border-[#FF9F0A]/30 bg-[#FF9F0A]/10 p-3 text-center text-sm font-bold text-[#FFB340]">
            双方点数相同，重掷一次
          </div>
          <button
            type="button"
            onClick={resetRolls}
            className="ios-btn h-12 w-full rounded-full bg-white/10 text-sm font-bold text-white"
          >
            重掷
          </button>
        </div>
      )}

      {winner && rollingId === null && (
        <div className="space-y-3">
          <div className="rounded-2xl border border-white/15 bg-white/[0.08] p-3 text-center text-sm font-bold text-white">
            <span style={{ color: winner.color }}>{winner.name}</span> 点数更大，获得选择权
          </div>
          <button
            type="button"
            onClick={() => confirmStart(winner.id)}
            disabled={mySeat !== null && mySeat !== winner.id}
            className="ios-btn w-full rounded-full bg-white py-3.5 text-base font-bold text-black shadow-lg disabled:opacity-50"
          >
            {mySeat !== null && mySeat !== winner.id
              ? `等 ${winner.name} 确认`
              : confirmFailed
                ? '确认没送达，再点一次'
                : confirmLabel}
          </button>
        </div>
      )}
    </div>
  );
}
