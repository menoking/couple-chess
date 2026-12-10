import { afterEach, describe, expect, it, vi } from 'vitest';
import type { RoomAction, Seat } from './types';
import { createRoom, reduceRoom } from './room';

function game() {
  const state = createRoom('board', ['male', 'female'], 0);
  state.lobbyLocked = true;
  state.data['stage.boardMap'] = Array(49).fill('blank');
  state.cardPool = [{ task: '为对方选一首歌', themeName: '音乐', executor: 'both', moveDelta: 2 }];
  return state;
}

const roll = (seat: Seat, expectedRoll: number): RoomAction => ({ type: 'boardRoll', seat, expectedRoll, runId: 0 });
afterEach(() => vi.restoreAllMocks());

describe('online board turns', () => {
  it('commits the move and next turn in one revision and ignores duplicate rolls and stale games', () => {
    vi.spyOn(Math, 'random').mockReturnValue(0.9); // six
    const start = game();
    const first = reduceRoom(start, roll(0, 0));
    expect(first.seq).toBe(start.seq + 1);
    expect(first.data['stage.steps']).toEqual([6, 0]);
    expect(first.data['OnlineBoard.turn']).toBe(1);
    expect(first.turn).toBe(1);
    expect(first.data['OnlineBoard.roll']).toEqual({ token: 1, result: 6, from: 0, seat: 0 });
    expect(reduceRoom(first, roll(0, 0))).toBe(first);
    expect(reduceRoom(first, roll(1, 0))).toBe(first);
    const restarted = { ...game(), dataResetSeq: 25 };
    expect(reduceRoom(restarted, roll(0, 0))).toBe(restarted);
  });

  it('blocks rolls until the task resolves and advances exactly once', () => {
    vi.spyOn(Math, 'random').mockReturnValue(0); // one
    const start = game();
    (start.data['stage.boardMap'] as string[])[1] = 'lucky';
    const landed = reduceRoom(start, roll(0, 0));
    const card = landed.cards[0];
    expect(card.moveDelta).toBe(2);
    expect(landed.data['stage.steps']).toEqual([1, 0]);
    expect(reduceRoom(landed, roll(0, 1))).toBe(landed);
    const drawn = reduceRoom(landed, { type: 'drawCard', seat: card.drawerSeat, cardId: card.id, reveal: true });
    const ack = { type: 'ackCard', seat: card.executorSeat, cardId: card.id, outcome: 'accept' } as const;
    const done = reduceRoom(drawn, ack);
    expect(done.data['stage.steps']).toEqual([1, 2]);
    expect(done.turn).toBe(1);
    expect(done.data['OnlineBoard.turn']).toBe(1);
    expect(done.cards).toHaveLength(0);
    expect(reduceRoom(done, ack)).toBe(done);
  });

  it('bounces on overshoot and stops on exact landing', () => {
    vi.spyOn(Math, 'random').mockReturnValue(0.4); // three
    const start = game();
    start.data['stage.steps'] = [46, 0];
    expect(reduceRoom(start, roll(0, 0)).data['stage.steps']).toEqual([47, 0]);
    start.data['stage.steps'] = [45, 0];
    const won = reduceRoom(start, roll(0, 0));
    expect(won.data['OnlineBoard.winner']).toBe(0);
    expect(reduceRoom(won, roll(0, 1))).toBe(won);
  });
});
