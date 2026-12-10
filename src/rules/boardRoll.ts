import type { TileType } from '../types';
import { calculateNewPosition, rollDice } from '../utils/gameLogic';
import { taskKeyOf } from '../utils/freshPick';
import { enqueueCard, extractCard } from './cards';
import { buildMergedTheme, buildOnlinePlayers, MERGED_THEME_ID, otherSeat } from './identity';
import { resolveBoardTile } from './modeRules';
import type { RoomAction, RoomSnapshot, Seat } from './types';

export interface BoardRoll {
  token: number;
  result: number;
  // Older snapshots only contain the token and face value.
  seat?: Seat;
  from?: number;
}

export function reduceBoardRoll(
  state: RoomSnapshot,
  action: Extract<RoomAction, { type: 'boardRoll' }>
): RoomSnapshot {
  const turn = state.data['OnlineBoard.turn'] ?? state.turn;
  const last = state.data['OnlineBoard.roll'] as BoardRoll | undefined;
  const board = state.data['stage.boardMap'] as TileType[] | undefined;
  if (state.mode !== 'board' || !state.lobbyLocked || board?.length !== 49 ||
      state.cards.length > 0 || state.data['OnlineBoard.winner'] != null ||
      action.seat !== turn || action.runId !== (state.dataResetSeq ?? 0) ||
      action.expectedRoll !== (last?.token ?? 0)) return state;

  const seat = action.seat;
  const steps = [...((state.data['stage.steps'] as number[] | undefined) ?? [0, 0])];
  const from = steps[seat];
  const result = rollDice();
  const landing = calculateNewPosition(from, result);
  steps[seat] = landing;
  const usedTasks = (state.data['cards.drawn'] as string[] | undefined) ?? [];
  const theme = buildMergedTheme(state.cardPool.map(card => ({
    text: card.task, executor: card.executor ?? 'both', moveDelta: card.moveDelta ?? 0
  })), ['board']);
  const players = buildOnlinePlayers(state.roles, MERGED_THEME_ID).map(player => ({ ...player, step: steps[player.id] }));
  const tile = resolveBoardTile({ landingStep: landing, players, themes: [theme], turn: seat, boardMap: board, usedTasks });
  const nextTurn = tile ? seat : otherSeat(seat);
  const changes: Record<string, unknown> = {
    'stage.steps': steps,
    'OnlineBoard.roll': { token: action.expectedRoll + 1, result, from, seat },
    'OnlineBoard.turn': nextTurn
  };
  let next = state;
  if (tile === 'win') {
    changes['OnlineBoard.winner'] = seat;
  } else if (tile) {
    const card = extractCard(tile);
    if (card) {
      next = enqueueCard(state, { ...card, continuation: { kind: 'endTurn' } });
      const key = taskKeyOf({ text: tile.sourceTaskText ?? tile.task, moveDelta: tile.moveDelta });
      if (!usedTasks.includes(key)) changes['cards.drawn'] = [...usedTasks, key];
    }
  }
  const seq = state.seq + 1;
  return {
    ...next, seq, turn: nextTurn, data: { ...next.data, ...changes },
    dataSeq: { ...next.dataSeq, ...Object.fromEntries(Object.keys(changes).map(key => [key, seq])) }
  };
}
