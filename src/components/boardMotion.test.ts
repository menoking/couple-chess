import { afterEach, expect, it, vi } from 'vitest';
import { playBoardSteps } from './boardMotion';

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it.each([[0, 1, [1]], [46, 6, [47, 48, 47, 46, 45, 44]]] as const)(
  'shows the face and each step before revealing the card from %i with %i points',
  (from, face, path) => {
    vi.useFakeTimers();
    vi.stubGlobal('window', {});
    const seen: number[] = [];
    const finish = vi.fn();
    playBoardSteps(from, face, step => seen.push(step), finish);
    vi.advanceTimersByTime(599);
    expect(seen).toEqual([]);
    path.forEach((_, i) => {
      vi.advanceTimersByTime(i ? 260 : 1);
      expect(seen).toEqual(path.slice(0, i + 1));
    });
    vi.advanceTimersByTime(649);
    expect(finish).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(finish).toHaveBeenCalledOnce();
  }
);

it('does not open a card after leaving the board', () => {
  vi.useFakeTimers();
  vi.stubGlobal('window', {});
  const finish = vi.fn();
  const cancel = playBoardSteps(0, 1, vi.fn(), finish);
  vi.advanceTimersByTime(600);
  cancel();
  vi.runAllTimers();
  expect(finish).not.toHaveBeenCalled();
});
