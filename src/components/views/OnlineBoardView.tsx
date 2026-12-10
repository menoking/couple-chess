import { useEffect, useRef, useState } from 'react';
import { ArrowLeft, Sparkles, User, UserRound } from 'lucide-react';
import { PathCoord, Player, TileType } from '../../types';
import type { Seat } from '../../rules/types';
import type { BoardRoll } from '../../rules/boardRoll';
import { calculateNewPosition } from '../../utils/gameLogic';
import { GameBoard } from '../GameBoard';
import { Dice } from '../Dice';
import { motionDelay } from '../motion';

interface OnlineBoardViewProps {
  players: Player[];
  pathCoords: PathCoord[];
  boardMap: TileType[];
  mySeat: Seat;
  currentTurn: number;
  pendingCards: number;
  winner: number | null;
  roll: BoardRoll | null;
  onRoll: () => void;
  onBack: () => void;
}

export function OnlineBoardView({
  players, pathCoords, boardMap, mySeat, currentTurn: turn, pendingCards, winner, roll, onRoll, onBack
}: OnlineBoardViewProps) {
  const token = roll?.token ?? 0;
  const face = roll?.result ?? 0;
  const seat = roll?.seat;
  const from = roll?.from;
  const [pending, setPending] = useState(false);
  const [animation, setAnimation] = useState<{ seat: Seat; step: number; spinning: boolean } | null>(null);
  // A restored room shows its settled board immediately. Only animate new rolls.
  const lastToken = useRef(token);
  useEffect(() => {
    if (token === lastToken.current) return;
    lastToken.current = token;
    setPending(false);
    if (seat === undefined || from === undefined || motionDelay(1) === 0) {
      setAnimation(null);
      return;
    }
    const origin = from;
    const actor = seat;
    setAnimation({ seat: actor, step: origin, spinning: true });
    let offset = 0;
    let timer = window.setTimeout(advance, 280);
    function advance() {
      offset += 1;
      if (offset > face) {
        setAnimation(null);
        return;
      }
      setAnimation({ seat: actor, step: calculateNewPosition(origin, offset), spinning: false });
      timer = window.setTimeout(advance, 110);
    }
    return () => window.clearTimeout(timer);
  }, [token, seat, from, face]);

  // A disconnected guest can retry the same token without advancing twice.
  useEffect(() => {
    if (!pending) return;
    const timer = window.setTimeout(() => setPending(false), 2200);
    return () => window.clearTimeout(timer);
  }, [pending]);

  const canRoll = turn === mySeat && winner === null && pendingCards === 0 && !animation && !pending;
  const handleRoll = () => {
    if (!canRoll) return;
    setPending(true);
    onRoll();
  };
  const boardPlayers = animation
    ? players.map(p => p.id === animation.seat ? { ...p, step: animation.step } : p)
    : players;
  const activePlayer = players[turn];
  const turnNumber = Math.floor(token / 2) + 1;
  const feedback = winner !== null ? '对局结束' : pending ? '正在掷骰…' : animation
    ? (animation.spinning ? '正在掷骰…' : `掷出 ${face} 点`)
    : pendingCards ? '等待任务确认' : turn === mySeat ? '轮到你了，点击骰子' : `等 ${activePlayer?.name ?? '对方'} 掷骰`;

  return (
    <div className="mobile-game-screen fixed inset-x-0 top-0 bottom-0 z-50 flex flex-col bg-black">
      <div className="absolute inset-0 z-0">
        <div className="h-full w-full bg-gradient-to-br from-gray-900 via-black to-gray-900 opacity-60" />
        <div className="absolute inset-0 bg-black/40 backdrop-blur-[2px]" />
      </div>

      <div className="relative z-10 mx-auto flex h-full w-full max-w-[430px] flex-col">
        <header className="mobile-screen-header flex shrink-0 items-center gap-3 px-4 py-2">
          <button
            type="button"
            onClick={onBack}
            aria-label="退出房间"
            className="ios-btn flex h-10 w-10 items-center justify-center rounded-full border border-white/5 bg-white/10"
          >
            <ArrowLeft className="text-white" size={20} />
          </button>
          <div className="flex flex-1 justify-center">
            <div className="flex items-center gap-2 rounded-full border border-white/10 bg-[#1C1C1E] p-1.5">
              <div
                className={`flex items-center gap-2 rounded-full px-3 py-1.5 transition-all duration-300 ${
                  turn === 0
                    ? 'bg-[#0A84FF] text-white shadow-lg shadow-blue-900/50'
                    : 'text-[#0A84FF] opacity-60'
                }`}
              >
                <User size={14} />
                <span className="text-xs font-bold">男方</span>
              </div>
              <div className="px-2 text-[10px] font-bold uppercase tracking-widest text-gray-500">
                Turn {turnNumber}
              </div>
              <div
                className={`flex items-center gap-2 rounded-full px-3 py-1.5 transition-all duration-300 ${
                  turn === 1
                    ? 'bg-[#FF375F] text-white shadow-lg shadow-pink-900/50'
                    : 'text-[#FF375F] opacity-60'
                }`}
              >
                <span className="text-xs font-bold">女方</span>
                <UserRound size={14} />
              </div>
            </div>
          </div>
          <div className="w-10" />
        </header>

        {winner !== null && (
          <div className="mx-4 mb-2 flex items-center justify-center gap-2 rounded-2xl border border-[#30D158]/40 bg-[#30D158]/15 px-4 py-2.5">
            <Sparkles size={16} className="text-[#30D158]" />
            <span className="text-xs font-bold text-white">{boardPlayers[winner]?.name} 到达终点！</span>
          </div>
        )}

        <div className="game-board-space flex min-h-0 flex-1 items-center justify-center px-4">
          <GameBoard
            boardMap={boardMap}
            pathCoords={pathCoords}
            players={boardPlayers}
            currentTurn={turn}
          />
        </div>

        <div className="ios-glass mx-4 mb-2 flex h-[clamp(176px,30dvh,244px)] shrink-0 flex-col items-center justify-center rounded-[clamp(20px,4dvh,32px)] border border-white/10 px-6 py-4 shadow-2xl">
          <div role="status" className={`mb-3 text-center text-sm font-medium ${turn === 0 ? 'text-[#0A84FF]' : 'text-[#FF375F]'}`}>
            {feedback}
          </div>
          <button type="button" aria-label="掷骰子" disabled={!canRoll} onClick={handleRoll} className="dice-button">
            <Dice isRolling={pending || Boolean(animation?.spinning)} result={face || null} />
          </button>
        </div>
      </div>
    </div>
  );
}
