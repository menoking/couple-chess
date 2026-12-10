/** Respect the current OS preference when a player starts an animation. */
export function motionDelay(ms: number): number {
  return window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ? 0 : ms;
}
