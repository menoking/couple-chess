import type { SupabaseClient } from '@supabase/supabase-js';
import { isSandbox } from '../utils/localStorage';

/**
 * 容错处理：常见的粘贴错误是带上 /rest/v1/ 后缀、末尾斜杠或换行。
 * 这里统一清洗，避免 createClient 拿到错误 base url。
 */
function normalizeUrl(input: string | undefined): string | undefined {
  if (!input) return undefined;
  let value = input.trim().replace(/\s+/g, '');
  value = value.replace(/\/+$/, '');
  value = value.replace(/\/rest\/v1.*$/i, '');
  return value || undefined;
}

const url = normalizeUrl(import.meta.env.VITE_SUPABASE_URL as string | undefined);
const anonKey = (import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined)?.trim();

const loopbackUrl = /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(?::\d+)?(?:\/|$)/i;
export const isLocalCloudSandbox = import.meta.env.DEV && isSandbox && loopbackUrl.test(url ?? '');
export const cloudConfigured = Boolean(url && anonKey && (!isSandbox || isLocalCloudSandbox));

export let supabase: SupabaseClient | null = null;
let loading: Promise<SupabaseClient> | null = null;

function storageKeyOf(cloudUrl: string): string {
  const project = new URL(cloudUrl).hostname.split('.')[0];
  return `sb-${project}-auth-token${isSandbox ? '-sandbox' : ''}`;
}

// Supabase's default auth key. Preserve existing sessions when upgrading.
export function hasSavedSession(): boolean {
  if (!url || !cloudConfigured) return false;
  try {
    return window.localStorage.getItem(storageKeyOf(url)) !== null ||
      new URLSearchParams(window.location.search).has('code') ||
      new URLSearchParams(window.location.hash.slice(1)).has('access_token');
  } catch {
    return true;
  }
}

export function loadCloudClient(): Promise<SupabaseClient> {
  if (!cloudConfigured || !url || !anonKey) return Promise.reject(new Error('云服务未配置'));
  loading ??= import('@supabase/supabase-js')
    .then(({ createClient }) => {
      supabase = createClient(url, anonKey, {
        auth: {
          storageKey: storageKeyOf(url),
          persistSession: true,
          autoRefreshToken: true,
          detectSessionInUrl: true
        }
      });
      return supabase;
    })
    .catch(error => {
      loading = null;
      throw error;
    });
  return loading;
}
