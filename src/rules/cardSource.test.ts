import { afterEach, expect, it, vi } from 'vitest';
import { generateBingoBoard } from '../utils/gameLogic';
import { collectThemeTasks, createViewTaskEvent } from '../utils/modeKit';
import { extractCard, projectCards } from './cards';
import { buildMergedTheme, buildOnlinePlayers, MERGED_THEME_ID } from './identity';
import { mergePools } from './lobby';
import { createMineTaskEvent } from './modeRules';
import { createRoom, reduceRoom } from './room';

const pool = mergePools(
  [{ task: '选一首歌', themeName: '音乐' }],
  [{ task: '选一首歌', themeName: '重复包' }, { task: '选一部电影', themeName: 'date_night' }]
);
const merged = buildMergedTheme(pool, ['board', 'mineTheme', 'mineTruth', 'mineDare', 'card']);
const players = buildOnlinePlayers(['male', 'female'], MERGED_THEME_ID);

afterEach(() => vi.restoreAllMocks());

it.each(['lucky', 'trap', 'collision'])('reveals the same original pack to both seats for %s', kind => {
  vi.spyOn(Math, 'random').mockReturnValue(0.99);
  const state = createRoom('board', ['male', 'female'], 0);
  state.cardPool = pool;
  state.lobbyLocked = true;
  state.data['stage.steps'] = [0, kind === 'collision' ? 6 : 0];
  state.data['stage.boardMap'] = Array(49).fill(kind === 'collision' ? 'blank' : kind);
  const landed = reduceRoom(state, { type: 'boardRoll', seat: 0, expectedRoll: 0, runId: 0 });
  const card = landed.cards[0];
  const shown = reduceRoom(landed, { type: 'drawCard', seat: card.drawerSeat, cardId: card.id, reveal: true });
  for (const seat of [0, 1] as const) {
    expect(projectCards(landed, seat)[0].card).toBeNull();
    expect(projectCards(shown, seat)[0].card).toMatchObject({ themeName: 'date_night', task: expect.stringContaining('电影') });
  }
});

it.each(['theme', 'truth', 'dare'] as const)('keeps the mine %s source even without a source subtitle', choice => {
  vi.spyOn(Math, 'random').mockReturnValue(0);
  const event = createMineTaskEvent(players, [merged], 0, choice);
  expect(extractCard(event)?.card.themeName).toBe('音乐');
});

it('preserves dedup order and pack names in shared mode entries, events and Bingo cells', () => {
  expect(merged.tasks.map(task => task.sourceThemeName)).toEqual(['音乐', 'date_night']);
  const entries = collectThemeTasks(players, [merged]);
  expect(entries.map(entry => entry.themeName)).toEqual(['音乐', 'date_night', '音乐', 'date_night']);
  expect(extractCard(createViewTaskEvent({ entry: entries[1] }))?.card.themeName).toBe('date_night');
  const board = generateBingoBoard([{ themeId: merged.id, tasks: merged.tasks }], 2);
  for (const cell of board.cells) {
    expect(cell.task.sourceThemeName).toBe(pool.find(card => card.task === cell.task.text)?.themeName ?? 'Bingo 默认任务');
  }
});

it('does not credit a selected pack for a generated fallback reward', () => {
  const theme = buildMergedTheme([{ task: '男方为女方倒水', executor: 'male', themeName: '固定方向' }], ['mineTheme']);
  expect(extractCard(createMineTaskEvent(players, [theme], 0, 'theme'))?.card.themeName).toBe('胜者奖励');
});
