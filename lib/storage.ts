import type { CampaignPlan, PersistedState } from './types';

export type StorageMode = 'supabase' | 'localStorage';

export interface StorageStatus {
  mode: StorageMode;
  label: string;
  detail: string;
  fallback: boolean;
}

const LOCAL_KEY = 'harvestgate_state_v1';
const TABLE = 'harvestgate_state';
const ROW_ID = 'demo';

function readSupabaseConfig(): { url: string; key: string } | null {
  // NEXT_PUBLIC_* values are inlined at build time. The anon key is designed to
  // be public, but real values still never belong in this repository.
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
    return {
      mode: 'supabase',
      label: 'Supabase persistence',
      detail: `${TABLE} · id=${ROW_ID} · REST`,
      fallback: false,
    };
  }
  return {
    mode: 'localStorage',
    label: 'localStorage fallback',
    detail: 'NEXT_PUBLIC_SUPABASE_URL / NEXT_PUBLIC_SUPABASE_ANON_KEY not set; state stays in this browser.',
    fallback: true,
  };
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
    // Storage can be unavailable (private mode / quota). The in-memory demo still works.
  }
}

function removeLocal() {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.removeItem(LOCAL_KEY);
  } catch {
    // Ignore storage removal failures.
  }
}

function normalizeState(raw: unknown): PersistedState | null {
  if (!raw || typeof raw !== 'object') return null;
  const candidate = raw as Partial<PersistedState>;
  if (candidate.version !== 1) return null;
  if (!Array.isArray(candidate.records) || !Array.isArray(candidate.rewards) || !Array.isArray(candidate.exceptions)) {
    return null;
  }
  const planCandidate = candidate.plan as CampaignPlan | null | undefined;
  const plan =
    planCandidate &&
    typeof planCandidate === 'object' &&
    Array.isArray(planCandidate.events) &&
    Array.isArray(planCandidate.calls) &&
    typeof planCandidate.totalSimSeconds === 'number'
      ? planCandidate
      : null;
  const stateCandidate = candidate.campaignState;
  const campaignState =
    stateCandidate === 'idle' ||
    stateCandidate === 'planning' ||
    stateCandidate === 'running' ||
    stateCandidate === 'complete' ||
    stateCandidate === 'error'
      ? stateCandidate
      : 'idle';
  const safeState = (campaignState === 'planning' || campaignState === 'running') && !plan ? 'idle' : campaignState;
  return {
    version: 1,
    records: candidate.records as PersistedState['records'],
    rewards: candidate.rewards as PersistedState['rewards'],
    exceptions: candidate.exceptions as PersistedState['exceptions'],
    campaignState: safeState,
    simTime:
      typeof candidate.simTime === 'number' && Number.isFinite(candidate.simTime)
        ? Math.max(0, candidate.simTime)
        : 0,
    plan,
    processedEventIds: Array.isArray(candidate.processedEventIds)
      ? candidate.processedEventIds.filter((id): id is string => typeof id === 'string')
      : [],
    savedAt: typeof candidate.savedAt === 'number' ? candidate.savedAt : Date.now(),
  };
}

function supabaseHeaders(config: { url: string; key: string }, extra: Record<string, string> = {}) {
  return {
    apikey: config.key,
    Authorization: `Bearer ${config.key}`,
    Accept: 'application/json',
    ...extra,
  };
}

function supabaseStatus(detailSuffix = 'REST'): StorageStatus {
  return {
    mode: 'supabase',
    label: 'Supabase persistence',
    detail: `${TABLE} · id=${ROW_ID} · ${detailSuffix}`,
    fallback: false,
  };
}

export async function loadPersistedState(): Promise<{ state: PersistedState | null; status: StorageStatus }> {
  const config = readSupabaseConfig();
  if (!config) {
    return { state: readLocal(), status: configuredStorageStatus() };
  }
  try {
    const response = await fetch(
      `${config.url}/rest/v1/${TABLE}?id=eq.${encodeURIComponent(ROW_ID)}&select=state,updated_at`,
      {
        headers: supabaseHeaders(config),
        cache: 'no-store',
      },
    );
    if (!response.ok) throw new Error(`supabase ${response.status}`);
    const rows = (await response.json()) as Array<{ state?: unknown }>;
    const state = normalizeState(rows?.[0]?.state);
    return { state, status: supabaseStatus() };
  } catch {
    return {
      state: readLocal(),
      status: {
        mode: 'localStorage',
        label: 'localStorage fallback',
        detail: `Supabase request failed; state stays in this browser (${TABLE} · id=${ROW_ID} was not reachable).`,
        fallback: true,
      },
    };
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
        body: JSON.stringify({
          id: ROW_ID,
          state,
          updated_at: new Date(state.savedAt).toISOString(),
        }),
        signal,
      });
      if (!response.ok) throw new Error(`supabase ${response.status}`);
      return supabaseStatus();
    } catch {
      if (signal?.aborted) {
        return {
          mode: 'supabase',
          label: 'Supabase persistence',
          detail: `${TABLE} · id=${ROW_ID} · save cancelled`,
          fallback: false,
        };
      }
      writeLocal(state);
      return {
        mode: 'localStorage',
        label: 'localStorage fallback',
        detail: 'Supabase save failed; state was saved in this browser instead.',
        fallback: true,
      };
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
    return {
      mode: 'localStorage',
      label: 'localStorage fallback',
      detail: 'Supabase clear failed; local browser state was cleared instead.',
      fallback: true,
    };
  }
}
