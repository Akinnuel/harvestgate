import {
  CURRENT_DATE,
  DISTRICT_DEMAND_SHARE,
  DISTRICTS,
  SLOT_CAPACITY_TRUCKS,
  TRUCK_CAPACITY_TONNES,
  addIsoDays,
  farmers,
  riskScore,
  rollHarvestDate,
} from './data';
import type {
  ExceptionTask,
  Language,
  OrchestratedCall,
  PersistedState,
  PlantSettings,
  RecordStatus,
  SheetFarmer,
  SundayCallOutcome,
  SundayCallStatus,
  SundayDialogueLine,
  SundayException,
  SupplyRecord,
  Truckload,
  WeekHistoryEntry,
} from './types';

export const DEFAULT_SETTINGS: PlantSettings = {
  crop: 'Tomato',
  plantNeedTonnesPerWeek: 28,
  targetPricePerTonne: 145_000,
  maxHaggleCeilingPerTonne: 165_000,
  loyaltyRewardNaira: 2_500,
  gateStartHour: 6,
  gateEndHour: 16,
};

export const CAMPAIGN_WEEK = { startDay: 1, endDay: 7 };
export const SUNDAY_ACCELERATION = 5;
export const BACKGROUND_ACCELERATION = 1;
export const BACKGROUND_CALL_SPACING_SECONDS = 6 * 60 * 60;
export const WEEK_DURATION_MS = 7 * 24 * 60 * 60 * 1000;
export const FRESH_START_FRACTION = 0.45;
export const AUTO_START_COVERAGE_THRESHOLD = 0.85;
export const SATIABLE_COVERAGE_THRESHOLD = 0.95;
export const BACKUP_HARVEST_WINDOW_START_DAY = 8;
export const BACKUP_HARVEST_WINDOW_END_DAY = 14;
export const AGENT_LANES = 4;
export const AGENT_NAMES = ['Agent Amara', 'Agent Sadiq', 'Agent Tunde', 'Agent Ngozi'];

export function normalizeSettings(input: Partial<PlantSettings> | null | undefined): PlantSettings {
  const number = (value: unknown, fallback: number, min: number, max: number) =>
    typeof value === 'number' && Number.isFinite(value) ? Math.min(max, Math.max(min, value)) : fallback;
  const start = Math.round(number(input?.gateStartHour, DEFAULT_SETTINGS.gateStartHour, 0, 23));
  const end = Math.round(number(input?.gateEndHour, DEFAULT_SETTINGS.gateEndHour, 0, 23));
  return {
    crop: typeof input?.crop === 'string' && input.crop.trim() ? input.crop.trim().slice(0, 40) : DEFAULT_SETTINGS.crop,
    plantNeedTonnesPerWeek: number(input?.plantNeedTonnesPerWeek, DEFAULT_SETTINGS.plantNeedTonnesPerWeek, 1, 100_000),
    targetPricePerTonne: number(input?.targetPricePerTonne, DEFAULT_SETTINGS.targetPricePerTonne, 1, 10_000_000),
    maxHaggleCeilingPerTonne: number(input?.maxHaggleCeilingPerTonne, DEFAULT_SETTINGS.maxHaggleCeilingPerTonne, 1, 10_000_000),
    loyaltyRewardNaira: number(input?.loyaltyRewardNaira, DEFAULT_SETTINGS.loyaltyRewardNaira, 0, 1_000_000),
    gateStartHour: start,
    gateEndHour: end > start ? end : Math.min(23, start + 1),
  };
}

function mulberry32(seed: number) {
  let a = seed;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function roundTo(value: number, step: number) {
  return Math.round(value / step) * step;
}

export function maskPhone(phone: unknown) {
  if (typeof phone !== 'string') return '••••';
  const digits = phone.replace(/\D/g, '');
  if (digits.length < 7) return '••••';
  return `${digits.slice(0, 4)} •••• ${digits.slice(-3)}`;
}

export function farmerSheetStatus(
  farmer: SheetFarmer,
  record: SupplyRecord | undefined,
  currentDate = CURRENT_DATE,
): string {
  const harvestDate = typeof farmer?.harvestDate === 'string' ? farmer.harvestDate : '';
  const past = harvestDate !== '' && harvestDate < currentDate;
  if (record) {
    if (past && (record.status === 'confirmed' || record.status === 'partial')) return 'supplied cycle complete';
    return typeof record.status === 'string' && record.status ? record.status : 'needs_review';
  }
  if (past) return 'next cycle';
  const effectiveDate = rollHarvestDate(farmer?.harvestDate, currentDate);
  if (effectiveDate <= addIsoDays(currentDate, 7)) return 'queued';
  return 'not due';
}

export function dueThisWeek(list: SheetFarmer[]) {
  if (!Array.isArray(list)) return [];
  return list.filter((farmer) => {
    const startDay = Number(farmer?.harvestWindow?.startDay);
    return Number.isFinite(startDay) && startDay >= CAMPAIGN_WEEK.startDay && startDay <= CAMPAIGN_WEEK.endDay;
  });
}

function countedConfirmed(records: SupplyRecord[]) {
  if (!Array.isArray(records)) return [];
  return records.filter(
    (record) =>
      record != null &&
      (record.status === 'confirmed' || record.status === 'partial') &&
      record.countsTowardVerdict !== false,
  );
}

function safeTonnes(record: SupplyRecord) {
  return typeof record?.tonnes === 'number' && Number.isFinite(record.tonnes) ? record.tonnes : 0;
}

export interface SettingsVerdict {
  needTonnes: number;
  committedTonnes: number;
  coverage: number;
  gapTonnes: number;
  verdict: 'Supply secured' | 'Nearly there' | 'At risk' | 'Not enough';
  autoTrigger: boolean;
}

function verdictForCommitted(committed: number, settings: PlantSettings): SettingsVerdict {
  const needTonnes = Math.max(1, settings.plantNeedTonnesPerWeek);
  const committedTonnes = Number(committed.toFixed(2));
  // Keep actual coverage (bar widths cap at 100%) and a signed gap: positive = deficit, negative = surplus.
  const coverage = committedTonnes / needTonnes;
  const gapTonnes = Number((needTonnes - committedTonnes).toFixed(2));
  const verdict = coverage >= 0.98 ? 'Supply secured' : coverage >= 0.9 ? 'Nearly there' : coverage >= 0.75 ? 'At risk' : 'Not enough';
  return { needTonnes, committedTonnes, coverage, gapTonnes, verdict, autoTrigger: coverage < AUTO_START_COVERAGE_THRESHOLD };
}

export function settingsVerdict(records: SupplyRecord[], settings: PlantSettings): SettingsVerdict {
  return verdictForCommitted(countedConfirmed(records).reduce((sum, record) => sum + safeTonnes(record), 0), settings);
}

export interface SettingsDistrictRow {
  district: string;
  demand: number;
  committed: number;
  fill: number;
  // Signed gap = demand - committed. Positive is a deficit; negative is a surplus.
  gap: number;
}

export function settingsDistrictRows(records: SupplyRecord[], settings: PlantSettings): SettingsDistrictRow[] {
  const confirmed = countedConfirmed(records);
  return DISTRICTS.map((district) => {
    const demand = settings.plantNeedTonnesPerWeek * DISTRICT_DEMAND_SHARE[district.name];
    const committed = confirmed
      .filter((record) => record.district === district.name)
      .reduce((sum, record) => sum + safeTonnes(record), 0);
    return {
      district: district.name,
      demand,
      committed,
      fill: demand > 0 ? committed / demand : 0,
      gap: demand - committed,
    };
  }).sort((a, b) => b.gap - a.gap || a.district.localeCompare(b.district));
}

const GREETING_LINES: Record<Language, string> = {
  Yoruba: 'E káàsàn, e kú iṣẹ́. Mo ń pè láti ilé-iṣẹ́ tomato.',
  Hausa: 'Sannu, barka da aiki. Ina kira daga masana\'antar tomato.',
  Igbo: 'Ndewo, daalu maka ọrụ gị. A na m akpọ site n\'ụlọ ọrụ tomato.',
  Pidgin: 'Good morning sir, sorry for disturbance. I dey call from tomato factory.',
};

const CLOSE_LINES: Record<Language, string> = {
  Yoruba: 'E ṣéun, kí ọlọ́run dá àṣẹ yín.',
  Hausa: 'Na gode, Allah ya sauke wahala.',
  Igbo: 'Daalu, Chineke gọzie gị.',
  Pidgin: 'Thank you sir, God bless you.',
};

function money(value: number | null | undefined) {
  return value == null ? null : `₦${value.toLocaleString('en-NG')}`;
}

function quantityLines(call: OrchestratedCall) {
  const { baskets, basketKg, tonnes } = call.extraction;
  if (baskets == null || basketKg == null || tonnes == null) {
    const local: Record<Language, string> = {
      Yoruba: 'Mi ò tíì lè jẹ́rìí iye tomato náà.',
      Hausa: 'Ban iya tabbatar da yawan tomato ba tukuna.',
      Igbo: 'Enweghị m ike ikwenye oke tomato ugbu a.',
      Pidgin: 'I never fit confirm the tomato quantity yet.',
    };
    return { local: local[call.language], english: 'I cannot confirm the tomato quantity yet.' };
  }
  const tonnesText = tonnes.toFixed(2);
  const local: Record<Language, string> = {
    Yoruba: `Mo ní bàtà tomato ${baskets}, ọ̀kọ̀kan jẹ́ ${basketKg}kg. Gbogbo rẹ̀ jẹ́ ${tonnesText}t.`,
    Hausa: `Ina da kwandon tomato ${baskets}, kowanne ${basketKg}kg ne. Jimilla ${tonnesText}t ne.`,
    Igbo: `Enwere m nkata tomato ${baskets}, nke ọ bụla bụ ${basketKg}kg. Ngụkọta ya bụ ${tonnesText}t.`,
    Pidgin: `I get ${baskets} basket of tomato, one basket na ${basketKg}kg. Total na ${tonnesText}t.`,
  };
  return {
    local: local[call.language],
    english: `I have ${baskets} baskets of tomato and each basket weighs ${basketKg}kg. That is ${tonnesText}t in total.`,
  };
}

function priceLines(call: OrchestratedCall, kind: 'asked' | 'counter' | 'agreed') {
  const value = kind === 'asked'
    ? call.extraction.priceAskedPerTonne
    : kind === 'counter'
      ? call.extraction.priceCounterPerTonne
      : call.extraction.priceAgreedPerTonne;
  const amount = money(value);
  if (!amount) {
    const local: Record<Language, string> = {
      Yoruba: 'A ò tíì fọwọ́ sí owó náà.',
      Hausa: 'Ba mu cimma matsaya kan farashin ba tukuna.',
      Igbo: 'Anyị ekwenyebeghị ọnụ ahịa ahụ.',
      Pidgin: 'We never agree price yet.',
    };
    return { local: local[call.language], english: 'We have not agreed a price yet.' };
  }
  if (kind === 'asked') {
    const local: Record<Language, string> = {
      Yoruba: `Jọ̀wọ́, mo fẹ́ ${amount} fún tonne kan.`,
      Hausa: `Don Allah, ina son ${amount} a kowace ton.`,
      Igbo: `Biko, achọrọ m ${amount} kwa tonne.`,
      Pidgin: `Abeg, na ${amount} per tonne I want collect.`,
    };
    return { local: local[call.language], english: `Please, I need ${amount} per tonne.` };
  }
  if (kind === 'counter') {
    const local: Record<Language, string> = {
      Yoruba: `A lè san ${amount} fún tonne kan.`,
      Hausa: `Za mu iya biyan ${amount} a kowace ton.`,
      Igbo: `Anyị nwere ike ịkwụ ${amount} kwa tonne.`,
      Pidgin: `We fit pay ${amount} per tonne.`,
    };
    return { local: local[call.language], english: `We can pay ${amount} per tonne.` };
  }
  const local: Record<Language, string> = {
    Yoruba: `Ó dára, mo gbà ${amount} fún tonne kan.`,
    Hausa: `To, na yarda da ${amount} a kowace ton.`,
    Igbo: `Ọ dị mma, ekwere m ${amount} kwa tonne.`,
    Pidgin: `Okay, I agree ${amount} per tonne.`,
  };
  return { local: local[call.language], english: `Okay, I agree at ${amount} per tonne.` };
}

function refusalLines(call: OrchestratedCall) {
  const amount = money(call.extraction.priceAskedPerTonne);
  const local: Record<Language, string> = {
    Yoruba: amount ? `Mi ò lè gbà lábẹ́ ${amount} fún tonne kan.` : 'Mi ò lè gbà owó yẹn.',
    Hausa: amount ? `Ba zan iya yarda ƙasa da ${amount} a kowace ton ba.` : 'Ba zan iya yarda da wannan farashin ba.',
    Igbo: amount ? `Enweghị m ike ikweta n\'okpuru ${amount} kwa tonne.` : 'Enweghị m ike ikweta ọnụ ahịa ahụ.',
    Pidgin: amount ? `I no fit agree below ${amount} per tonne.` : 'I no fit agree that price.',
  };
  return {
    local: local[call.language],
    english: amount ? `I cannot agree below ${amount} per tonne.` : 'I cannot agree to that price.',
  };
}

function dayGateLines(call: OrchestratedCall) {
  const { harvestDay, gateSlotHour } = call.extraction;
  if (harvestDay == null) {
    const local: Record<Language, string> = {
      Yoruba: 'A ò tíì yan ọjọ́ ìkórè tàbí àsìkò gate.',
      Hausa: 'Ba mu zaɓi ranar girbi ko lokacin gate ba tukuna.',
      Igbo: 'Anyị ahọpụtabeghị ụbọchị owuwe ihe ubi ma ọ bụ oge gate.',
      Pidgin: 'We never choose harvest day or gate time yet.',
    };
    return { local: local[call.language], english: 'We have not assigned a harvest day or gate slot yet.' };
  }
  const gate = gateSlotHour == null ? null : `${String(gateSlotHour).padStart(2, '0')}:00`;
  const local: Record<Language, string> = {
    Yoruba: gate ? `Ọjọ́ ìkórè ni D+${harvestDay}, àsìkò gate ni ${gate}.` : `Ọjọ́ ìkórè ni D+${harvestDay}; a ò tíì yan àsìkò gate.`,
    Hausa: gate ? `Ranar girbi D+${harvestDay} ce, lokacin gate ${gate} ne.` : `Ranar girbi D+${harvestDay} ce; ba mu zaɓi lokacin gate ba tukuna.`,
    Igbo: gate ? `Ụbọchị owuwe ihe ubi bụ D+${harvestDay}, oge gate bụ ${gate}.` : `Ụbọchị owuwe ihe ubi bụ D+${harvestDay}; anyị ahọpụtabeghị oge gate.`,
    Pidgin: gate ? `Harvest day na D+${harvestDay}, gate time na ${gate}.` : `Harvest day na D+${harvestDay}; we never choose gate time yet.`,
  };
  return {
    local: local[call.language],
    english: gate
      ? `Harvest day is D+${harvestDay} and the gate slot is ${gate}.`
      : `Harvest day is D+${harvestDay}; no gate slot has been assigned yet.`,
  };
}

/**
 * Single source of truth for Peep dialogue. Every numeric line is generated
 * from the selected call's extraction, so transcript, translation, audio text
 * and extraction chips cannot drift apart.
 */
export function buildPeepTranscript(call: OrchestratedCall): SundayDialogueLine[] {
  const stageAt = (index: number, fraction: number) => {
    const atSim = call.stages?.[index]?.atSim;
    return Number.isFinite(atSim) ? atSim : Number((call.startedAtSim + call.durationSim * fraction).toFixed(1));
  };
  const line = (
    key: string,
    speaker: 'agent' | 'farmer',
    atSim: number,
    text: { local: string; english: string },
    haggleRound?: number,
  ): SundayDialogueLine => ({
    id: `${call.id}-${key}-${speaker}`,
    speaker,
    atSim: Number(atSim.toFixed(1)),
    local: text.local,
    english: text.english,
    haggleRound,
  });
  const greeting = line('greeting', 'agent', stageAt(1, 0.07), {
    local: GREETING_LINES[call.language],
    english: 'Good afternoon; greetings on your work. I am calling from the tomato plant.',
  });
  const close = line('close', 'agent', stageAt(5, 0.87), {
    local: CLOSE_LINES[call.language],
    english: 'Thank you; may God reward your work.',
  });
  if (call.outcome.status === 'unreachable') {
    const local: Record<Language, string> = {
      Yoruba: 'Kò sí ìdáhùn; a máa tún pè.',
      Hausa: 'Ba a amsa ba; za mu sake kira.',
      Igbo: 'Ọ dịghị nzaghachi; anyị ga-akpọ ọzọ.',
      Pidgin: 'Nobody answer; we go call again.',
    };
    return [
      greeting,
      line('no-answer', 'agent', stageAt(2, 0.2), {
        local: local[call.language],
        english: 'No answer; we will call again.',
      }),
      close,
    ];
  }
  const quantity = quantityLines(call);
  const asked = priceLines(call, 'asked');
  const counter = priceLines(call, 'counter');
  const settle = call.extraction.priceAgreedPerTonne == null ? refusalLines(call) : priceLines(call, 'agreed');
  return [
    greeting,
    line('quantity', 'farmer', stageAt(2, 0.2), quantity),
    line('haggle', 'farmer', stageAt(3, 0.4), asked, 1),
    line('counter', 'agent', stageAt(3, 0.4) + call.durationSim * 0.1, counter, 2),
    line('settle', 'farmer', stageAt(3, 0.4) + call.durationSim * 0.18, settle, 3),
    line('dayGate', 'agent', stageAt(4, 0.68), dayGateLines(call)),
    close,
  ];
}

function stageDefs(startedAtSim: number, durationSim: number) {
  const at = (fraction: number) => Number((startedAtSim + durationSim * fraction).toFixed(1));
  return [
    { id: 'ringing' as const, label: 'Ringing', atSim: at(0) },
    { id: 'greeting' as const, label: 'Greeting', atSim: at(0.07) },
    { id: 'quantity' as const, label: 'Quantity / baskets', atSim: at(0.2) },
    { id: 'haggle' as const, label: 'Price haggle', atSim: at(0.4) },
    { id: 'day-gate' as const, label: 'Harvest day / gate', atSim: at(0.68) },
    { id: 'close' as const, label: 'Close + write-back', atSim: at(0.87) },
  ];
}

const OUTCOME_PATTERN: Array<OrchestratedCall['outcome']['status']> = [
  'confirmed', 'escalated', 'partial', 'unreachable', 'confirmed', 'declined',
  'confirmed', 'conflict', 'confirmed', 'escalated', 'partial', 'confirmed',
  'confirmed', 'callback', 'confirmed', 'escalated', 'partial', 'unreachable',
  'confirmed', 'conflict',
];

function exceptionForCall(call: OrchestratedCall, farmer: SheetFarmer, settings: PlantSettings): SundayException | null {
  const type = call.outcome.exceptionType;
  if (!type) return null;
  const base: Omit<SundayException, 'status'> = {
    id: `EX-${call.id}`,
    type,
    farmerId: farmer.id,
    farmerName: farmer.name,
    district: farmer.district,
    clusterName: farmer.clusterName,
    issue: '',
    detail: call.outcome.detail,
    tonnesAtStake: type === 'conflict'
      ? Math.min(farmer.expectedYieldTonnes, call.extraction.tonnes ?? farmer.expectedYieldTonnes)
      : Number(call.outcome.tonnes.toFixed(2)) || farmer.expectedYieldTonnes,
    recommendation: '',
    rewardAmount: type === 'price-reward' || type === 'side-selling' ? settings.loyaltyRewardNaira : undefined,
    harvestDay: farmer.harvestWindow.startDay,
    priceAskedPerTonne: call.outcome.priceAskedPerTonne ?? undefined,
    priceCeilingPerTonne: settings.maxHaggleCeilingPerTonne,
  };
  if (type === 'price-reward') {
    base.issue = `Price above ceiling: farmer asked ₦${(call.outcome.priceAskedPerTonne ?? 0).toLocaleString()}/t, ceiling is ₦${settings.maxHaggleCeilingPerTonne.toLocaleString()}/t`;
    base.recommendation = 'Approve the higher price if the plant can absorb it, or dismiss and leave the tonnes excluded.';
  } else if (type === 'conflict') {
    const readBack = call.extraction.tonnes ?? Number((farmer.expectedYieldTonnes * 0.85).toFixed(2));
    base.issue = `Conflicting quantity: sheet expected ${farmer.expectedYieldTonnes.toFixed(2)}t versus call read-back ${readBack.toFixed(2)}t`;
    base.recommendation = 'Approve the conservative read-back or dismiss until the aggregator reweighs.';
  } else if (type === 'side-selling') {
    base.issue = 'Side-selling: farmer says another buyer offered a higher price';
    base.recommendation = `Approve early collection + ₦${settings.loyaltyRewardNaira.toLocaleString()} loyalty reward, or dismiss.`;
  } else if (type === 'transport') {
    base.issue = 'Transport support needed before the confirmed quantity can reach the gate';
    base.recommendation = 'Approve transport support and count the load, or dismiss and exclude it.';
  } else {
    base.issue = 'Unreachable after the dial attempts';
    base.recommendation = 'Approve aggregator follow-up, or dismiss and leave no supply confirmed.';
  }
  return { ...base, status: 'pending' };
}

interface CallPlanState {
  nextIndex: number;
  laneEnds: number[];
}

interface BuildCallOptions {
  purpose: OrchestratedCall['purpose'];
  minStartAtSim?: number;
  pullForwardDay?: number;
  idPrefix?: string;
}

export interface OrchestrateCallsOptions {
  startIndex?: number;
  laneEnds?: number[];
  purpose?: OrchestratedCall['purpose'];
  minStartAtSim?: number;
  pullForwardDay?: number;
  idPrefix?: string;
}

export interface PlanCampaignOptions {
  startIndex?: number;
  idPrefix?: string;
}

export interface PlannedCampaign {
  calls: OrchestratedCall[];
  exceptions: SundayException[];
  primaryCalls: OrchestratedCall[];
  backupCalls: OrchestratedCall[];
  projectedVerdict: SettingsVerdict;
}

function buildCall(
  farmer: SheetFarmer,
  settings: PlantSettings,
  state: CallPlanState,
  options: BuildCallOptions,
): { call: OrchestratedCall; exception: SundayException | null } {
  const index = state.nextIndex;
  state.nextIndex += 1;
  const lane = index % AGENT_LANES;
  const random = mulberry32(90210 + farmer.harvestWindow.startDay * 7919 + index * 31);
  const durationSim = 90 + Math.floor(random() * 151);
  const laneStart = lane * 8 + Math.floor(random() * 5);
  const startedAtSim = Math.max(options.minStartAtSim ?? 0, state.laneEnds[lane] + 4, laneStart);
  state.laneEnds[lane] = startedAtSim + durationSim;
  const outcomeStatus = OUTCOME_PATTERN[index % OUTCOME_PATTERN.length];
  const target = roundTo(settings.targetPricePerTonne, 500);
  const ceiling = Math.max(target, roundTo(settings.maxHaggleCeilingPerTonne, 500));
  const exceptionType: ExceptionTask['type'] | undefined =
    outcomeStatus === 'escalated'
      ? (index % 10 === 9 ? 'transport' : 'price-reward')
      : outcomeStatus === 'conflict'
        ? 'conflict'
        : outcomeStatus === 'declined'
          ? 'side-selling'
          : outcomeStatus === 'unreachable'
            ? 'unreachable'
            : undefined;
  const agreeable = outcomeStatus === 'confirmed' || outcomeStatus === 'partial' || exceptionType === 'transport';
  // Price logic must agree with outcome: confirmed/partial/transport settle at or below ceiling;
  // a price exception is only raised when the ask is genuinely above ceiling.
  const asked = exceptionType === 'price-reward'
    ? roundTo(ceiling + 5_000 + random() * 15_000, 500)
    : agreeable
      ? Math.min(ceiling, roundTo(target * (1.03 + random() * Math.max(0.01, ceiling / target - 1.03)), 500))
      : roundTo(target * (1.05 + random() * 0.25), 500);
  const agreed = agreeable ? Math.min(ceiling, Math.max(target, roundTo((asked + target) / 2, 500))) : null;
  const conflictReadBackTonnes = Number((farmer.expectedYieldTonnes * (index % 2 === 0 ? 0.82 : 1.18)).toFixed(2));
  const tonnes =
    outcomeStatus === 'confirmed' ? farmer.expectedYieldTonnes :
    outcomeStatus === 'partial' ? Number((farmer.expectedYieldTonnes * (0.45 + random() * 0.35)).toFixed(2)) : 0;
  const extractionTonnes = tonnes > 0 ? tonnes : outcomeStatus === 'conflict' ? conflictReadBackTonnes : null;
  const gateHours = Math.max(1, settings.gateEndHour - settings.gateStartHour);
  const gateSlotHour = settings.gateStartHour + (index % Math.min(gateHours, 8));
  const stages = stageDefs(startedAtSim, durationSim);
  const callId = `${options.idPrefix ?? 'CALL-'}${String(index + 1).padStart(3, '0')}`;
  const baskets = extractionTonnes ? Math.round((extractionTonnes * 1000) / farmer.basketKg) : null;
  const isGapFill = options.purpose === 'gap fill';
  const pullForwardDay = options.pullForwardDay ?? CAMPAIGN_WEEK.endDay;
  const harvestDay = isGapFill ? pullForwardDay : farmer.harvestWindow.startDay;
  const gapFillNote = isGapFill
    ? (outcomeStatus === 'confirmed' || outcomeStatus === 'partial'
      ? ` Harvest pulled forward from D+${farmer.harvestWindow.startDay} to D+${pullForwardDay}.`
      : ` Gap-fill attempt for early harvest from D+${farmer.harvestWindow.startDay} to D+${pullForwardDay}.`)
    : '';
  const call: OrchestratedCall = {
    id: callId,
    farmerId: farmer.id,
    farmerName: farmer.name,
    language: farmer.language,
    district: farmer.district,
    clusterName: farmer.clusterName,
    lane,
    agentName: AGENT_NAMES[lane],
    purpose: options.purpose,
    startedAtSim,
    durationSim,
    stages,
    transcript: [],
    extraction: {
      baskets,
      basketKg: baskets ? farmer.basketKg : null,
      tonnes: extractionTonnes,
      harvestDay: extractionTonnes ? harvestDay : null,
      gateSlotHour: tonnes > 0 ? gateSlotHour : null,
      priceAskedPerTonne: asked,
      priceCounterPerTonne: target,
      priceAgreedPerTonne: agreed,
      haggleRounds: 3,
    },
    outcome: {
      status: outcomeStatus,
      recordedAtSim: Number((startedAtSim + durationSim).toFixed(1)),
      tonnes,
      priceAskedPerTonne: asked,
      priceCounterPerTonne: target,
      priceAgreedPerTonne: agreed,
      detail:
        outcomeStatus === 'confirmed' ? `Farmer confirmed ${tonnes.toFixed(2)}t at ₦${agreed?.toLocaleString()}/t.${gapFillNote}` :
        outcomeStatus === 'partial' ? `Farmer confirmed only ${tonnes.toFixed(2)}t of ${farmer.expectedYieldTonnes.toFixed(2)}t expected.${gapFillNote}` :
        outcomeStatus === 'escalated' ? (exceptionType === 'transport' ? `Quantity agreed, but transport support is needed.${gapFillNote}` : `Farmer asked above the ₦${ceiling.toLocaleString()}/t ceiling; escalated without confirming supply.${gapFillNote}`) :
        outcomeStatus === 'unreachable' ? `No answer after the dial attempts; no quantity guessed.${gapFillNote}` :
        outcomeStatus === 'declined' ? `Farmer declined because a side-seller offered more; no tonnes confirmed.${gapFillNote}` :
        outcomeStatus === 'callback' ? `Farmer requested a callback; no quantity confirmed yet.${gapFillNote}` :
        `Conflicting quantity read-back: sheet ${farmer.expectedYieldTonnes.toFixed(2)}t versus call ${conflictReadBackTonnes.toFixed(2)}t; excluded until a human approves.${gapFillNote}`,
      exceptionType,
    },
  };
  call.transcript = buildPeepTranscript(call);
  const exception = exceptionForCall(call, farmer, settings);
  if (exception) call.exception = exception;
  return { call, exception };
}

function orchestrateBatch(
  queue: SheetFarmer[],
  settings: PlantSettings,
  state: CallPlanState,
  options: BuildCallOptions,
): { calls: OrchestratedCall[]; exceptions: SundayException[] } {
  const calls: OrchestratedCall[] = [];
  const exceptions: SundayException[] = [];
  queue.forEach((farmer) => {
    const { call, exception } = buildCall(farmer, settings, state, options);
    if (exception) exceptions.push(exception);
    calls.push(call);
  });
  return { calls, exceptions };
}

export function orchestrateCalls(
  queue: SheetFarmer[],
  settings: PlantSettings,
  options?: OrchestrateCallsOptions,
): { calls: OrchestratedCall[]; exceptions: SundayException[] } {
  const state: CallPlanState = {
    nextIndex: options?.startIndex ?? 0,
    laneEnds: options?.laneEnds ?? Array.from({ length: AGENT_LANES }, () => 0),
  };
  return orchestrateBatch(queue, settings, state, {
    purpose: options?.purpose ?? 'due this week',
    minStartAtSim: options?.minStartAtSim,
    pullForwardDay: options?.pullForwardDay,
    idPrefix: options?.idPrefix,
  });
}

function countedCallTonnes(calls: OrchestratedCall[]) {
  return calls.reduce(
    (sum, call) => (call.outcome.status === 'confirmed' || call.outcome.status === 'partial' ? sum + call.outcome.tonnes : sum),
    0,
  );
}

function projectedCommittedTonnes(records: SupplyRecord[], calls: OrchestratedCall[]) {
  return countedConfirmed(records).reduce((sum, record) => sum + safeTonnes(record), 0) + countedCallTonnes(calls);
}

export function planCampaign(
  sourceFarmers: SheetFarmer[],
  sourceRecords: SupplyRecord[],
  settings: PlantSettings,
  options?: PlanCampaignOptions,
): PlannedCampaign {
  const primaryQueue = dueThisWeek(sourceFarmers).filter((farmer) => {
    const existing = sourceRecords.find((record) => record.farmerId === farmer.id);
    return !existing || !['confirmed', 'partial'].includes(existing.status);
  });
  const state: CallPlanState = {
    nextIndex: options?.startIndex ?? 0,
    laneEnds: Array.from({ length: AGENT_LANES }, () => 0),
  };
  const primary = orchestrateBatch(primaryQueue, settings, state, { purpose: 'due this week', idPrefix: options?.idPrefix });
  const calls = [...primary.calls];
  const exceptions = [...primary.exceptions];
  const backupCalls: OrchestratedCall[] = [];
  let committed = projectedCommittedTonnes(sourceRecords, calls);
  const needTonnes = Math.max(1, settings.plantNeedTonnesPerWeek);
  const coverage = () => Math.min(1, Number(committed.toFixed(2)) / needTonnes);

  if (coverage() < SATIABLE_COVERAGE_THRESHOLD) {
    const countedIds = new Set(countedConfirmed(sourceRecords).map((record) => record.farmerId));
    const primaryIds = new Set(primaryQueue.map((farmer) => farmer.id));
    const backupQueue = sourceFarmers
      .filter((farmer) =>
        farmer.harvestWindow.startDay >= BACKUP_HARVEST_WINDOW_START_DAY &&
        farmer.harvestWindow.startDay <= BACKUP_HARVEST_WINDOW_END_DAY &&
        !primaryIds.has(farmer.id) &&
        !countedIds.has(farmer.id),
      )
      .sort((a, b) =>
        a.harvestWindow.startDay - b.harvestWindow.startDay ||
        b.expectedYieldTonnes - a.expectedYieldTonnes,
      );
    const backupWaveStart = Math.max(...state.laneEnds) + 4;

    for (const farmer of backupQueue) {
      const { call, exception } = buildCall(farmer, settings, state, {
        purpose: 'gap fill',
        minStartAtSim: backupWaveStart,
        pullForwardDay: CAMPAIGN_WEEK.endDay,
        idPrefix: options?.idPrefix,
      });
      calls.push(call);
      backupCalls.push(call);
      if (exception) exceptions.push(exception);
      if (call.outcome.status === 'confirmed' || call.outcome.status === 'partial') {
        committed += call.outcome.tonnes;
      }
      if (coverage() >= SATIABLE_COVERAGE_THRESHOLD) break;
    }
  }

  return {
    calls,
    exceptions,
    primaryCalls: primary.calls,
    backupCalls,
    projectedVerdict: verdictForCommitted(committed, settings),
  };
}

export function callStatusAt(call: OrchestratedCall, simTime: number): SundayCallStatus {
  const startedAtSim = Number.isFinite(call?.startedAtSim) ? call.startedAtSim : 0;
  const durationSim = Number.isFinite(call?.durationSim) && call.durationSim > 0 ? call.durationSim : 120;
  const stages = Array.isArray(call?.stages) ? call.stages : [];
  const greetingAt = Number.isFinite(stages[1]?.atSim) ? stages[1].atSim : startedAtSim;
  const haggleAt = Number.isFinite(stages[3]?.atSim) ? stages[3].atSim : startedAtSim + durationSim * 0.4;
  const recordedAtSim = Number.isFinite(call?.outcome?.recordedAtSim)
    ? call.outcome.recordedAtSim
    : startedAtSim + durationSim;
  const safeSim = Number.isFinite(simTime) ? simTime : 0;
  if (safeSim < startedAtSim) return 'queued';
  if (safeSim < greetingAt) return 'ringing';
  if (safeSim < haggleAt) return 'in conversation';
  if (safeSim < recordedAtSim) return 'haggling';
  const outcomeStatus = call?.outcome?.status;
  const closedStatuses: SundayCallOutcome['status'][] = ['confirmed', 'partial', 'declined', 'unreachable', 'callback', 'conflict', 'escalated'];
  return outcomeStatus && closedStatuses.includes(outcomeStatus) ? outcomeStatus : 'callback';
}

export function callOutcomeRecord(
  call: OrchestratedCall,
  farmer: SheetFarmer,
  createdAt: number,
): SupplyRecord {
  const status: RecordStatus = call.outcome.status;
  const startDay = Number.isFinite(farmer?.harvestWindow?.startDay) ? farmer.harvestWindow.startDay : 1;
  const endDay = Number.isFinite(farmer?.harvestWindow?.endDay) ? farmer.harvestWindow.endDay : startDay;
  const extraction = call.extraction ?? ({} as OrchestratedCall['extraction']);
  const harvestDay = Number.isFinite(extraction.harvestDay) ? extraction.harvestDay! : startDay;
  const windowLabel = call.purpose === 'gap fill' && extraction.harvestDay != null
    ? `D+${harvestDay} pull-forward (was D+${startDay} to D+${endDay})`
    : `D+${startDay} to D+${endDay}`;
  return {
    id: `SR-${call.id}`,
    farmerId: farmer.id,
    farmerName: farmer.name,
    clusterId: farmer.clusterId,
    clusterName: farmer.clusterName,
    district: farmer.district,
    crop: farmer.crop,
    tonnes: Number.isFinite(call.outcome.tonnes) ? Math.max(0, call.outcome.tonnes) : 0,
    harvestDay,
    windowLabel,
    language: farmer.language,
    confidence: status === 'confirmed' ? 0.94 : status === 'partial' ? 0.87 : 0.55,
    status,
    source: 'agent',
    extractionMode: 'deterministic',
    notes: [typeof call.outcome.detail === 'string' ? call.outcome.detail : 'Call closed.'],
    countsTowardVerdict: status === 'confirmed' || status === 'partial',
    expectedBaskets: extraction.baskets ?? undefined,
    basketKg: extraction.basketKg ?? undefined,
    harvestDate: typeof farmer.harvestDate === 'string' && farmer.harvestDate ? farmer.harvestDate : rollHarvestDate(undefined),
    gateSlotHour: extraction.gateSlotHour ?? undefined,
    priceAskedPerTonne: call.outcome.priceAskedPerTonne ?? undefined,
    priceCounterPerTonne: call.outcome.priceCounterPerTonne ?? undefined,
    priceAgreedPerTonne: call.outcome.priceAgreedPerTonne ?? undefined,
    haggleRounds: extraction.haggleRounds,
    createdAt,
  };
}

export function rotateFarmersToNextWeek(source: SheetFarmer[]): SheetFarmer[] {
  const shiftDay = (day: number) => ((day - 1 - 7) % 365 + 365) % 365 + 1;
  return source.map((farmer) => ({
    ...farmer,
    harvestWindow: { startDay: shiftDay(farmer.harvestWindow.startDay), endDay: shiftDay(farmer.harvestWindow.endDay) },
  }));
}

export function campaignEndSim(calls: OrchestratedCall[]): number {
  if (!Array.isArray(calls) || calls.length === 0) return 0;
  const ends = calls.map((call) => {
    const recordedAtSim = call?.outcome?.recordedAtSim;
    return typeof recordedAtSim === 'number' && Number.isFinite(recordedAtSim) ? recordedAtSim : 0;
  });
  return Math.max(...ends) + 2;
}

export function seedExceptions(
  records: SupplyRecord[],
  sourceFarmers: SheetFarmer[] = farmers,
): SundayException[] {
  if (!Array.isArray(records)) return [];
  return records
    .filter((record) => record.status === 'conflict')
    .map((record) => {
      const farmer = sourceFarmers.find((item) => item.id === record.farmerId);
      const expected = farmer?.expectedYieldTonnes ?? record.tonnes / 0.85;
      return {
        id: `EX-SEED-${record.id}`,
        type: 'conflict',
        farmerId: record.farmerId,
        farmerName: record.farmerName,
        district: record.district,
        clusterName: record.clusterName,
        issue: `Conflicting quantity: sheet expected ${expected.toFixed(2)}t versus call read-back ${record.tonnes.toFixed(2)}t`,
        detail: 'Row excluded from confirmed supply until a human decides.',
        tonnesAtStake: record.tonnes,
        recommendation: 'Approve the conservative read-back or dismiss until reweighed.',
        status: 'pending',
        harvestDay: record.harvestDay,
      };
    });
}

function processCallOutcomes(
  calls: OrchestratedCall[],
  farmerList: SheetFarmer[],
  records: SupplyRecord[],
  exceptions: SundayException[],
  upToSim: number,
  processed: Set<string>,
  createdAtBase: number,
): { records: SupplyRecord[]; exceptions: SundayException[] } {
  let nextRecords = records;
  let nextExceptions = exceptions;
  const farmersById = new Map(farmerList.map((farmer) => [farmer.id, farmer]));
  for (const call of calls) {
    if (!call || processed.has(call.id)) continue;
    const recordedAtSim = Number.isFinite(call.outcome?.recordedAtSim) ? call.outcome.recordedAtSim : 0;
    if (recordedAtSim > upToSim) continue;
    const farmer = farmersById.get(call.farmerId);
    if (!farmer) continue;
    processed.add(call.id);
    const record = callOutcomeRecord(call, farmer, createdAtBase + Math.round(recordedAtSim * 1000));
    nextRecords = [record, ...nextRecords.filter((item) => item.farmerId !== record.farmerId)];
    if (call.exception) {
      nextExceptions = [call.exception, ...nextExceptions.filter((item) => item.id !== call.exception!.id)];
    }
  }
  return { records: nextRecords, exceptions: nextExceptions };
}

function cloneFarmers(source: SheetFarmer[]): SheetFarmer[] {
  return source.map((farmer) => ({ ...farmer, harvestWindow: { ...farmer.harvestWindow } }));
}

export function createFreshState(
  now: number = Date.now(),
  sourceFarmers: SheetFarmer[] = farmers,
  settings: PlantSettings = DEFAULT_SETTINGS,
): PersistedState {
  const freshFarmers = cloneFarmers(sourceFarmers);
  const seedRecords = initialSundayRecords(freshFarmers);
  const planned = planCampaign(freshFarmers, seedRecords, settings);
  const campaignEnd = campaignEndSim(planned.calls);
  const targetSim = Math.max(0, Math.min(campaignEnd, Math.round(campaignEnd * FRESH_START_FRACTION)));
  const processed = new Set<string>();
  const applied = processCallOutcomes(
    planned.calls,
    freshFarmers,
    seedRecords,
    seedExceptions(seedRecords, freshFarmers),
    targetSim,
    processed,
    now,
  );
  return {
    version: 4,
    settings,
    farmers: freshFarmers,
    records: applied.records,
    rewards: [],
    exceptions: applied.exceptions,
    calls: planned.calls,
    simTime: targetSim,
    processedCallIds: Array.from(processed),
    running: targetSim < campaignEnd,
    paused: false,
    savedAt: now,
    campaignWeekOffset: 0,
    weekStartedAt: now,
    backgroundCalls: [],
    backgroundRecords: [],
    backgroundExceptions: [],
    backgroundSimTime: 0,
    backgroundPrepared: false,
    history: [],
  };
}

export function prepareBackground(state: PersistedState): PersistedState {
  if (state.backgroundPrepared) return state;
  const nextOffset = (state.campaignWeekOffset ?? 0) + 1;
  const nextWeekLabel = nextOffset + 1;
  const nextFarmers = rotateFarmersToNextWeek(state.farmers);
  const nextSeedRecords = initialSundayRecords(nextFarmers, { idPrefix: `SR-W${nextWeekLabel}-SEED-` });
  const planned = planCampaign(nextFarmers, nextSeedRecords, state.settings, {
    idPrefix: `W${nextWeekLabel}-CALL-`,
  });
  // Rolling queue: stagger next-week calls across days at 1x real time so agents
  // keep working through the week instead of finishing in minutes then idling.
  const laneSequence = new Map<number, number>();
  const backgroundCalls = planned.calls.map((call) => {
    const sequence = laneSequence.get(call.lane) ?? 0;
    laneSequence.set(call.lane, sequence + 1);
    const targetStart = call.lane * (BACKGROUND_CALL_SPACING_SECONDS / AGENT_LANES) + sequence * BACKGROUND_CALL_SPACING_SECONDS;
    const shift = targetStart - call.startedAtSim;
    if (shift === 0) return call;
    return {
      ...call,
      startedAtSim: call.startedAtSim + shift,
      stages: call.stages.map((stage) => ({ ...stage, atSim: stage.atSim + shift })),
      transcript: call.transcript.map((line) => ({ ...line, atSim: line.atSim + shift })),
      outcome: { ...call.outcome, recordedAtSim: call.outcome.recordedAtSim + shift },
    };
  });
  return {
    ...state,
    backgroundPrepared: true,
    backgroundCalls,
    backgroundRecords: nextSeedRecords,
    backgroundExceptions: seedExceptions(nextSeedRecords, nextFarmers),
    backgroundSimTime: 0,
  };
}

function transitionWeek(state: PersistedState, weekEnd: number): PersistedState {
  const weekStart = state.weekStartedAt ?? state.savedAt;
  const verdict = settingsVerdict(state.records, state.settings);
  const entry: WeekHistoryEntry = {
    weekOffset: state.campaignWeekOffset ?? 0,
    weekStartedAt: weekStart,
    weekEndedAt: weekEnd,
    needTonnes: verdict.needTonnes,
    committedTonnes: verdict.committedTonnes,
    securedTonnes: verdict.committedTonnes,
    coverage: verdict.coverage,
    verdict: verdict.verdict,
    recordCount: state.records.length,
    callCount: state.calls.length,
    exceptionCount: state.exceptions.length,
  };
  const nextCalls = state.backgroundCalls ?? [];
  const nextRecords = state.backgroundRecords ?? [];
  const nextExceptions = state.backgroundExceptions ?? [];
  const nextSimTime = state.backgroundSimTime ?? 0;
  return {
    ...state,
    farmers: rotateFarmersToNextWeek(state.farmers),
    records: nextRecords,
    calls: nextCalls,
    exceptions: nextExceptions,
    simTime: nextSimTime,
    running: nextSimTime < campaignEndSim(nextCalls),
    campaignWeekOffset: (state.campaignWeekOffset ?? 0) + 1,
    weekStartedAt: weekStart + WEEK_DURATION_MS,
    history: [...(state.history ?? []), entry],
    backgroundCalls: [],
    backgroundRecords: [],
    backgroundExceptions: [],
    backgroundSimTime: 0,
    backgroundPrepared: false,
  };
}

/**
 * Advance the continuous workspace from its saved timestamp to `now`.
 * Current week calls run at SUNDAY_ACCELERATION; once current completes, its
 * records and verdict are frozen and the next-week background queue runs at
 * BACKGROUND_ACCELERATION (1x real time). Week verdicts only transition at the
 * 7-day boundary, with the previous secured tonnes retained in history.
 */
export function advanceContinuousState(state: PersistedState, now: number): PersistedState {
  const safeNow = Number.isFinite(now) ? now : Date.now();
  const savedAt = Number.isFinite(state.savedAt) ? state.savedAt : safeNow;
  let next: PersistedState = {
    ...state,
    campaignWeekOffset: state.campaignWeekOffset ?? 0,
    weekStartedAt: Number.isFinite(state.weekStartedAt) ? state.weekStartedAt! : savedAt,
    backgroundCalls: state.backgroundCalls ?? [],
    backgroundRecords: state.backgroundRecords ?? [],
    backgroundExceptions: state.backgroundExceptions ?? [],
    backgroundSimTime: state.backgroundSimTime ?? 0,
    backgroundPrepared: state.backgroundPrepared ?? false,
    history: state.history ?? [],
    processedCallIds: state.processedCallIds ?? [],
  };
  const processed = new Set(next.processedCallIds);

  if (next.paused) {
    return { ...next, savedAt: safeNow, processedCallIds: Array.from(processed) };
  }

  let cursor = Math.min(savedAt, safeNow);
  let guard = 0;
  while (cursor < safeNow && guard < 400) {
    guard += 1;
    const currentEnd = campaignEndSim(next.calls);
    if (next.simTime < currentEnd) {
      const remainingSim = currentEnd - next.simTime;
      const realMsToFinish = (remainingSim / SUNDAY_ACCELERATION) * 1000;
      const usedMs = Math.min(safeNow - cursor, realMsToFinish);
      const newSim = Math.min(currentEnd, next.simTime + (usedMs / 1000) * SUNDAY_ACCELERATION);
      const applied = processCallOutcomes(
        next.calls,
        next.farmers,
        next.records,
        next.exceptions,
        newSim,
        processed,
        next.weekStartedAt ?? savedAt,
      );
      next = {
        ...next,
        records: applied.records,
        exceptions: applied.exceptions,
        simTime: newSim,
        running: newSim < currentEnd,
      };
      cursor += usedMs;
      if (next.simTime < currentEnd) break;
      continue;
    }

    next = { ...next, running: false };
    if (!next.backgroundPrepared) next = prepareBackground(next);

    const weekStart = next.weekStartedAt ?? savedAt;
    const weekEnd = weekStart + WEEK_DURATION_MS;
    if (cursor >= weekEnd) {
      next = transitionWeek(next, weekEnd);
      continue;
    }

    const segmentEnd = Math.min(safeNow, weekEnd);
    if (segmentEnd <= cursor) break;

    const bgCalls = next.backgroundCalls ?? [];
    const bgEnd = campaignEndSim(bgCalls);
    const bgSim = next.backgroundSimTime ?? 0;
    if (bgSim >= bgEnd) {
      cursor = segmentEnd;
      continue;
    }

    const remainingBgSim = bgEnd - bgSim;
    const realMsToFinishBg = (remainingBgSim / BACKGROUND_ACCELERATION) * 1000;
    const usedMs = Math.min(segmentEnd - cursor, realMsToFinishBg);
    const newBgSim = Math.min(bgEnd, bgSim + (usedMs / 1000) * BACKGROUND_ACCELERATION);
    const bgFarmers = rotateFarmersToNextWeek(next.farmers);
    const applied = processCallOutcomes(
      bgCalls,
      bgFarmers,
      next.backgroundRecords ?? [],
      next.backgroundExceptions ?? [],
      newBgSim,
      processed,
      weekStart + WEEK_DURATION_MS,
    );
    next = {
      ...next,
      backgroundRecords: applied.records,
      backgroundExceptions: applied.exceptions,
      backgroundSimTime: newBgSim,
    };
    cursor += usedMs;
    if (usedMs <= 0) {
      if (cursor >= weekEnd) continue;
      break;
    }
  }

  // A completed current campaign always has a next-week background queue ready.
  if (!next.paused && next.simTime >= campaignEndSim(next.calls) && !next.backgroundPrepared) {
    next = prepareBackground(next);
  }

  return { ...next, savedAt: safeNow, processedCallIds: Array.from(processed) };
}

export function initialSundayRecords(
  source: SheetFarmer[] = farmers,
  options?: { idPrefix?: string },
): SupplyRecord[] {
  const idPrefix = options?.idPrefix ?? 'SR-SEED-';
  return dueThisWeek(source).slice(0, 8).map((farmer, index) => {
    const status: RecordStatus =
      index < 4 ? 'confirmed' : index === 4 ? 'conflict' : index === 5 ? 'needs_review' : index === 6 ? 'confirmed' : 'rejected';
    const tonnes = status === 'confirmed' ? farmer.expectedYieldTonnes : status === 'conflict' ? Number((farmer.expectedYieldTonnes * 0.85).toFixed(2)) : 0;
    return {
      id: `${idPrefix}${String(index + 1).padStart(3, '0')}`,
      farmerId: farmer.id,
      farmerName: farmer.name,
      clusterId: farmer.clusterId,
      clusterName: farmer.clusterName,
      district: farmer.district,
      crop: farmer.crop,
      tonnes,
      harvestDay: farmer.harvestWindow.startDay,
      windowLabel: `D+${farmer.harvestWindow.startDay} to D+${farmer.harvestWindow.endDay}`,
      language: farmer.language,
      confidence: status === 'confirmed' ? 0.91 : 0.6,
      status,
      source: 'seed',
      extractionMode: 'deterministic',
      notes: ['Seed row: scheduled harvest cycle.'],
      countsTowardVerdict: status === 'confirmed',
      expectedBaskets: status === 'confirmed' ? farmer.expectedBaskets : undefined,
      basketKg: status === 'confirmed' ? farmer.basketKg : undefined,
      harvestDate: farmer.harvestDate,
      createdAt: Date.UTC(2026, 0, 5),
    };
  });
}

export function buildOperations(records: SupplyRecord[], settings: PlantSettings): Truckload[] {
  const confirmed = countedConfirmed(records)
    .filter((record) => safeTonnes(record) > 0)
    .slice()
    .sort((a, b) => (Number(a.harvestDay) || 0) - (Number(b.harvestDay) || 0) || String(a.district ?? '').localeCompare(String(b.district ?? '')));
  const byDay = new Map<number, SupplyRecord[]>();
  confirmed.forEach((record) => {
    const list = byDay.get(record.harvestDay) ?? [];
    list.push(record);
    byDay.set(record.harvestDay, list);
  });
  const loads: Truckload[] = [];
  const hours: number[] = [];
  for (let hour = settings.gateStartHour; hour < settings.gateEndHour; hour += 1) hours.push(hour);
  const slotCounts = new Map<number, number>();
  const nextSlotHour = () => hours.find((hour) => (slotCounts.get(hour) ?? 0) < SLOT_CAPACITY_TRUCKS);

  byDay.forEach((dayRecords, day) => {
    let currentTonnes = 0;
    let currentFarmers: SupplyRecord[] = [];
    const flush = () => {
      if (!currentFarmers.length) return;
      const slotHour = nextSlotHour();
      if (slotHour == null) {
        currentTonnes = 0;
        currentFarmers = [];
        return;
      }
      slotCounts.set(slotHour, (slotCounts.get(slotHour) ?? 0) + 1);
      const first = currentFarmers[0];
      loads.push({
        id: `LOAD-D${day}-${loads.length + 1}`,
        clusterId: first.clusterId,
        clusterName: first.clusterName,
        district: first.district,
        day,
        tonnes: Number(currentTonnes.toFixed(2)),
        farmerIds: currentFarmers.map((record) => record.farmerId),
        slotHour,
      });
      currentTonnes = 0;
      currentFarmers = [];
    };
    dayRecords.forEach((record) => {
      const recordTonnes = safeTonnes(record);
      if (currentTonnes + recordTonnes > TRUCK_CAPACITY_TONNES && currentFarmers.length) flush();
      currentTonnes += recordTonnes;
      currentFarmers.push(record);
      if (currentTonnes >= TRUCK_CAPACITY_TONNES) flush();
    });
    flush();
  });
  return loads;
}

export function formatNaira(value: unknown) {
  return typeof value === 'number' && Number.isFinite(value) ? `₦${value.toLocaleString()}` : '—';
}

export function settingsGateHours(settings: PlantSettings) {
  return Array.from({ length: Math.max(0, settings.gateEndHour - settings.gateStartHour) }, (_, i) => settings.gateStartHour + i);
}
