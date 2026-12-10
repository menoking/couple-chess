import { useEffect, useRef, useState } from 'react';
import { supabase } from './client';
import { friendlyAuthError } from './useCloud';
import type { Theme } from '../types';
import { cloudThemesForStorage, restoreCloudThemes } from '../hooks/useGameState';
import { applyThemeEdits, findThemeEdits, type ThemeEdits } from './themeEdits';
import { loadFromStorage, removeFromStorage, saveToStorageNow } from '../utils/localStorage';

export interface CloudSyncState {
  status: 'idle' | 'pushing' | 'pulling' | 'error';
  lastSyncedAt: string | null;
  error: string | null;
}

const pendingKey = (spaceId: string) => `cloud-theme-edits:${spaceId}`;
const idle: CloudSyncState = { status: 'idle', lastSyncedAt: null, error: null };

function readPendingEdits(spaceId: string): ThemeEdits {
  const raw = loadFromStorage<unknown>(pendingKey(spaceId), []);
  if (!Array.isArray(raw)) return new Map();
  return new Map(raw.filter(entry => Array.isArray(entry) && entry.length === 2 &&
    typeof entry[0] === 'string' && (entry[1] === null ||
      (entry[1]?.id === entry[0] && Array.isArray(entry[1].tasks)))));
}

function storePendingEdits(spaceId: string, edits: ThemeEdits) {
  if (edits.size) saveToStorageNow(pendingKey(spaceId), [...edits]);
  else removeFromStorage(pendingKey(spaceId));
}

export function useCloudSync(input: {
  spaceId: string | null;
  themes: Theme[];
  onRemote: (themes: Theme[]) => void;
  enabled: boolean;
  retryKey?: number;
}): CloudSyncState {
  const { spaceId, themes, onRemote, enabled, retryKey = 0 } = input;
  const themesRef = useRef(themes);
  themesRef.current = themes;
  const [state, setState] = useState<CloudSyncState>(idle);
  const onEdit = useRef<((value: Theme[]) => void) | null>(null);

  useEffect(() => {
    const client = supabase;
    if (!enabled || !spaceId || !client) {
      setState(idle);
      return;
    }
    let cancelled = false;
    let hydrated = false;
    let pushing = false;
    let timer: number | undefined;
    let observed = themesRef.current;
    let applyingRemote = false;
    const pending = readPendingEdits(spaceId);
    setState({ ...idle, status: 'pulling' });

    const fail = (error: unknown) => {
      if (!cancelled) setState(previous => ({
        ...previous, status: 'error',
        error: friendlyAuthError(error instanceof Error ? error.message : String(error))
      }));
    };
    const loadRow = async () => {
      const { data, error } = await client.from('space_data')
        .select('themes, updated_at').eq('space_id', spaceId).maybeSingle();
      if (error) throw new Error(error.message);
      if (data?.themes != null && !Array.isArray(data.themes)) throw new Error('云端题库格式无效');
      return data;
    };
    const applyRemote = (next: Theme[]) => {
      if (!findThemeEdits(observed, next).size) return;
      applyingRemote = true;
      onRemote(next);
    };
    const save = async () => {
      if (cancelled || pushing || !hydrated || pending.size === 0) return;
      pushing = true;
      const sending = new Map(pending);
      setState(previous => ({ ...previous, status: 'pushing', error: null }));
      try {
        // 基于最新云端题库仅替换本机编辑的卡包。条件更新保护同时写入的另一台设备。
        for (let attempt = 0; attempt < 3; attempt++) {
          const row = await loadRow();
          if (cancelled) return;
          const combined = applyThemeEdits(row?.themes ? restoreCloudThemes(row.themes) : observed, sending);
          const changes = cloudThemesForStorage(combined);
          const updatedAt = new Date(Math.max(Date.now(), (Date.parse(row?.updated_at) || 0) + 1)).toISOString();
          const table = client.from('space_data');
          const write = row
            ? table.update({ themes: changes, updated_at: updatedAt }).eq('space_id', spaceId).eq('updated_at', row.updated_at)
            : table.upsert({ space_id: spaceId, themes: changes, updated_at: updatedAt }, { ignoreDuplicates: true });
          const { data, error } = await write.select('updated_at').maybeSingle();
          if (error) throw new Error(error.message);
          if (cancelled) return;
          if (!data) continue;
          for (const [id, theme] of sending) {
            if (pending.get(id) === theme) pending.delete(id);
          }
          storePendingEdits(spaceId, pending);
          applyRemote(applyThemeEdits(combined, pending));
          setState({ status: 'idle', lastSyncedAt: String(data.updated_at), error: null });
          if (pending.size) scheduleSave();
          return;
        }
        throw new Error('另一台设备正在同步题库，本机修改已保留，请稍后重试');
      } catch (error) {
        fail(error);
      } finally {
        pushing = false;
      }
    };
    const scheduleSave = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => void save(), 2500);
    };

    onEdit.current = next => {
      if (next === observed) return;
      const before = observed;
      observed = next;
      // replaceThemes 会归一化服务端数据，得到新的数组引用。
      if (applyingRemote) { applyingRemote = false; return; }
      const changes = findThemeEdits(before, next);
      if (changes.size === 0) return;
      for (const [id, theme] of changes) pending.set(id, theme);
      storePendingEdits(spaceId, pending);
      if (hydrated) scheduleSave();
    };

    void (async () => {
      let row = await loadRow();
      if (cancelled) return;
      if (!row?.themes) {
        // 只有账号题库尚不存在时才查旧小屋。迁移与首份基线由同一个流程串行处理。
        const { data: spaces } = await client.from('spaces').select('id').eq('created_by', spaceId);
        if (cancelled) return;
        const legacyId = spaces?.find(item => item.id !== spaceId)?.id;
        const legacy = legacyId ? (await client.from('space_data')
          .select('themes, updated_at').eq('space_id', legacyId).maybeSingle()).data : null;
        if (cancelled) return;
        const { error } = await client.from('space_data').upsert({
          space_id: spaceId, themes: Array.isArray(legacy?.themes)
            ? cloudThemesForStorage(restoreCloudThemes(legacy.themes))
            : cloudThemesForStorage(observed),
          updated_at: legacy?.updated_at ?? new Date().toISOString()
        }, { ignoreDuplicates: !row });
        if (error) throw new Error(error.message);
        if (cancelled) return;
        row = await loadRow();
        if (cancelled) return;
      }
      const updatedAt = row?.updated_at as string | undefined;
      if (row?.themes) applyRemote(applyThemeEdits(restoreCloudThemes(row.themes), pending));
      hydrated = true;
      setState({ status: 'idle', error: null, lastSyncedAt: updatedAt ?? null });
      if (pending.size) scheduleSave();
    })().catch(fail);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
      onEdit.current = null;
    };
  }, [enabled, onRemote, spaceId, retryKey]);

  useEffect(() => { onEdit.current?.(themes); }, [themes]);
  return state;
}
