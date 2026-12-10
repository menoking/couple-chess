import { describe, expect, it } from 'vitest';
import { cloudThemesForStorage, gameStateForStorage, normalizeGameState, playersForStart, restoreCloudThemes } from './useGameState';
import type { TaskEventData } from '../types';

describe('local game startup and recovery', () => {
  it('starts with a gentle deck for an empty seat and respects the other selection', () => {
    const state = normalizeGameState({})!;
    const choice = state.themes.find(theme => theme.id !== 'sweet' && theme.modes.includes('board') && theme.audience === 'common')!;
    const players = [state.players[0], { ...state.players[1], themeId: choice.id }];
    expect(playersForStart('board', players, state.themes).map(player => player.themeId)).toEqual(['sweet', choice.id]);
    expect(playersForStart('quiz', players, state.themes)).toBe(players);
  });

  it('writes just edited decks, restores their changes, and upgrades old stock copies', () => {
    const state = normalizeGameState({})!;
    expect(gameStateForStorage(state).themes).toEqual([]);
    const sweet = state.themes.find(theme => theme.id === 'sweet')!;
    const edited = { ...sweet, name: '我的日常', tasks: [{ text: '一起回顾今天', executor: 'together' as const, moveDelta: 2 }] };
    const saved = gameStateForStorage({ ...state, themes: state.themes.map(theme => theme === sweet ? edited : theme) });
    expect(saved.themes.map(theme => theme.id)).toEqual(['sweet']);
    expect(normalizeGameState(JSON.parse(JSON.stringify(saved)))!.themes.find(theme => theme.id === 'sweet')).toEqual(edited);
    expect(normalizeGameState({ themes: [{ ...sweet, name: '老版本' }] })!.themes.find(theme => theme.id === 'sweet')).toBe(sweet);
  });

  it('recovers a pending turn and repairs invalid positions without losing custom cards', () => {
    const task: TaskEventData = {
      type: 'card', title: '测试', subtitle: '', icon: '', color: '', task: '任务', taskSourceId: 'custom',
      initiatorPlayerId: 0, executorPlayerId: 1, targetPlayerId: 0, executionMode: 'directed', moveDelta: 2
    };
    const state = normalizeGameState({
      view: 'card', turn: 0, pendingTask: task, pathCoords: [null], boardMap: [], players: [{ id: 0, step: 80 }],
      themes: [{ id: 'custom', tasks: ['轻声问候,1', '轻声问候,2,+2'] }]
    })!;
    expect(state.pendingTask).toEqual(task);
    expect(state.boardMap).toHaveLength(49);
    expect(state.pathCoords).toHaveLength(49);
    expect(state.players[0].step).toBe(48);
    expect(state.themes.find(theme => theme.id === 'custom')?.tasks).toEqual([
      { text: '轻声问候', executor: 'female', moveDelta: 0 },
      { text: '轻声问候', executor: 'male', moveDelta: 2 }
    ]);
  });

  it('restores cloud edits without letting a legacy default overwrite the current release', () => {
    const defaults = normalizeGameState({})!.themes;
    const sweet = defaults.find(theme => theme.id === 'sweet')!;
    const edited = { ...sweet, name: '我的云端卡包' };
    expect(cloudThemesForStorage(defaults)).toEqual([]);
    expect(restoreCloudThemes([{ ...sweet, name: '旧版默认卡包' }]).find(theme => theme.id === 'sweet')).toBe(sweet);
    const saved = cloudThemesForStorage([...defaults.filter(theme => theme !== sweet), edited]);
    expect(saved).toHaveLength(1);
    expect(restoreCloudThemes(saved).find(theme => theme.id === 'sweet')).toEqual(edited);
  });
});
