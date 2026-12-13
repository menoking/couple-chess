import { calculateNewPosition } from '../utils/gameLogic';
import { motionDelay } from './motion';

export const BOARD_TIMING = { spin: 1000, face: 600, step: 260, landing: 650 };

// Both screens already know the result. Only the presentation waits for each step.
export function playBoardSteps(from: number, face: number, show: (step: number) => void, finish: () => void) {
  let offset = 0;
  const advance = () => {
    show(calculateNewPosition(from, ++offset));
    timer = offset < face
      ? setTimeout(advance, motionDelay(BOARD_TIMING.step))
      : setTimeout(finish, BOARD_TIMING.landing);
  };
  // Keep the result readable even when the OS disables transitions.
  let timer = setTimeout(advance, BOARD_TIMING.face);
  return () => clearTimeout(timer);
}
