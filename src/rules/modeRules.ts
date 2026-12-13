import type {
  BingoBoard,
  MineTaskChoice,
  Player,
  TaskCard,
  TaskEventData,
  Theme,
  ThemeMode
} from '../types';
import { calculateNewPosition, type BingoDeck } from '../utils/gameLogic';
import { taskKeyOf } from '../utils/freshPick';
import { createRewardFallbackTask, formatTaskInstruction, resolveTaskRule, rewardCandidates } from './taskRules';

/**
 * 同屏与联机共用的玩法规则纯函数。
 * 之前这些函数只存在于 useGameState 内部，联机只能另写一套简化判定；
 * 搬到这里之后，两端调用的是同一份代码，规则不会再分叉。
 */

export function isThemeAllowedForRole(theme: Theme, role: Player['role']) {
  return theme.audience === 'common' || theme.audience === role;
}

export function isThemeAllowedForMode(theme: Theme, mode: ThemeMode) {
  return theme.modes.includes(mode);
}

export function isThemeAllowed(theme: Theme, role: Player['role'], mode: ThemeMode) {
  return isThemeAllowedForRole(theme, role) && isThemeAllowedForMode(theme, mode);
}

export function recommendedStartTheme(available: readonly Theme[]): Theme | undefined {
  return available.find(theme => theme.id === 'sweet') ??
    available.find(theme => theme.tags.some(tag => tag.kind === 'special' && tag.level === 1));
}

/**
 * 从主题里抽一张任务。
 *
 * `used` 是本局已经抽过的任务 key（见 `taskKeyOf`）：传了它就不会再抽到重复的，
 * 整副抽空后自动重新洗牌。飞行棋 / 扫雷 / Bingo 这些落格抽卡都走这里。
 */
export function chooseRandomTask(theme: Theme | undefined, used?: readonly string[]): TaskCard | null {
  if (!theme || theme.tasks.length === 0) return null;
  const usedKeys = used && used.length > 0 ? new Set(used) : null;
  const remaining = usedKeys
    ? theme.tasks.filter(task => !usedKeys.has(taskKeyOf(task)))
    : theme.tasks;
  const pool = remaining.length > 0 ? remaining : theme.tasks;
  return pool[Math.floor(Math.random() * pool.length)];
}

export function chooseRewardTask(
  theme: Theme | undefined,
  winnerPlayerId: number,
  loserPlayerId: number,
  used?: readonly string[]
): TaskCard {
  if (!theme) return createRewardFallbackTask();
  return chooseRandomTask({ ...theme, tasks: rewardCandidates(theme.tasks, task => task, winnerPlayerId, loserPlayerId) }, used)
    ?? createRewardFallbackTask();
}

export function chooseRandomTheme(
  themes: Theme[],
  role: Player['role'],
  mode: ThemeMode
): Theme | null {
  const available = themes.filter(
    theme => isThemeAllowed(theme, role, mode) && theme.tasks.length > 0
  );
  if (available.length === 0) return null;
  return available[Math.floor(Math.random() * available.length)];
}

export function formatMoveDelta(moveDelta: number) {
  if (moveDelta === 0) return '';
  return moveDelta > 0 ? `，完成后前进${moveDelta}格` : `，完成后后退${Math.abs(moveDelta)}格`;
}

export function buildTaskEvent(input: {
  type: TaskEventData['type'];
  initiatorPlayerId: number;
  fallbackExecutorPlayerId: number;
  title: string;
  subtitle: string;
  icon: string;
  color: string;
  task: TaskCard;
  taskSourceId: string;
  themeName?: string;
}): TaskEventData {
  const rule = resolveTaskRule(input.task, input.fallbackExecutorPlayerId);
  return {
    type: input.type,
    initiatorPlayerId: input.initiatorPlayerId,
    executorPlayerId: rule.executorPlayerId,
    targetPlayerId: rule.targetPlayerId,
    executionMode: rule.executionMode,
    title: input.title,
    subtitle: `${input.subtitle}${formatMoveDelta(input.task.moveDelta)}`,
    icon: input.icon,
    color: input.color,
    task: formatTaskInstruction(input.task.text, rule),
    sourceTaskText: input.task.text,
    taskSourceId: input.taskSourceId,
    themeName: input.task.sourceThemeName ?? input.themeName,
    moveDelta: input.task.moveDelta
  };
}

export function applyMoveDelta(step: number, moveDelta: number) {
  if (moveDelta > 0) return calculateNewPosition(step, moveDelta);
  if (moveDelta < 0) return Math.max(0, step + moveDelta);
  return step;
}

export function buildBingoDecks(players: Player[], themes: Theme[]): BingoDeck[] {
  return players.map(player => {
    const theme = themes.find(t => t.id === player.themeId);
    const tasks = theme && isThemeAllowed(theme, player.role, 'card') ? theme.tasks : [];
    return { themeId: theme?.id ?? '', tasks };
  });
}

export function createMineTaskEvent(
  players: Player[],
  themes: Theme[],
  playerId: number,
  choice: MineTaskChoice,
  selectedByPlayerId?: number,
  usedTasks?: readonly string[]
): TaskEventData | null {
  const player = players.find(p => p.id === playerId);
  const selector = players.find(p => p.id === selectedByPlayerId);
  if (!player) return null;

  const selectedPrefix = selector ? `${selector.name}指定` : '扫雷事件';
  const mode: ThemeMode =
    choice === 'truth' ? 'mineTruth' : choice === 'dare' ? 'mineDare' : 'mineTheme';
  const theme =
    choice === 'theme' && player.themeId
      ? themes.find(t => t.id === player.themeId && isThemeAllowed(t, player.role, 'mineTheme')) || null
      : chooseRandomTheme(themes, player.role, mode);
  if (!theme) return null;
  const winnerId = selector?.id ?? player.id;
  const loserId = selector ? player.id : (player.id === 0 ? 1 : 0);
  const task = chooseRewardTask(theme, winnerId, loserId, usedTasks);

  if (choice === 'truth') {
    return buildTaskEvent({
      type: 'mineTruth',
      initiatorPlayerId: winnerId,
      fallbackExecutorPlayerId: loserId,
      title: '真心话',
      subtitle: selectedPrefix,
      icon: 'message-question',
      color: 'text-[#64D2FF]',
      task: { ...task, moveDelta: 0 },
      themeName: theme.name,
      taskSourceId: theme.id
    });
  }

  if (choice === 'dare') {
    return buildTaskEvent({
      type: 'mineDare',
      initiatorPlayerId: winnerId,
      fallbackExecutorPlayerId: loserId,
      title: '大冒险',
      subtitle: selectedPrefix,
      icon: 'flame',
      color: 'text-[#FF9F0A]',
      task: { ...task, moveDelta: 0 },
      themeName: theme.name,
      taskSourceId: theme.id
    });
  }

  return buildTaskEvent({
    type: 'mineTheme',
    initiatorPlayerId: winnerId,
    fallbackExecutorPlayerId: loserId,
    title: '主题任务',
    subtitle: `${selectedPrefix}，任务来自「${task.sourceThemeName ?? theme.name}」`,
    icon: 'sparkles',
    color: player.role === 'male' ? 'text-[#0A84FF]' : 'text-[#FF375F]',
    task: { ...task, moveDelta: 0 },
    themeName: theme.name,
    taskSourceId: theme.id
  });
}

/** 飞行棋落格判定，与同屏 checkTile 完全一致。 */
export function resolveBoardTile(input: {
  landingStep: number;
  players: Player[];
  themes: Theme[];
  turn: number;
  boardMap: string[];
  /** 本局已经抽过的任务 key：落格奖励不再重复 */
  usedTasks?: readonly string[];
}): TaskEventData | 'win' | null {
  const { landingStep, players, themes, turn, boardMap, usedTasks } = input;
  const activePlayer = players[turn];
  const opponent = players[turn === 0 ? 1 : 0];
  if (!activePlayer || !opponent) return null;

  if (landingStep === 48) return 'win';

  if (landingStep !== 0 && landingStep === opponent.step) {
    const theme = themes.find(t => t.id === activePlayer.themeId);
    const task = chooseRewardTask(theme, activePlayer.id, opponent.id, usedTasks);
    if (!task) return null;
    return buildTaskEvent({
      type: 'collision',
      initiatorPlayerId: activePlayer.id,
      fallbackExecutorPlayerId: opponent.id,
      title: '亲密追尾',
      subtitle: `任务来自「${task.sourceThemeName ?? theme?.name ?? ''}」`,
      icon: 'handshake',
      color: 'text-yellow-400',
      task,
      themeName: theme?.name,
      taskSourceId: activePlayer.themeId || ''
    });
  }

  const tileType = boardMap[landingStep];
  if (tileType === 'lucky') {
    const theme = themes.find(t => t.id === activePlayer.themeId);
    const task = chooseRewardTask(theme, activePlayer.id, opponent.id, usedTasks);
    if (!task) return null;
    return buildTaskEvent({
      type: 'lucky',
      initiatorPlayerId: activePlayer.id,
      fallbackExecutorPlayerId: opponent.id,
      title: '幸运时刻',
      subtitle: `任务来自「${task.sourceThemeName ?? theme?.name ?? ''}」`,
      icon: 'favorite',
      color: 'text-[#FF375F]',
      task,
      themeName: theme?.name,
      taskSourceId: activePlayer.themeId || ''
    });
  }

  if (tileType === 'trap') {
    const theme = themes.find(t => t.id === opponent.themeId);
    const task = chooseRewardTask(theme, opponent.id, activePlayer.id, usedTasks);
    if (!task) return null;
    return buildTaskEvent({
      type: 'trap',
      initiatorPlayerId: activePlayer.id,
      fallbackExecutorPlayerId: activePlayer.id,
      title: '意外陷阱',
      subtitle: `任务来自「${task.sourceThemeName ?? theme?.name ?? ''}」`,
      icon: 'lock',
      color: 'text-[#BF5AF2]',
      task,
      themeName: theme?.name,
      taskSourceId: opponent.themeId || ''
    });
  }

  return null;
}

/** Bingo 完成格子：更新连线并给出奖励，与同屏 completeBingoCell 完全一致。 */
export function completeBingoCellOnBoard(
  board: BingoBoard,
  index: number,
  playerId: number,
  players: Player[],
  themes: Theme[],
  usedTasks?: readonly string[]
): { board: BingoBoard; result: { newLines: number; rewardTask: TaskCard | null; rewardThemeName: string | null; boardComplete: boolean } } | null {
  if (index < 0 || index >= board.cells.length) return null;
  if (board.cells[index].completedBy !== null) return null;

  const cells = board.cells.map((cell, cellIndex) =>
    cellIndex === index ? { ...cell, completedBy: playerId } : cell
  );
  const previousCompleted = board.lines.filter(line => line.completed).length;
  const lines = board.lines.map(line => ({
    ...line,
    completed: line.cells.every(cellIndex => cells[cellIndex].completedBy !== null)
  }));
  const newLines = lines.filter(line => line.completed).length - previousCompleted;

  let rewardTask: TaskCard | null = null;
  let rewardThemeName: string | null = null;
  if (newLines > 0) {
    const activePlayer = players.find(p => p.id === playerId);
    const opponent = players.find(p => p.id !== playerId);
    const opponentTheme = opponent ? themes.find(t => t.id === opponent.themeId) : undefined;
    const ownTheme = activePlayer ? themes.find(t => t.id === activePlayer.themeId) : undefined;
    const rewardTheme = opponentTheme && opponentTheme.tasks.length > 0 ? opponentTheme : ownTheme;
    if (rewardTheme && rewardTheme.tasks.length > 0) {
      rewardTask = chooseRandomTask(rewardTheme, usedTasks);
      rewardThemeName = rewardTask?.sourceThemeName ?? rewardTheme.name;
    }
  }

  return {
    board: { ...board, cells, lines },
    result: {
      newLines,
      rewardTask,
      rewardThemeName,
      boardComplete: cells.every(cell => cell.completedBy !== null)
    }
  };
}
