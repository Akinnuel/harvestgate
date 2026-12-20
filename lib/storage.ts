import { DISTRICTS, clusters, farmers as seedFarmers } from './data';
import { AGENT_LANES, AGENT_NAMES, DEFAULT_SETTINGS, buildPeepTranscript, normalizeSettings } from './sunday';
import type {
  ContractStatus,
  ExceptionType,
  Language,
  OrchestratedCall,
  PersistedState,
  PhoneType,
  PlantSettings,
  RecordStatus,
  RewardReceipt,
  SheetFarmer,
  SundayCallOutcome,
  SundayCallStage,
  SundayDialogueLine,
  SundayException,
  SundayExtraction,
  SupplyRecord,
  WeekHistoryEntry,
} from './types';

export type StorageMode = 'supabase' | 'localStorage';

export interface StorageStatus {
  mode: StorageMode;
  label: string;
  detail: string;
  fallback: boolean;
}

const VISITOR_KEY = 'harvestgate_visitor_id';
const TABLE = 'harvestgate_state';
let memoryVisitorId: string | null = null;
export function getVisitorId(): string {
  if (typeof window !== 'undefined') {
    try {
      const existing = window.localStorage.getItem(VISITOR_KEY);
      if (existing && /^[a-zA-Z0-9-]{8,80}$/.test(existing)) return existing;
      const created = typeof crypto !== 'undefined' && 'randomUUID' in crypto
        ? crypto.randomUUID()
        : `v-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
      window.localStorage.setItem(VISITOR_KEY, created);
      return created;
    } catch { /* fall through to memory id */ }
  }
  memoryVisitorId ??= `v-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
  return memoryVisitorId;
}
function visitorRowId() { return `visitor-${getVisitorId()}`; }
function visitorLocalKey() { return `harvestgate_state_${getVisitorId()}`; }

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
    return { mode: 'supabase', label: 'Workspace saved', detail: 'Saved to your workspace', fallback: false };
  }
  return { mode: 'localStorage', label: 'Workspace saved', detail: 'Saved in this browser', fallback: true };
}

function readLocal(): PersistedState | null {
  if (typeof window === 'undefined') return null;
  for (const key of [visitorLocalKey()]) {
    try {
      const raw = window.localStorage.getItem(key);
      if (!raw) continue;
      const normalized = normalizeState(JSON.parse(raw));
      if (normalized) return normalized;
    } catch {
      // Try the next storage key.
    }
  }
  return null;
}

function writeLocal(state: PersistedState) {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(visitorLocalKey(), JSON.stringify(state));
  } catch {
    // Private-mode/quota failures leave the in-memory workspace usable.
  }
}

function removeLocal() {
  if (typeof window === 'undefined') return;
  for (const key of [visitorLocalKey()]) {
    try {
      window.localStorage.removeItem(key);
    } catch {
      // Ignore removal failures.
    }
  }
}

const CURRENT_STATE_VERSION = 4;
const LEGACY_NEED_MIGRATION_VERSION = 3;
const LEGACY_DEFAULT_PLANT_NEED_TONNES = 800;

export function migratePersistedSettings(settings: PlantSettings, fromVersion: number): PlantSettings {
  if (fromVersion < LEGACY_NEED_MIGRATION_VERSION && settings.plantNeedTonnesPerWeek === LEGACY_DEFAULT_PLANT_NEED_TONNES) {
    return { ...settings, plantNeedTonnesPerWeek: DEFAULT_SETTINGS.plantNeedTonnesPerWeek };
  }
  return settings;
}

type UnknownRecord = Record<string, unknown>;

function isRecord(value: unknown): value is UnknownRecord {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

function finiteNumber(value: unknown, fallback = 0): number {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return fallback;
}

function nonNegativeNumber(value: unknown, fallback = 0): number {
  return Math.max(0, finiteNumber(value, fallback));
}

function positiveNumber(value: unknown, fallback: number): number {
  const parsed = finiteNumber(value, fallback);
  return parsed > 0 ? parsed : fallback;
}

function clampInt(value: unknown, fallback: number, min: number, max: number): number {
  const parsed = Math.round(finiteNumber(value, fallback));
  return Math.min(max, Math.max(min, parsed));
}

function text(value: unknown, fallback = ''): string {
  if (typeof value === 'string') {
    const trimmed = value.trim();
    return trimmed || fallback;
  }
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  return fallback;
}

const LEGACY_PLACEHOLDER_PAREN = /\(\s*(?:d[uv]m+y|d[ei]m+o|sample|test|placeholder)\s*\)/gi;
const LEGACY_PLACEHOLDER_WORD = /\b(?:d[uv]m+y|d[ei]m+o)\b/gi;

function cleanLegacyText(value: string): string {
  return value
    .replace(LEGACY_PLACEHOLDER_PAREN, ' ')
    .replace(LEGACY_PLACEHOLDER_WORD, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function pick<T extends string>(value: unknown, options: readonly T[], fallback: T): T {
  return typeof value === 'string' && (options as readonly string[]).includes(value) ? (value as T) : fallback;
}

function optionalNumber(value: unknown): number | undefined {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return undefined;
}

function optionalRange(value: unknown, min: number, max: number): number | undefined {
  const parsed = optionalNumber(value);
  if (parsed == null || parsed < min || parsed > max) return undefined;
  return parsed;
}

function optionalText(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() ? value.trim() : undefined;
}

function stringList(value: unknown): string[] {
  if (typeof value === 'string' && value.trim()) return [value.trim()];
  if (!Array.isArray(value)) return [];
  return value
    .filter((item): item is string => typeof item === 'string' && item.trim() !== '')
    .map((item) => cleanLegacyText(item.trim()))
    .filter((item) => item !== '');
}

const LANGUAGES: Language[] = ['Yoruba', 'Hausa', 'Igbo', 'Pidgin'];
const PHONE_TYPES: PhoneType[] = ['feature phone', 'smartphone', 'shared village phone'];
const CONTRACT_STATUSES: ContractStatus[] = ['active', 'verbal', 'inactive'];
const RECORD_STATUSES: RecordStatus[] = [
  'confirmed',
  'needs_review',
  'conflict',
  'rejected',
  'partial',
  'declined',
  'unreachable',
  'callback',
  'escalated',
];
const EXCEPTION_TYPES: ExceptionType[] = ['price-reward', 'conflict', 'side-selling', 'transport', 'unreachable'];
const STAGE_IDS: SundayCallStage['id'][] = ['ringing', 'greeting', 'quantity', 'haggle', 'day-gate', 'close'];
const STAGE_LABELS: Record<SundayCallStage['id'], string> = {
  ringing: 'Ringing',
  greeting: 'Greeting',
  quantity: 'Quantity / baskets',
  haggle: 'Price haggle',
  'day-gate': 'Harvest day / gate',
  close: 'Close + write-back',
};
const STAGE_FRACTIONS: Record<SundayCallStage['id'], number> = {
  ringing: 0,
  greeting: 0.07,
  quantity: 0.2,
  haggle: 0.4,
  'day-gate': 0.68,
  close: 0.87,
};

const seedFarmerById = new Map(seedFarmers.map((farmer) => [farmer.id, farmer]));
const clusterById = new Map(clusters.map((cluster) => [cluster.id, cluster]));
const clusterByName = new Map(clusters.map((cluster) => [cluster.name, cluster]));
const districtByName = new Map<string, (typeof DISTRICTS)[number]>(DISTRICTS.map((district) => [district.name, district]));

function canonicalFarmerId(value: string): string {
  const id = value.trim();
  const match = /^F-(\d{1,3})$/i.exec(id);
  if (!match) return id;
  const padded = `F-${match[1].padStart(4, '0')}`;
  return seedFarmerById.has(padded) ? padded : id;
}

function findSeedFarmer(id: string): SheetFarmer | undefined {
  const exact = seedFarmerById.get(id);
  if (exact) return exact;
  const match = /^F-(\d{1,4})$/i.exec(id);
  if (match) return seedFarmerById.get(`F-${match[1].padStart(4, '0')}`);
  return undefined;
}

function cloneSeedFarmers(): SheetFarmer[] {
  return seedFarmers.map((farmer) => ({ ...farmer, harvestWindow: { ...farmer.harvestWindow } }));
}

function validIsoDate(value: unknown): string | null {
  let candidate = '';
  if (typeof value === 'string') candidate = value.trim();
  else if (value instanceof Date && !Number.isNaN(value.getTime())) candidate = value.toISOString().slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(candidate)) return null;
  const [year, month, day] = candidate.split('-').map(Number);
  const parsed = new Date(Date.UTC(year, month - 1, day));
  if (parsed.getUTCFullYear() !== year || parsed.getUTCMonth() !== month - 1 || parsed.getUTCDate() !== day) {
    return null;
  }
  return candidate;
}

function harvestDateFromStartDay(startDay: number): string {
  return new Date(Date.UTC(2026, 0, 4 + startDay)).toISOString().slice(0, 10);
}

function rawNameFrom(raw: UnknownRecord): string {
  if (typeof raw.name === 'string') return raw.name;
  for (const [key, value] of Object.entries(raw)) {
    if (key.toLowerCase() === 'clustername') continue;
    if (/name$/i.test(key) && typeof value === 'string') return value;
  }
  return '';
}

function sanitizeFarmer(raw: unknown): SheetFarmer | null {
  if (!isRecord(raw)) return null;
  const rawId = raw.id;
  const rawIdText = typeof rawId === 'string'
    ? rawId.trim()
    : typeof rawId === 'number' && Number.isFinite(rawId)
      ? String(rawId)
      : '';
  if (!rawIdText) return null;
  const id = canonicalFarmerId(rawIdText);
  const seed = findSeedFarmer(id);

  const rawWindow = isRecord(raw.harvestWindow) ? raw.harvestWindow : null;
  const hasRawWindow = rawWindow != null && optionalNumber(rawWindow.startDay) != null;
  const startDay = Math.round(clampInt(rawWindow?.startDay, seed?.harvestWindow.startDay ?? 1, 1, 365));
  const fallbackEndDay = seed?.harvestWindow.endDay ?? Math.min(365, startDay + 1);
  const endDay = Math.round(clampInt(rawWindow?.endDay, fallbackEndDay, startDay, 365));

  const rawClusterId = text(raw.clusterId);
  const rawClusterName = text(raw.clusterName);
  const rawDistrictCandidate = cleanLegacyText(text(raw.district));
  const rawDistrict = districtByName.has(rawDistrictCandidate) ? rawDistrictCandidate : '';
  const cluster = clusterById.get(rawClusterId)
    ?? clusterByName.get(rawClusterName)
    ?? (rawDistrict ? clusters.find((item) => item.district === rawDistrict) : undefined)
    ?? (seed?.clusterId ? clusterById.get(seed.clusterId) : undefined)
    ?? clusters.find((item) => item.district === (rawDistrict || seed?.district || ''));
  const districtName = rawDistrict
    || (cluster && districtByName.has(cluster.district) ? cluster.district : '')
    || seed?.district
    || DISTRICTS[0].name;
  const district = districtByName.get(districtName) ?? DISTRICTS[0];
  const clusterId = cluster?.id ?? (rawClusterId || seed?.clusterId || clusters.find((item) => item.district === districtName)?.id || clusters[0].id);
  const clusterName = cluster?.name ?? (rawClusterName || seed?.clusterName || clusterById.get(clusterId)?.name || clusters[0].name);

  const candidateName = cleanLegacyText(rawNameFrom(raw));
  const name = candidateName || seed?.name || `Farmer ${id}`;
  const phone = text(raw.phone) || seed?.phone || '+234800000000';
  const crop = cleanLegacyText(text(raw.crop)) || seed?.crop || 'Tomato';
  const basketKg = positiveNumber(raw.basketKg, seed?.basketKg ?? 20);

  const rawYield = optionalRange(raw.expectedYieldTonnes, 0, 1_000_000);
  const rawBaskets = optionalRange(raw.expectedBaskets, 0, 1_000_000);
  const expectedYieldTonnes = rawYield != null
    ? rawYield
    : rawBaskets != null && rawBaskets > 0
      ? Number(((rawBaskets * basketKg) / 1000).toFixed(2))
      : seed?.expectedYieldTonnes ?? 1;
  const expectedBaskets = rawBaskets != null
    ? Math.round(rawBaskets)
    : Math.max(0, Math.round((expectedYieldTonnes * 1000) / basketKg));

  const rawHarvestDate = validIsoDate(raw.harvestDate);
  const harvestDate = rawHarvestDate
    ?? (hasRawWindow ? harvestDateFromStartDay(startDay) : seed?.harvestDate)
    ?? harvestDateFromStartDay(startDay);

  return {
    id,
    name,
    clusterId,
    clusterName,
    district: district.name,
    phoneType: pick(raw.phoneType, PHONE_TYPES, seed?.phoneType ?? 'feature phone'),
    language: pick(raw.language, LANGUAGES, seed?.language ?? district.language),
    farmSizeBand: text(raw.farmSizeBand, seed?.farmSizeBand ?? '1–2 ha'),
    expectedYieldTonnes: Number(expectedYieldTonnes.toFixed(2)),
    harvestWindow: { startDay, endDay },
    contractStatus: pick(raw.contractStatus, CONTRACT_STATUSES, seed?.contractStatus ?? 'verbal'),
    paymentDelayFlag: typeof raw.paymentDelayFlag === 'boolean' ? raw.paymentDelayFlag : seed?.paymentDelayFlag ?? false,
    lastConfirmationDaysAgo: Math.round(nonNegativeNumber(raw.lastConfirmationDaysAgo, seed?.lastConfirmationDaysAgo ?? 0)),
    missedConfirmations: Math.round(nonNegativeNumber(raw.missedConfirmations, seed?.missedConfirmations ?? 0)),
    priceGapExposure: Math.min(1, nonNegativeNumber(raw.priceGapExposure, seed?.priceGapExposure ?? 0)),
    phone,
    crop,
    expectedBaskets,
    basketKg,
    harvestDate,
    manual: typeof raw.manual === 'boolean' ? raw.manual : seed?.manual ?? false,
  };
}

function dedupeById<T extends { id: string }>(rows: T[]): T[] {
  const seen = new Set<string>();
  return rows.filter((row) => {
    if (seen.has(row.id)) return false;
    seen.add(row.id);
    return true;
  });
}

function sanitizeFarmers(value: unknown): SheetFarmer[] {
  if (!Array.isArray(value)) return cloneSeedFarmers();
  const sanitized = dedupeById(
    value
      .map((row) => sanitizeFarmer(row))
      .filter((farmer): farmer is SheetFarmer => farmer !== null),
  );
  return sanitized.length > 0 ? sanitized : cloneSeedFarmers();
}

function normalizeRecordStatus(value: unknown): RecordStatus {
  const raw = text(value).toLowerCase().replace(/[\s-]+/g, '_');
  if (raw === 'needs_review' || raw === 'needsreview') return 'needs_review';
  return pick(raw, RECORD_STATUSES, 'needs_review');
}

function sanitizeRecord(raw: unknown, index: number, farmersById: Map<string, SheetFarmer>): SupplyRecord | null {
  if (!isRecord(raw)) return null;
  const farmerId = canonicalFarmerId(text(raw.farmerId));
  if (!farmerId) return null;
  const farmer = farmersById.get(farmerId) ?? findSeedFarmer(farmerId);
  const id = text(raw.id) || `SR-RESTORED-${String(index + 1).padStart(3, '0')}`;
  const status = normalizeRecordStatus(raw.status);
  const tonnes = nonNegativeNumber(raw.tonnes, 0);
  const harvestDay = Math.round(clampInt(raw.harvestDay, farmer?.harvestWindow.startDay ?? 1, 1, 365));
  const clusterId = text(raw.clusterId, farmer?.clusterId ?? clusters[0].id);
  const cluster = clusterById.get(clusterId);
  const clusterName = text(raw.clusterName, farmer?.clusterName ?? cluster?.name ?? clusters[0].name);
  const district = text(raw.district, farmer?.district ?? cluster?.district ?? DISTRICTS[0].name);
  const farmerName = cleanLegacyText(text(raw.farmerName)) || farmer?.name || `Farmer ${farmerId}`;
  const basketKg = optionalRange(raw.basketKg, 1, 10_000) ?? farmer?.basketKg;
  const expectedBaskets = optionalRange(raw.expectedBaskets, 0, 1_000_000)
    ?? (tonnes > 0 && basketKg ? Math.round((tonnes * 1000) / basketKg) : undefined);
  return {
    id,
    farmerId,
    farmerName,
    clusterId,
    clusterName,
    district,
    crop: text(raw.crop, farmer?.crop ?? 'Tomato'),
    tonnes,
    harvestDay,
    windowLabel: text(raw.windowLabel) || `D+${harvestDay}`,
    language: pick(raw.language, LANGUAGES, farmer?.language ?? 'Yoruba'),
    confidence: Math.min(1, nonNegativeNumber(raw.confidence, status === 'confirmed' ? 0.9 : 0.6)),
    status,
    source: pick(raw.source, ['seed', 'call', 'agent', 'escalation'] as const, 'agent'),
    extractionMode: pick(raw.extractionMode, ['fireworks', 'deterministic'] as const, 'deterministic'),
    notes: stringList(raw.notes),
    duplicateOf: optionalText(raw.duplicateOf),
    previousTonnes: optionalRange(raw.previousTonnes, 0, 1_000_000),
    basketConfirmed: typeof raw.basketConfirmed === 'boolean' ? raw.basketConfirmed : undefined,
    countsTowardVerdict: typeof raw.countsTowardVerdict === 'boolean'
      ? raw.countsTowardVerdict
      : status === 'confirmed' || status === 'partial',
    expectedBaskets: expectedBaskets != null ? Math.round(expectedBaskets) : undefined,
    basketKg,
    harvestDate: validIsoDate(raw.harvestDate) ?? farmer?.harvestDate,
    gateSlotHour: optionalRange(raw.gateSlotHour, 0, 23),
    priceAskedPerTonne: optionalRange(raw.priceAskedPerTonne, 1, 10_000_000),
    priceCounterPerTonne: optionalRange(raw.priceCounterPerTonne, 1, 10_000_000),
    priceAgreedPerTonne: optionalRange(raw.priceAgreedPerTonne, 1, 10_000_000),
    haggleRounds: optionalRange(raw.haggleRounds, 0, 20),
    createdAt: finiteNumber(raw.createdAt, Date.now()),
  };
}

function sanitizeRecords(value: unknown, farmersById: Map<string, SheetFarmer>): SupplyRecord[] {
  if (!Array.isArray(value)) return [];
  return dedupeById(
    value
      .map((row, index) => sanitizeRecord(row, index, farmersById))
      .filter((record): record is SupplyRecord => record !== null),
  );
}

function sanitizeRewards(value: unknown): RewardReceipt[] {
  if (!Array.isArray(value)) return [];
  const rows = value
    .map((raw, index): RewardReceipt | null => {
      if (!isRecord(raw)) return null;
      const farmerId = canonicalFarmerId(text(raw.farmerId));
      const rawId = text(raw.id);
      if (!farmerId && !rawId && !text(raw.farmerName)) return null;
      const farmer = farmerId ? findSeedFarmer(farmerId) : undefined;
      return {
        id: rawId || `RCPT-RESTORED-${String(index + 1).padStart(3, '0')}`,
        farmerId,
        farmerName: cleanLegacyText(text(raw.farmerName)) || farmer?.name || 'Farmer',
        amountNaira: nonNegativeNumber(raw.amountNaira, 0),
        reason: cleanLegacyText(text(raw.reason, 'Loyalty reward')),
        issuedAt: finiteNumber(raw.issuedAt, Date.now()),
        state: pick(raw.state, ['sent', 'settled'] as const, 'settled'),
      };
    })
    .filter((row): row is RewardReceipt => row !== null);
  return dedupeById(rows);
}

function sanitizeException(raw: unknown, index: number, farmersById: Map<string, SheetFarmer>): SundayException | null {
  if (!isRecord(raw)) return null;
  const id = text(raw.id) || `EX-RESTORED-${String(index + 1).padStart(3, '0')}`;
  const farmerId = canonicalFarmerId(text(raw.farmerId));
  const farmer = farmersById.get(farmerId) ?? findSeedFarmer(farmerId);
  const rawType = text(raw.type).toLowerCase().replace(/[\s_]+/g, '-');
  const type: ExceptionType = (EXCEPTION_TYPES as readonly string[]).includes(rawType)
    ? (rawType as ExceptionType)
    : rawType === 'price'
      ? 'price-reward'
      : rawType === 'sideselling'
        ? 'side-selling'
        : 'conflict';
  const rawStatus = text(raw.status).toLowerCase();
  const status: SundayException['status'] =
    rawStatus === 'approved' ? 'approved' : rawStatus === 'dismissed' || rawStatus === 'rejected' ? 'dismissed' : 'pending';
  const clusterId = text(raw.clusterId, farmer?.clusterId ?? '');
  const cluster = clusterById.get(clusterId);
  return {
    id,
    type,
    farmerId,
    farmerName: cleanLegacyText(text(raw.farmerName)) || farmer?.name || (farmerId ? `Farmer ${farmerId}` : 'Farmer'),
    district: text(raw.district, farmer?.district ?? cluster?.district ?? DISTRICTS[0].name),
    clusterName: text(raw.clusterName, farmer?.clusterName ?? cluster?.name ?? clusters[0].name),
    issue: cleanLegacyText(text(raw.issue, 'Restored exception needs review')),
    detail: optionalText(raw.detail) ? cleanLegacyText(optionalText(raw.detail)!) : undefined,
    tonnesAtStake: nonNegativeNumber(raw.tonnesAtStake, 0),
    recommendation: cleanLegacyText(text(raw.recommendation, 'Review the call outcome and decide.')),
    status,
    recordId: optionalText(raw.recordId),
    decision: optionalText(raw.decision) ? cleanLegacyText(optionalText(raw.decision)!) : undefined,
    rewardAmount: optionalRange(raw.rewardAmount, 0, 1_000_000),
    harvestDay: optionalRange(raw.harvestDay, 1, 365),
    resolvedAt: optionalNumber(raw.resolvedAt),
    priceAskedPerTonne: optionalRange(raw.priceAskedPerTonne, 1, 10_000_000),
    priceCeilingPerTonne: optionalRange(raw.priceCeilingPerTonne, 1, 10_000_000),
  };
}

function sanitizeExceptions(value: unknown, farmersById: Map<string, SheetFarmer>): SundayException[] {
  if (!Array.isArray(value)) return [];
  return dedupeById(
    value
      .map((row, index) => sanitizeException(row, index, farmersById))
      .filter((row): row is SundayException => row !== null),
  );
}

function normalizeOutcomeStatus(value: unknown): SundayCallOutcome['status'] {
  const raw = text(value).toLowerCase().replace(/[\s_]+/g, '-');
  if (raw === 'confirmed') return 'confirmed';
  if (raw === 'partial') return 'partial';
  if (raw === 'declined') return 'declined';
  if (raw === 'unreachable') return 'unreachable';
  if (raw === 'callback') return 'callback';
  if (raw === 'conflict') return 'conflict';
  if (raw === 'escalated') return 'escalated';
  if (raw === 'needs-review' || raw === 'needsreview') return 'conflict';
  if (raw === 'risk-intervention' || raw === 'price-reward') return 'escalated';
  return 'callback';
}

function sanitizeStages(raw: unknown, startedAtSim: number, durationSim: number): SundayCallStage[] {
  const rawStages = Array.isArray(raw) ? raw : [];
  const byId = new Map<SundayCallStage['id'], { label: string; atSim: number }>();
  rawStages.forEach((item) => {
    if (!isRecord(item)) return;
    const rawId = text(item.id, text(item.stage)).toLowerCase().replace(/[\s_]+/g, '-');
    const id: SundayCallStage['id'] | null =
      rawId === 'ringing' ? 'ringing' :
      rawId === 'greeting' ? 'greeting' :
      rawId === 'quantity' ? 'quantity' :
      rawId === 'baskets' || rawId === 'haggle' || rawId === 'price' ? 'haggle' :
      rawId === 'day-gate' || rawId === 'gate' ? 'day-gate' :
      rawId === 'close' ? 'close' : null;
    if (!id) return;
    byId.set(id, {
      label: text(item.label, STAGE_LABELS[id]),
      atSim: finiteNumber(item.atSim, startedAtSim + durationSim * STAGE_FRACTIONS[id]),
    });
  });
  let previous = startedAtSim;
  return STAGE_IDS.map((id) => {
    const existing = byId.get(id);
    const fallbackAt = startedAtSim + durationSim * STAGE_FRACTIONS[id];
    const atSim = Math.max(previous, Math.max(startedAtSim, existing?.atSim ?? fallbackAt));
    previous = atSim;
    return {
      id,
      label: existing?.label || STAGE_LABELS[id],
      atSim: Number(atSim.toFixed(1)),
    };
  });
}

function sanitizeDialogue(raw: unknown, callId: string, index: number): SundayDialogueLine | null {
  if (!isRecord(raw)) return null;
  const speaker = raw.speaker === 'farmer' ? 'farmer' : raw.speaker === 'agent' ? 'agent' : null;
  if (!speaker) return null;
  const local = text(raw.local, text(raw.text, text(raw.english, '…')));
  const english = text(raw.english, text(raw.local, text(raw.text, '…')));
  return {
    id: text(raw.id) || `${callId}-line-${index + 1}`,
    speaker,
    atSim: Math.max(0, finiteNumber(raw.atSim, 0)),
    local: cleanLegacyText(local),
    english: cleanLegacyText(english),
    haggleRound: optionalRange(raw.haggleRound, 0, 20),
  };
}

function sanitizeExtraction(
  raw: unknown,
  fallback: {
    tonnes: number;
    harvestDay: number | null;
    priceAskedPerTonne: number | null;
    priceCounterPerTonne: number | null;
    priceAgreedPerTonne: number | null;
    basketKg: number;
  },
): SundayExtraction {
  const record = isRecord(raw) ? raw : {};
  const baskets = optionalRange(record.baskets, 0, 1_000_000);
  const basketKg = optionalRange(record.basketKg, 1, 10_000);
  const tonnes = optionalRange(record.tonnes, 0, 1_000_000) ?? (fallback.tonnes > 0 ? fallback.tonnes : null);
  const harvestDay = optionalRange(record.harvestDay, 1, 365) ?? fallback.harvestDay;
  const gateSlotHour = optionalRange(record.gateSlotHour, 0, 23);
  const priceAskedPerTonne = optionalRange(record.priceAskedPerTonne, 1, 10_000_000) ?? fallback.priceAskedPerTonne;
  const priceCounterPerTonne = optionalRange(record.priceCounterPerTonne, 1, 10_000_000) ?? fallback.priceCounterPerTonne;
  const priceAgreedPerTonne = optionalRange(record.priceAgreedPerTonne, 1, 10_000_000) ?? fallback.priceAgreedPerTonne;
  const haggleRounds = optionalRange(record.haggleRounds, 0, 20);
  const resolvedBasketKg = basketKg ?? (tonnes != null && tonnes > 0 ? fallback.basketKg : null);
  return {
    baskets: baskets ?? (tonnes != null && tonnes > 0 ? Math.round((tonnes * 1000) / (resolvedBasketKg ?? fallback.basketKg)) : null),
    basketKg: resolvedBasketKg,
    tonnes,
    harvestDay,
    gateSlotHour: gateSlotHour ?? null,
    priceAskedPerTonne,
    priceCounterPerTonne,
    priceAgreedPerTonne,
    haggleRounds: haggleRounds != null ? Math.round(haggleRounds) : 3,
  };
}

function sanitizeOutcome(raw: unknown, startedAtSim: number, durationSim: number): SundayCallOutcome {
  const record = isRecord(raw) ? raw : {};
  const status = normalizeOutcomeStatus(record.status);
  const tonnes = status === 'confirmed' || status === 'partial'
    ? nonNegativeNumber(record.tonnes, 0)
    : 0;
  const recordedAtSim = Math.max(startedAtSim, finiteNumber(record.recordedAtSim, startedAtSim + durationSim));
  const rawExceptionType = text(record.exceptionType);
  return {
    status,
    recordedAtSim: Number(recordedAtSim.toFixed(1)),
    tonnes,
    priceAskedPerTonne: optionalRange(record.priceAskedPerTonne, 1, 10_000_000) ?? null,
    priceCounterPerTonne: optionalRange(record.priceCounterPerTonne, 1, 10_000_000) ?? null,
    priceAgreedPerTonne: optionalRange(record.priceAgreedPerTonne, 1, 10_000_000) ?? null,
    detail: cleanLegacyText(text(record.detail, `Call closed: ${status}.`)),
    exceptionId: optionalText(record.exceptionId),
    exceptionType: (EXCEPTION_TYPES as readonly string[]).includes(rawExceptionType)
      ? (rawExceptionType as ExceptionType)
      : undefined,
  };
}

function sanitizeCall(raw: unknown, index: number, farmersById: Map<string, SheetFarmer>): OrchestratedCall | null {
  if (!isRecord(raw)) return null;
  const farmerId = canonicalFarmerId(text(raw.farmerId));
  if (!farmerId) return null;
  const farmer = farmersById.get(farmerId) ?? findSeedFarmer(farmerId);
  const id = text(raw.id) || `CALL-RESTORED-${String(index + 1).padStart(3, '0')}`;
  const durationSim = positiveNumber(raw.durationSim, 120);
  const startedAtSim = Math.max(0, finiteNumber(raw.startedAtSim, 0));
  const lane = clampInt(raw.lane, index % AGENT_LANES, 0, AGENT_LANES - 1);
  const agentName = text(raw.agentName, AGENT_NAMES[lane] ?? `Agent ${lane + 1}`);
  const rawPurpose = text(raw.purpose).toLowerCase().replace(/[\s_-]+/g, '-');
  const purpose: OrchestratedCall['purpose'] =
    rawPurpose === 'gap-fill' || rawPurpose === 'gapfill' || rawPurpose === 'backup' ? 'gap fill' :
    rawPurpose === 'callback' || rawPurpose === 'retry' ? 'callback' :
    'due this week';
  const stages = sanitizeStages(raw.stages, startedAtSim, durationSim);
  const outcome = sanitizeOutcome(raw.outcome, startedAtSim, durationSim);
  const harvestDayFallback = farmer?.harvestWindow.startDay ?? 1;
  const extraction = sanitizeExtraction(raw.extraction, {
    tonnes: outcome.tonnes,
    harvestDay: outcome.tonnes > 0 ? harvestDayFallback : null,
    priceAskedPerTonne: outcome.priceAskedPerTonne,
    priceCounterPerTonne: outcome.priceCounterPerTonne,
    priceAgreedPerTonne: outcome.priceAgreedPerTonne,
    basketKg: farmer?.basketKg ?? 20,
  });
  const transcript = Array.isArray(raw.transcript)
    ? raw.transcript
        .map((line, lineIndex) => sanitizeDialogue(line, id, lineIndex))
        .filter((line): line is SundayDialogueLine => line !== null)
    : [];
  const exception = raw.exception != null ? sanitizeException(raw.exception, index, farmersById) : null;
  return {
    id,
    farmerId,
    farmerName: cleanLegacyText(text(raw.farmerName)) || farmer?.name || `Farmer ${farmerId}`,
    language: pick(raw.language, LANGUAGES, farmer?.language ?? 'Yoruba'),
    district: text(raw.district, farmer?.district ?? DISTRICTS[0].name),
    clusterName: text(raw.clusterName, farmer?.clusterName ?? clusters[0].name),
    lane,
    agentName,
    purpose,
    startedAtSim,
    durationSim,
    stages,
    transcript,
    extraction,
    outcome,
    exception: exception ?? undefined,
  };
}

function sanitizeCallList(rawCalls: unknown, farmersById: Map<string, SheetFarmer>): OrchestratedCall[] {
  if (!Array.isArray(rawCalls)) return [];
  return dedupeById(
    rawCalls
      .map((row, index) => sanitizeCall(row, index, farmersById))
      .filter((call): call is OrchestratedCall => call !== null),
  );
}

function sanitizeCalls(candidate: UnknownRecord, farmersById: Map<string, SheetFarmer>): OrchestratedCall[] {
  let rawCalls: unknown = candidate.calls;
  if ((!Array.isArray(rawCalls) || rawCalls.length === 0) && isRecord(candidate.plan) && Array.isArray(candidate.plan.calls)) {
    rawCalls = candidate.plan.calls;
  }
  return sanitizeCallList(rawCalls, farmersById);
}

function sanitizeHistory(value: unknown): WeekHistoryEntry[] {
  if (!Array.isArray(value)) return [];
  return value
    .map((raw, index): WeekHistoryEntry | null => {
      if (!isRecord(raw)) return null;
      const securedTonnes = nonNegativeNumber(raw.securedTonnes, nonNegativeNumber(raw.committedTonnes, 0));
      const committedTonnes = nonNegativeNumber(raw.committedTonnes, securedTonnes);
      const needTonnes = positiveNumber(raw.needTonnes, DEFAULT_SETTINGS.plantNeedTonnesPerWeek);
      const coverage = finiteNumber(raw.coverage, needTonnes > 0 ? committedTonnes / needTonnes : 0);
      return {
        weekOffset: Math.max(0, Math.round(finiteNumber(raw.weekOffset, index))),
        weekStartedAt: nonNegativeNumber(raw.weekStartedAt, 0),
        weekEndedAt: nonNegativeNumber(raw.weekEndedAt, 0),
        needTonnes,
        committedTonnes,
        securedTonnes,
        coverage: Math.max(0, coverage),
        verdict: cleanLegacyText(text(raw.verdict, 'Recorded week')),
        recordCount: Math.max(0, Math.round(finiteNumber(raw.recordCount, 0))),
        callCount: Math.max(0, Math.round(finiteNumber(raw.callCount, 0))),
        exceptionCount: Math.max(0, Math.round(finiteNumber(raw.exceptionCount, 0))),
      };
    })
    .filter((entry): entry is WeekHistoryEntry => entry !== null);
}

function repairRestoredPricing(
  calls: OrchestratedCall[],
  exceptions: SundayException[],
  records: SupplyRecord[],
  farmersById: Map<string, SheetFarmer>,
  settings: PlantSettings,
) {
  const target = settings.targetPricePerTonne;
  const ceiling = Math.max(target, settings.maxHaggleCeilingPerTonne);
  const round500 = (value: number) => Math.round(value / 500) * 500;
  const repairedCalls = calls.map((call) => {
    const outcome = { ...call.outcome };
    const extraction = { ...call.extraction };
    let detail = outcome.detail.replace(/₦undefined\/t/g, '').replace(/\s+/g, ' ').trim();
    if (outcome.status === 'confirmed' || outcome.status === 'partial') {
      const asked = Math.min(ceiling, extraction.priceAskedPerTonne ?? outcome.priceAskedPerTonne ?? ceiling);
      const agreed = Math.min(ceiling, Math.max(target, round500(extraction.priceAgreedPerTonne ?? outcome.priceAgreedPerTonne ?? (asked + target) / 2)));
      extraction.priceAskedPerTonne = asked;
      extraction.priceCounterPerTonne = extraction.priceCounterPerTonne ?? target;
      extraction.priceAgreedPerTonne = agreed;
      outcome.priceAskedPerTonne = asked;
      outcome.priceCounterPerTonne = outcome.priceCounterPerTonne ?? target;
      outcome.priceAgreedPerTonne = agreed;
      detail = outcome.status === 'confirmed'
        ? `Farmer confirmed ${outcome.tonnes.toFixed(2)}t at ₦${agreed.toLocaleString()}/t.`
        : detail.includes('₦') ? detail : `${detail} Agreed ₦${agreed.toLocaleString()}/t.`;
    }
    if (outcome.exceptionType === 'price-reward' && (outcome.priceAskedPerTonne ?? 0) <= ceiling) {
      const asked = round500(ceiling + 7_500);
      extraction.priceAskedPerTonne = asked;
      outcome.priceAskedPerTonne = asked;
      detail = `Farmer asked ₦${asked.toLocaleString()}/t, above the ₦${ceiling.toLocaleString()}/t ceiling; escalated without confirming supply.`;
    }
    if (outcome.status === 'conflict') {
      const farmer = farmersById.get(call.farmerId) ?? findSeedFarmer(call.farmerId);
      const expected = farmer?.expectedYieldTonnes ?? extraction.tonnes ?? 0;
      if (expected > 0 && (extraction.tonnes == null || Math.abs(extraction.tonnes - expected) < 0.005)) {
        extraction.tonnes = Number((expected * 0.85).toFixed(2));
      }
      if (expected > 0 && extraction.tonnes != null) {
        detail = `Conflicting quantity read-back: sheet ${expected.toFixed(2)}t versus call ${extraction.tonnes.toFixed(2)}t; excluded until a human approves.`;
      }
    }
    outcome.detail = detail;
    const exception = call.exception ? { ...call.exception } : undefined;
    return { ...call, outcome, extraction, exception };
  });
  repairedCalls.forEach((call) => { call.transcript = buildPeepTranscript(call); });
  const callByFarmer = new Map(repairedCalls.map((call) => [call.farmerId, call]));
  const repairException = (item: SundayException): SundayException => {
    const call = callByFarmer.get(item.farmerId);
    const farmer = farmersById.get(item.farmerId) ?? findSeedFarmer(item.farmerId);
    if (item.type === 'price-reward') {
      // A genuine above-ceiling ask already on the exception wins; only
      // repair from the call when the stored ask is missing or inconsistent.
      if ((item.priceAskedPerTonne ?? 0) > ceiling) {
        return { ...item, priceCeilingPerTonne: ceiling };
      }
      const asked = Math.max(ceiling + 500, call?.outcome.priceAskedPerTonne ?? ceiling + 7_500);
      return {
        ...item,
        priceAskedPerTonne: asked,
        priceCeilingPerTonne: ceiling,
        issue: `Price above ceiling: farmer asked ₦${asked.toLocaleString()}/t, ceiling is ₦${ceiling.toLocaleString()}/t`,
        detail: call?.outcome.detail ?? item.detail,
      };
    }
    if (item.type === 'conflict' && farmer) {
      const expected = farmer.expectedYieldTonnes;
      let readBack = call?.extraction.tonnes ?? item.tonnesAtStake;
      if (!readBack || Math.abs(readBack - expected) < 0.005) readBack = Number((expected * 0.85).toFixed(2));
      return {
        ...item,
        tonnesAtStake: Math.min(expected, readBack),
        issue: `Conflicting quantity: sheet expected ${expected.toFixed(2)}t versus call read-back ${readBack.toFixed(2)}t`,
        detail: call?.outcome.detail ?? item.detail,
      };
    }
    return item;
  };
  const repairedExceptions = exceptions.map(repairException);
  const exceptionById = new Map(repairedExceptions.map((item) => [item.id, item]));
  const callsWithExceptions = repairedCalls.map((call) => call.exception
    ? { ...call, exception: exceptionById.get(call.exception.id) ?? repairException(call.exception) }
    : call);
  const repairedRecords = records.map((record) => {
    if ((record.status === 'confirmed' || record.status === 'partial') && record.priceAgreedPerTonne == null) {
      const call = callByFarmer.get(record.farmerId);
      return { ...record, priceAgreedPerTonne: call?.outcome.priceAgreedPerTonne ?? target };
    }
    return record;
  });
  return { calls: callsWithExceptions, exceptions: repairedExceptions, records: repairedRecords };
}

export function normalizeState(raw: unknown): PersistedState | null {
  if (!isRecord(raw)) return null;
  const candidate = raw;
  const hasRecognizableState =
    'farmers' in candidate ||
    'records' in candidate ||
    'rewards' in candidate ||
    'exceptions' in candidate ||
    'calls' in candidate ||
    'plan' in candidate ||
    'settings' in candidate ||
    'processedCallIds' in candidate ||
    'processedEventIds' in candidate;
  if (!hasRecognizableState) return null;

  const fromVersion = typeof candidate.version === 'number' && Number.isFinite(candidate.version)
    ? candidate.version
    : 1;
  const farmers = sanitizeFarmers(candidate.farmers);
  const farmersById = new Map(farmers.map((farmer) => [farmer.id, farmer]));
  const settingsInputEarly = isRecord(candidate.settings) ? (candidate.settings as Partial<PlantSettings>) : undefined;
  const settingsEarly = migratePersistedSettings(normalizeSettings(settingsInputEarly), fromVersion);
  const repaired = repairRestoredPricing(
    sanitizeCalls(candidate, farmersById),
    sanitizeExceptions(candidate.exceptions, farmersById),
    sanitizeRecords(candidate.records, farmersById),
    farmersById,
    settingsEarly,
  );
  const repairedBackground = repairRestoredPricing(
    sanitizeCallList(candidate.backgroundCalls, farmersById),
    sanitizeExceptions(candidate.backgroundExceptions, farmersById),
    sanitizeRecords(candidate.backgroundRecords, farmersById),
    farmersById,
    settingsEarly,
  );
  const records = repaired.records;
  const rewards = sanitizeRewards(candidate.rewards);
  const exceptions = repaired.exceptions;
  const calls = repaired.calls;
  const backgroundRecords = repairedBackground.records;
  const backgroundExceptions = repairedBackground.exceptions;
  const backgroundCalls = repairedBackground.calls;
  const processedSource = Array.isArray(candidate.processedCallIds)
    ? candidate.processedCallIds
    : Array.isArray(candidate.processedEventIds)
      ? candidate.processedEventIds
      : [];
  const processedCallIds = processedSource.filter((id): id is string => typeof id === 'string');
  const campaignState = text(candidate.campaignState);
  const running = typeof candidate.running === 'boolean'
    ? candidate.running
    : campaignState === 'running' || campaignState === 'planning';
  const paused = candidate.paused === true;
  const settingsInput = isRecord(candidate.settings) ? (candidate.settings as Partial<PlantSettings>) : undefined;
  const settings = migratePersistedSettings(normalizeSettings(settingsInput), fromVersion);
  const savedAt = finiteNumber(candidate.savedAt, Date.now());
  const rawWeekStartedAt = optionalNumber(candidate.weekStartedAt);
  const weekStartedAt = rawWeekStartedAt != null && rawWeekStartedAt > 0 ? rawWeekStartedAt : savedAt;
  const backgroundPrepared = typeof candidate.backgroundPrepared === 'boolean'
    ? candidate.backgroundPrepared
    : backgroundCalls.length > 0 || backgroundRecords.length > 0;

  return {
    version: CURRENT_STATE_VERSION,
    settings,
    farmers,
    records,
    rewards,
    exceptions,
    calls,
    simTime: Math.max(0, finiteNumber(candidate.simTime, 0)),
    processedCallIds,
    running,
    paused,
    savedAt,
    visitorId: optionalText(candidate.visitorId),
    campaignWeekOffset: Math.max(0, Math.round(finiteNumber(candidate.campaignWeekOffset, 0))),
    weekStartedAt,
    backgroundCalls,
    backgroundRecords,
    backgroundExceptions,
    backgroundSimTime: nonNegativeNumber(candidate.backgroundSimTime, 0),
    backgroundPrepared,
    history: sanitizeHistory(candidate.history),
  };
}

function supabaseHeaders(config: { url: string; key: string }, extra: Record<string, string> = {}) {
  return { apikey: config.key, Authorization: `Bearer ${config.key}`, Accept: 'application/json', ...extra };
}

function supabaseStatus(detailSuffix = 'REST'): StorageStatus {
  return {
    mode: 'supabase',
    label: 'Workspace saved',
    detail: detailSuffix === 'cleared' ? 'Workspace reset' : 'Saved to your workspace',
    fallback: false,
  };
}

const localFallbackStatus = (): StorageStatus => ({
  mode: 'localStorage',
  label: 'Workspace saved',
  detail: 'Saved in this browser',
  fallback: true,
});

export async function loadPersistedState(): Promise<{ state: PersistedState | null; status: StorageStatus }> {
  const config = readSupabaseConfig();
  if (!config) return { state: readLocal(), status: configuredStorageStatus() };
  try {
    const response = await fetch(
      `${config.url}/rest/v1/${TABLE}?id=eq.${encodeURIComponent(visitorRowId())}&select=state,updated_at`,
      { headers: supabaseHeaders(config), cache: 'no-store' },
    );
    if (!response.ok) throw new Error(`supabase ${response.status}`);
    const rows = (await response.json()) as Array<{ state?: unknown }>;
    const remote = normalizeState(rows?.[0]?.state);
    return { state: remote ?? readLocal(), status: remote ? supabaseStatus() : localFallbackStatus() };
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
        body: JSON.stringify({ id: visitorRowId(), state: { ...state, visitorId: getVisitorId() }, updated_at: new Date(state.savedAt).toISOString() }),
        signal,
      });
      if (!response.ok) throw new Error(`supabase ${response.status}`);
      return supabaseStatus();
    } catch {
      if (signal?.aborted) return { mode: 'supabase', label: 'Workspace saved', detail: 'Save cancelled', fallback: false };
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
    const response = await fetch(`${config.url}/rest/v1/${TABLE}?id=eq.${encodeURIComponent(visitorRowId())}`, {
      method: 'DELETE',
      headers: supabaseHeaders(config, { Prefer: 'return=minimal' }),
    });
    if (!response.ok) throw new Error(`supabase ${response.status}`);
    return supabaseStatus('cleared');
  } catch {
    return { mode: 'localStorage', label: 'Workspace saved', detail: 'Server clear failed; browser workspace cleared.', fallback: true };
  }
}

export const STORAGE_DEFAULT_SETTINGS = DEFAULT_SETTINGS;
