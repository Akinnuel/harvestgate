import { DEFAULT_SETTINGS, normalizeSettings } from './sunday';
import type { PersistedState, PlantSettings } from './types';

export type StorageMode = 'supabase' | 'localStorage';

export interface StorageStatus {
  mode: StorageMode;
  label: string;
  detail: string;
  fallback: boolean;
}

const LOCAL_KEY = 'harvestgate_state_v2';
const TABLE = 'harvestgate_state';
const ROW_ID = 'demo';

function readSupabaseConfig(): { url: string; key: string } | null {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (typeof url !== 'string' || typeof key !== 'string') return null;
  const trimmedUrl = url.trim();
  const trimmedKey = key.trim();
  if (!trimmedUrl || !trimmedKey) return null;
  return { url: trimmedUrl.replace(/\/+$/, ''), key: trimmedKey };
}

export function configuredStorageStatus(): StorageStatus {
  if (readSupabaseConfig()) {
    return { mode: 'supabase', label: 'Demo data', detail: 'Saved for this demo', fallback: false };
  }
  return { mode: 'localStorage', label: 'Demo data', detail: 'Saved in this browser', fallback: true };
}

function readLocal(): PersistedState | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(LOCAL_KEY);
    if (!raw) return null;
    return normalizeState(JSON.parse(raw));
  } catch {
    return null;
  }
}

function writeLocal(state: PersistedState) {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(LOCAL_KEY, JSON.stringify(state));
  } catch {
    // Private-mode/quota failures leave the in-memory demo usable.
  }
}

function removeLocal() {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.removeItem(LOCAL_KEY);
  } catch {
    // Ignore removal failures.
  }
}

const CURRENT_STATE_VERSION = 3;
const LEGACY_DEFAULT_PLANT_NEED_TONNES = 800;

export function migratePersistedSettings(settings: PlantSettings, fromVersion: number): PlantSettings {
  if (fromVersion < CURRENT_STATE_VERSION && settings.plantNeedTonnesPerWeek === LEGACY_DEFAULT_PLANT_NEED_TONNES) {
    return { ...settings, plantNeedTonnesPerWeek: DEFAULT_SETTINGS.plantNeedTonnesPerWeek };
  }
  return settings;
}

export function normalizeState(raw: unknown): PersistedState | null {
  if (!raw || typeof raw !== 'object') return null;
  const candidate = raw as Omit<Partial<PersistedState>, 'version'> & { version?: unknown };
  const fromVersion = candidate.version;
  if (fromVersion !== 2 && fromVersion !== 3) return null;
  if (
    !Array.isArray(candidate.farmers) ||
    !Array.isArray(candidate.records) ||
    !Array.isArray(candidate.rewards) ||
    !Array.isArray(candidate.exceptions) ||
    !Array.isArray(candidate.calls)
  ) return null;
  const finite = (value: unknown, fallback = 0) => (typeof value === 'number' && Number.isFinite(value) ? value : fallback);
  return {
    version: CURRENT_STATE_VERSION,
    settings: migratePersistedSettings(normalizeSettings(candidate.settings), fromVersion),
    farmers: candidate.farmers,
    records: candidate.records,
    rewards: candidate.rewards,
    exceptions: candidate.exceptions,
    calls: candidate.calls,
    simTime: Math.max(0, finite(candidate.simTime)),
    processedCallIds: Array.isArray(candidate.processedCallIds)
      ? candidate.processedCallIds.filter((id): id is string => typeof id === 'string')
      : [],
    running: candidate.running === true,
    paused: candidate.paused === true,
    savedAt: finite(candidate.savedAt, Date.now()),
  };
}

function supabaseHeaders(config: { url: string; key: string }, extra: Record<string, string> = {}) {
  return { apikey: config.key, Authorization: `Bearer ${config.key}`, Accept: 'application/json', ...extra };
}

function supabaseStatus(detailSuffix = 'REST'): StorageStatus {
  return {
    mode: 'supabase',
    label: 'Demo data',
    detail: detailSuffix === 'cleared' ? 'Demo reset' : 'Saved for this demo',
    fallback: false,
  };
}

const localFallbackStatus = (): StorageStatus => ({
  mode: 'localStorage',
  label: 'Demo data',
  detail: 'Saved in this browser',
  fallback: true,
});

export async function loadPersistedState(): Promise<{ state: PersistedState | null; status: StorageStatus }> {
  const config = readSupabaseConfig();
  if (!config) return { state: readLocal(), status: configuredStorageStatus() };
  try {
    const response = await fetch(
      `${config.url}/rest/v1/${TABLE}?id=eq.${encodeURIComponent(ROW_ID)}&select=state,updated_at`,
      { headers: supabaseHeaders(config), cache: 'no-store' },
    );
    if (!response.ok) throw new Error(`supabase ${response.status}`);
    const rows = (await response.json()) as Array<{ state?: unknown }>;
    return { state: normalizeState(rows?.[0]?.state), status: supabaseStatus() };
  } catch {
    return { state: readLocal(), status: localFallbackStatus() };
  }
}

export async function savePersistedState(state: PersistedState, signal?: AbortSignal): Promise<StorageStatus> {
  const config = readSupabaseConfig();
  if (config) {
    try {
      const response = await fetch(`${config.url}/rest/v1/${TABLE}?on_conflict=id`, {
        method: 'POST',
        headers: supabaseHeaders(config, {
          'Content-Type': 'application/json',
          Prefer: 'resolution=merge-duplicates,return=minimal',
        }),
        body: JSON.stringify({ id: ROW_ID, state, updated_at: new Date(state.savedAt).toISOString() }),
        signal,
      });
      if (!response.ok) throw new Error(`supabase ${response.status}`);
      return supabaseStatus();
    } catch {
      if (signal?.aborted) return { mode: 'supabase', label: 'Demo data', detail: 'Save cancelled', fallback: false };
      writeLocal(state);
      return localFallbackStatus();
    }
  }
  writeLocal(state);
  return configuredStorageStatus();
}

export async function clearPersistedState(): Promise<StorageStatus> {
  removeLocal();
  const config = readSupabaseConfig();
  if (!config) return configuredStorageStatus();
  try {
    const response = await fetch(`${config.url}/rest/v1/${TABLE}?id=eq.${encodeURIComponent(ROW_ID)}`, {
      method: 'DELETE',
      headers: supabaseHeaders(config, { Prefer: 'return=minimal' }),
    });
    if (!response.ok) throw new Error(`supabase ${response.status}`);
    return supabaseStatus('cleared');
  } catch {
    return { mode: 'localStorage', label: 'Demo data', detail: 'Supabase clear failed; browser state cleared.', fallback: true };
  }
}

export const STORAGE_DEFAULT_SETTINGS = DEFAULT_SETTINGS;
