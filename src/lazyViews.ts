import { lazy } from 'react';
import type { GameMode } from './types';

const loaders = {
  board: () => import('./components/views/GameView').then(m => ({ default: m.GameView })),
  card: () => import('./components/views/CardModeView').then(m => ({ default: m.CardModeView })),
  mine: () => import('./components/views/MineModeView').then(m => ({ default: m.MineModeView })),
  pose: () => import('./components/views/PoseModeView').then(m => ({ default: m.PoseModeView })),
  roulette: () => import('./components/views/RouletteModeView').then(m => ({ default: m.RouletteModeView })),
  bingo: () => import('./components/views/BingoModeView').then(m => ({ default: m.BingoModeView })),
  quiz: () => import('./components/views/QuizModeView').then(m => ({ default: m.QuizModeView })),
  memory: () => import('./components/views/MemoryModeView').then(m => ({ default: m.MemoryModeView })),
  timed: () => import('./components/views/TimedModeView').then(m => ({ default: m.TimedModeView })),
  story: () => import('./components/views/StoryModeView').then(m => ({ default: m.StoryModeView })),
  survival: () => import('./components/views/SurvivalModeView').then(m => ({ default: m.SurvivalModeView })),
  territory: () => import('./components/views/TerritoryModeView').then(m => ({ default: m.TerritoryModeView })),
  auction: () => import('./components/views/AuctionModeView').then(m => ({ default: m.AuctionModeView })),
  gridchess: () => import('./components/views/GridChessModeView').then(m => ({ default: m.GridChessModeView })),
  trutndare: () => import('./components/views/TruthDareModeView').then(m => ({ default: m.TruthDareModeView })),
  gamble: () => import('./components/views/GambleModeView').then(m => ({ default: m.GambleModeView })),
  edge: () => import('./components/views/EdgeModeView').then(m => ({ default: m.EdgeModeView })),
  roleplay: () => import('./components/views/RoleplayModeView').then(m => ({ default: m.RoleplayModeView })),
  jubensha: () => import('./components/views/JubenshaModeView').then(m => ({ default: m.JubenshaModeView })),
  sudoku: () => import('./components/views/SudokuModeView').then(m => ({ default: m.SudokuModeView })),
  go: () => import('./components/views/GoModeView').then(m => ({ default: m.GoModeView })),
  bluff: () => import('./components/views/BluffDiceModeView').then(m => ({ default: m.BluffDiceModeView })),
  jungle: () => import('./components/views/JungleModeView').then(m => ({ default: m.JungleModeView })),
};

const loadOnlineBoard = () => import('./components/views/OnlineBoardView').then(m => ({ default: m.OnlineBoardView }));

// Warm only the current selection. A real navigation can retry a preload that failed.
export function preloadMode(mode: GameMode, online = false) {
  const load = mode === 'board' && online ? loadOnlineBoard : loaders[mode];
  void load().catch(() => {});
}

export const GameView = lazy(loaders.board);
export const CardModeView = lazy(loaders.card);
export const MineModeView = lazy(loaders.mine);
export const PoseModeView = lazy(loaders.pose);
export const RouletteModeView = lazy(loaders.roulette);
export const BingoModeView = lazy(loaders.bingo);
export const QuizModeView = lazy(loaders.quiz);
export const MemoryModeView = lazy(loaders.memory);
export const TimedModeView = lazy(loaders.timed);
export const StoryModeView = lazy(loaders.story);
export const SurvivalModeView = lazy(loaders.survival);
export const TerritoryModeView = lazy(loaders.territory);
export const AuctionModeView = lazy(loaders.auction);
export const GridChessModeView = lazy(loaders.gridchess);
export const TruthDareModeView = lazy(loaders.trutndare);
export const GambleModeView = lazy(loaders.gamble);
export const EdgeModeView = lazy(loaders.edge);
export const RoleplayModeView = lazy(loaders.roleplay);
export const JubenshaModeView = lazy(loaders.jubensha);
export const SudokuModeView = lazy(loaders.sudoku);
export const GoModeView = lazy(loaders.go);
export const BluffDiceModeView = lazy(loaders.bluff);
export const JungleModeView = lazy(loaders.jungle);
export const OnlineBoardView = lazy(loadOnlineBoard);
