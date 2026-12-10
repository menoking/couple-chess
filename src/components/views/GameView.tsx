import { useModeRuntime, useModeState } from '../../rules/ModeRuntime';
import { diagLog } from '../../cloud/diagnostics';
import { useCallback, useEffect, useRef, useState } from 'react';
import { motionDelay } from '../motion';
import { Player, PathCoord, TileType, TaskEventData } from '../../types';
import { GameBoard } from '../GameBoard';
import { Dice } from '../Dice';
import { calculateNewPosition, rollDice } from '../../utils/gameLogic';
import { User, UserRound, ArrowLeft } from 'lucide-react';

interface GameViewProps {
  players: Player[];
  boardMap: TileType[];
  pathCoords: PathCoord[];
  currentTurn: number;
  isRolling: boolean;
  blocked?: boolean;
  onMove: (steps: number) => void;
  onCheckTile: (landingStep: number) => TaskEventData | 'win' | null;
  onEndTurn: () => void;
  onSetRolling: (rolling: boolean) => void;
  onWin: (winnerId: number) => void;
  onTaskTrigger: (data: TaskEventData) => void;
  onBack: () => void;
}

export function GameView({
  players,
  boardMap,
  pathCoords,
  currentTurn,
  isRolling,
  blocked = false,
  onMove,
  onCheckTile,
  onEndTurn,
  onSetRolling,
  onWin,
  onTaskTrigger,
  onBack
}: GameViewProps) {
  const [diceResult, setDiceResult] = useModeState<number | null>('GameView.diceResult', null);
  const [isMoving, setIsMoving] = useModeState('GameView.isMoving', false);
  // 每次摇骰子自增的令牌：权威端用它保证同一把骰子只结算一次
  const [diceToken, setDiceToken] = useModeState('GameView.diceToken', 0);
  const runtime = useModeRuntime();
  const mySeat = runtime?.seat ?? null;
  // 落格结算只由房主执行。骰子结果是共享的，两端都会收到「摇骰完成」回调，
  // 靠「谁摇的」比较容易因座位/时序出错，直接锁死在权威端最稳。
  const isAuthority = runtime?.authority ?? true;
  const [visualStep, setVisualStep] = useState<number | null>(null);
  const settledStamp = useRef('');
  const timer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(timer.current), []);

  const handleRoll = useCallback(() => {
    if (blocked || isRolling || isMoving || diceResult) return;
    // 联机时只有当前回合方可以摇骰子
    if (mySeat !== null && currentTurn !== mySeat) return;

    setDiceToken(token => token + 1);
    onSetRolling(true);
    const result = rollDice();

    if (navigator.vibrate) {
      navigator.vibrate(20);
    }

    timer.current = window.setTimeout(() => {
      setDiceResult(result);
      onSetRolling(false);
    }, motionDelay(300));
  }, [blocked, isRolling, isMoving, diceResult, onSetRolling, mySeat, currentTurn, setDiceToken, setDiceResult]);

  const handleRollComplete = useCallback(() => {
    if (!diceResult) return;
    // 非权威端只负责播放骰子动画，不碰任何状态
    if (!isAuthority) return;
    // 同一把骰子只结算一次；即使回调被重复触发也不会走两遍
    const stamp = `${diceToken}:${diceResult}`;
    if (settledStamp.current === stamp) return;
    settledStamp.current = stamp;
    diagLog('board:resolve', { authority: isAuthority, token: diceToken, result: diceResult, turn: currentTurn });
    {
      const landingStep = calculateNewPosition(players[currentTurn].step, diceResult);
      setIsMoving(true);

      const moveDelayMs = motionDelay(110);
      let movedSteps = 0;
      let currentStep = players[currentTurn].step;
      let direction: 1 | -1 = currentStep === 48 ? -1 : 1;

      const stepOnce = () => {
        currentStep += direction;
        setVisualStep(currentStep);
        movedSteps += 1;

        if (currentStep === 48) direction = -1;
        if (currentStep === 0) direction = 1;

        if (movedSteps < diceResult) {
          timer.current = window.setTimeout(stepOnce, moveDelayMs);
          return;
        }

        timer.current = window.setTimeout(() => {
          onMove(diceResult);
          setVisualStep(null);
          const tileCheck = onCheckTile(landingStep);

          if (tileCheck === 'win') {
            onWin(currentTurn);
          } else if (tileCheck) {
            onTaskTrigger(tileCheck);
          } else {
            onEndTurn();
          }

          setDiceResult(null);
          setIsMoving(false);
        }, moveDelayMs);
      };

      timer.current = window.setTimeout(stepOnce, moveDelayMs);
    }
  }, [diceResult, diceToken, isAuthority, players, currentTurn, onMove, onCheckTile, onWin, onTaskTrigger, onEndTurn, setDiceResult, setIsMoving]);

  const activePlayer = players[currentTurn];
  const canRoll = !blocked && !isRolling && !isMoving && !diceResult && (mySeat === null || currentTurn === mySeat);

  return (
    <div className="mobile-game-screen fixed inset-x-0 top-0 bottom-0 z-50 bg-black flex flex-col">
      <div className="absolute inset-0 z-0">
        <div className="w-full h-full bg-gradient-to-br from-gray-900 via-black to-gray-900 opacity-60" />
        <div className="absolute inset-0 bg-black/40 backdrop-blur-[2px]" />
      </div>

      <div className="relative z-10 flex flex-col h-full max-w-[430px] mx-auto w-full">
        <header className="mobile-screen-header py-2 px-4 flex items-center gap-3 shrink-0">
          <button
            aria-label="返回主页"
            onClick={onBack}
            className="w-10 h-10 rounded-full bg-white/10 flex items-center justify-center ios-btn border border-white/5"
          >
            <ArrowLeft className="text-white" size={20} />
          </button>
          <div className="flex-1 flex justify-center">
            <div className="p-1.5 bg-[#1C1C1E] rounded-full flex items-center gap-2 border border-white/10">
              <div
                className={`flex items-center gap-2 px-3 py-1.5 rounded-full transition-all duration-300 ${
                  currentTurn === 0
                    ? 'bg-[#0A84FF] text-white shadow-lg shadow-blue-900/50'
                    : 'text-[#0A84FF] opacity-60'
                }`}
              >
                <User size={14} />
                <span className="text-xs font-bold">男方</span>
              </div>
              <div className="text-[10px] font-bold text-gray-500 uppercase tracking-widest px-2">
                当前回合
              </div>
              <div
                className={`flex items-center gap-2 px-3 py-1.5 rounded-full transition-all duration-300 ${
                  currentTurn === 1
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

        <div className="game-board-space flex-1 min-h-0 flex items-center justify-center px-4">
          <GameBoard
            boardMap={boardMap}
            pathCoords={pathCoords}
            players={visualStep === null ? players : players.map(p => p.id === currentTurn ? { ...p, step: visualStep } : p)}
            currentTurn={currentTurn}
          />
        </div>

        <div className="mx-4 mb-2 h-[clamp(176px,30dvh,244px)] ios-glass rounded-[clamp(20px,4dvh,32px)] flex flex-col items-center justify-center py-4 px-6 border border-white/10 shadow-2xl shrink-0">
          <div
            role="status"
            className={`text-sm font-medium mb-3 text-center ${
              currentTurn === 0 ? 'text-[#0A84FF]' : 'text-[#FF375F]'
            }`}
          >
            {isRolling ? '正在掷骰…' : diceResult ? '掷出 ' + diceResult + ' 点' : activePlayer.name + '回合，点击骰子'}
          </div>
          <button type="button" aria-label="掷骰子" disabled={!canRoll} onClick={handleRoll} className="dice-button">
            <Dice
              isRolling={isRolling}
              result={diceResult}
              onRollComplete={handleRollComplete}
            />
          </button>
        </div>
      </div>
    </div>
  );
}
