import type { Theme } from '../types';

export type ThemeEdits = Map<string, Theme | null>;

export function findThemeEdits(previous: Theme[], next: Theme[]): ThemeEdits {
  const before = new Map(previous.map(theme => [theme.id, theme]));
  const changed: ThemeEdits = new Map();
  for (const theme of next) {
    const old = before.get(theme.id);
    if (old !== theme && JSON.stringify(old) !== JSON.stringify(theme)) changed.set(theme.id, theme);
    before.delete(theme.id);
  }
  for (const id of before.keys()) changed.set(id, null);
  return changed;
}

export function applyThemeEdits(themes: Theme[], edits: ThemeEdits): Theme[] {
  if (edits.size === 0) return themes;
  const byId = new Map(themes.map(theme => [theme.id, theme]));
  for (const [id, theme] of edits) {
    if (theme) byId.set(id, theme);
    else byId.delete(id);
  }
  return [...byId.values()];
}
