import { describe, expect, it } from 'vitest';
import type { Theme } from '../types';
import { applyThemeEdits, findThemeEdits } from './themeEdits';

const deck = (id: string): Theme => ({ id, name: id, audience: 'common', desc: '', modes: ['card'], tags: [], tasks: [] });

describe('cloud theme edits', () => {
  it('replays edits and deletions with unrelated packs saved on the other device', () => {
    const local = deck('000-local');
    const removed = deck('001-removed');
    const remote = deck('002-remote');
    const updated = { ...local, name: 'Updated' };
    const edits = findThemeEdits([local, removed], [updated]);
    expect(applyThemeEdits([local, removed, remote], edits)).toEqual([updated, remote]);
  });
});
