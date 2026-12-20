import {
  DISTRICT_DEMAND_SHARE,
  DISTRICTS,
  SLOT_CAPACITY_TRUCKS,
  TRUCK_CAPACITY_TONNES,
  farmers,
  riskScore,
} from './data';
import type {
  ExceptionTask,
  Language,
  OrchestratedCall,
  PlantSettings,
  RecordStatus,
  SheetFarmer,
  SundayCallStatus,
  SundayException,
  SupplyRecord,
  Truckload,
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

export const DEMO_WEEK = { startDay: 1, endDay: 7 };
export const SUNDAY_ACCELERATION = 12;
export const AUTO_START_COVERAGE_THRESHOLD = 0.85;
export const SATIABLE_COVERAGE_THRESHOLD = 0.95;
export const BACKUP_HARVEST_WINDOW_START_DAY = 8;
export const BACKUP_HARVEST_WINDOW_END_DAY = 14;
export const AGENT_LANES = 4;
const AGENT_NAMES = ['Agent Amara', 'Agent Sadiq', 'Agent Tunde', 'Agent Ngozi'];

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

export function maskPhone(phone: string) {
  const digits = phone.replace(/\D/g, '');
  if (digits.length < 7) return '•••• (dummy)';
  return `${digits.slice(0, 4)} •••• ${digits.slice(-3)} (dummy)`;
}

export function dueThisWeek(list: SheetFarmer[]) {
  return list.filter((farmer) =>
    farmer.harvestWindow.startDay >= DEMO_WEEK.startDay &&
    farmer.harvestWindow.startDay <= DEMO_WEEK.endDay,
  );
}

function countedConfirmed(records: SupplyRecord[]) {
  return records.filter(
    (record) =>
      (record.status === 'confirmed' || record.status === 'partial') &&
      record.countsTowardVerdict !== false,
  );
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
  const coverage = Math.min(1, committedTonnes / needTonnes);
  const gapTonnes = Math.max(0, Number((needTonnes - committedTonnes).toFixed(2)));
  const verdict = coverage >= 0.98 ? 'Supply secured' : coverage >= 0.9 ? 'Nearly there' : coverage >= 0.75 ? 'At risk' : 'Not enough';
  return { needTonnes, committedTonnes, coverage, gapTonnes, verdict, autoTrigger: coverage < AUTO_START_COVERAGE_THRESHOLD };
}

export function settingsVerdict(records: SupplyRecord[], settings: PlantSettings): SettingsVerdict {
  return verdictForCommitted(countedConfirmed(records).reduce((sum, record) => sum + record.tonnes, 0), settings);
}

export function settingsDistrictRows(records: SupplyRecord[], settings: PlantSettings) {
  const confirmed = countedConfirmed(records);
  return DISTRICTS.map((district) => {
    const demand = settings.plantNeedTonnesPerWeek * DISTRICT_DEMAND_SHARE[district.name];
    const committed = confirmed.filter((record) => record.district === district.name).reduce((sum, record) => sum + record.tonnes, 0);
    return {
      district: district.name,
      demand,
      committed,
      fill: Math.min(1, demand > 0 ? committed / demand : 0),
      gap: Math.max(0, demand - committed),
    };
  }).sort((a, b) => b.gap - a.gap);
}

const LOCAL_LINES: Record<Language, Record<string, string>> = {
  Yoruba: {
    greeting: 'E káàsàn, e kú iṣẹ́. Mo ń pè láti ilé-iṣẹ́ tomato.',
    quantity: 'Mo ní bàtà tomato méjìdínlógún, ọ̀kọ̀kan jẹ́ kílógìramù méjìdínlógún.',
    haggle: 'Nígbà tó ṣe é, èlòwó tonne kan jẹ́ náìrá àádọ́ta ẹgbẹ̀rún.',
    counter: 'A lè san náìrá ẹgbẹ̀rún oógún àádọ́ta fún tonne kan.',
    settle: 'O dára, a gbà.',
    dayGate: 'Ngbojú D+1, àsìkò gate owó ó dára.',
    close: 'E ṣéun, kí ọlọ́run dá àṣẹ yín.',
  },
  Hausa: {
    greeting: 'Sannu, barka da aiki. Ina kira daga masana\'antar tomato.',
    quantity: 'Ina da kwando goma sha takwas, kowanne kilogiram goma sha takwas.',
    haggle: 'Ina son Naira dubu hamsin da daya a ton daya.',
    counter: 'Zamu iya biyan Naira dubi daya da hamsin a ton daya.',
    settle: 'To, na yarda.',
    dayGate: 'Za ni ranar D+1, lokacin gate ya dace.',
    close: 'Na gode, Allah ya sauke wahala.',
  },
  Igbo: {
    greeting: 'Ndewo, daalu maka ọrụ gị. A na m akpọ site n\'ụlọ ọrụ tomato.',
    quantity: 'Enwere m nkata iri na asatọ, nke ọ bụla kilogram iri na asatọ.',
    haggle: 'Achọrọ m Naira puku iri ise na otu n\'tonne ọ bụla.',
    counter: 'Anyị nwere ike ịkwụ Naira puku otu narị na iri ise kwa tonne.',
    settle: 'Ọ dị mma, ekwere m.',
    dayGate: 'M ga-abịa na D+1, oge gate dị mma.',
    close: 'Daalu, Chineke gọzie gị.',
  },
  Pidgin: {
    greeting: 'Good morning sir, sorry for disturbance. I dey call from tomato factory.',
    quantity: 'I get eighteen basket, one basket dey weigh eighteen kilo.',
    haggle: 'I wan collect fifty-one thousand naira for one tonne.',
    counter: 'We fit pay one hundred and fifty thousand naira for one tonne.',
    settle: 'Okay, I agree.',
    dayGate: 'I go come D+1, gate time dey okay.',
    close: 'Thank you sir, God bless you.',
  },
};

const ENGLISH_LINES: Record<string, string> = {
  greeting: 'Good afternoon; greetings on your work. I am calling from the tomato plant.',
  quantity: 'I have 18 baskets and each basket weighs 18kg.',
  haggle: 'Please, I need ₦51,000 per tonne.',
  counter: 'We can pay ₦150,000 per tonne.',
  settle: 'Okay, I agree.',
  dayGate: 'I will come on D+1; the gate time works.',
  close: 'Thank you; may God reward your work.',
};

function dialogue(
  callId: string,
  language: Language,
  key: keyof typeof ENGLISH_LINES,
  speaker: 'agent' | 'farmer',
  atSim: number,
  haggleRound?: number,
) {
  return {
    id: `${callId}-${key}-${speaker}`,
    speaker,
    atSim: Number(atSim.toFixed(1)),
    local: LOCAL_LINES[language][key],
    english: ENGLISH_LINES[key],
    haggleRound,
  };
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
    farmerName: farmer.dummyName,
    district: farmer.district,
    clusterName: farmer.clusterName,
    issue: '',
    detail: call.outcome.detail,
    tonnesAtStake: Number(call.outcome.tonnes.toFixed(2)) || farmer.expectedYieldTonnes,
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
    base.issue = `Conflicting quantity: sheet expected ${farmer.expectedYieldTonnes.toFixed(2)}t versus call read-back ${(call.outcome.tonnes || farmer.expectedYieldTonnes).toFixed(2)}t`;
    base.recommendation = 'Approve the conservative read-back or dismiss until the aggregator reweighs.';
  } else if (type === 'side-selling') {
    base.issue = 'Side-selling: farmer says another buyer offered a higher price';
    base.recommendation = `Approve early collection + ₦${settings.loyaltyRewardNaira.toLocaleString()} loyalty reward, or dismiss.`;
  } else if (type === 'transport') {
    base.issue = 'Transport support needed before the confirmed quantity can reach the gate';
    base.recommendation = 'Approve transport support and count the load, or dismiss and exclude it.';
  } else {
    base.issue = 'Unreachable after the simulated dial attempts';
    base.recommendation = 'Approve aggregator follow-up, or dismiss and leave no supply counted.';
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
}

export interface OrchestrateCallsOptions {
  startIndex?: number;
  laneEnds?: number[];
  purpose?: OrchestratedCall['purpose'];
  minStartAtSim?: number;
  pullForwardDay?: number;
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
  const asked = roundTo(target * (1.05 + random() * 0.25), 500);
  const withinCeiling = asked <= ceiling;
  const agreeable = outcomeStatus === 'confirmed' || outcomeStatus === 'partial' ||
    (outcomeStatus === 'escalated' && index % 10 === 9);
  const agreed = withinCeiling && agreeable ? roundTo((asked + target) / 2, 500) : null;
  const tonnes =
    outcomeStatus === 'confirmed' ? farmer.expectedYieldTonnes :
    outcomeStatus === 'partial' ? Number((farmer.expectedYieldTonnes * (0.45 + random() * 0.35)).toFixed(2)) : 0;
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
  const gateHours = Math.max(1, settings.gateEndHour - settings.gateStartHour);
  const gateSlotHour = settings.gateStartHour + (index % Math.min(gateHours, 8));
  const stages = stageDefs(startedAtSim, durationSim);
  const callId = `CALL-${String(index + 1).padStart(3, '0')}`;
  const baseTranscript = [
    dialogue(callId, farmer.language, 'greeting', 'agent', stages[1].atSim),
    dialogue(callId, farmer.language, 'quantity', 'farmer', stages[2].atSim),
    dialogue(callId, farmer.language, 'haggle', 'farmer', stages[3].atSim, 1),
    dialogue(callId, farmer.language, 'counter', 'agent', stages[3].atSim + durationSim * 0.1, 2),
    dialogue(callId, farmer.language, 'settle', 'farmer', stages[3].atSim + durationSim * 0.18, 3),
    dialogue(callId, farmer.language, 'dayGate', 'agent', stages[4].atSim),
    dialogue(callId, farmer.language, 'close', 'agent', stages[5].atSim),
  ];
  const transcript = baseTranscript.map((line, lineIndex) => {
    if (lineIndex === 2) {
      return {
        ...line,
        local: `${line.local} ₦${asked.toLocaleString()}.`,
        english: `Please, I need ₦${asked.toLocaleString()} per tonne.`,
      };
    }
    if (lineIndex === 3) {
      return {
        ...line,
        local: `${line.local} ₦${target.toLocaleString()}.`,
        english: `We can pay ₦${target.toLocaleString()} per tonne.`,
      };
    }
    if (lineIndex === 4) {
      return agreed
        ? {
            ...line,
            local: `${line.local} ₦${agreed.toLocaleString()}.`,
            english: `Okay, I agree at ₦${agreed.toLocaleString()} per tonne.`,
          }
        : {
            ...line,
            local: farmer.language === 'Yoruba'
              ? 'Mo kọ̀wọ́; e kò tó.'
              : farmer.language === 'Hausa'
                ? 'Ba za a yarda ba, ba ya ishe.'
                : farmer.language === 'Igbo'
                  ? 'Ekweghị m; ọ dịghị ezu.'
                  : 'I no go agree, e no reach.',
            english: `I cannot agree below ₦${asked.toLocaleString()} per tonne.`,
          };
    }
    return line;
  });
  const baskets = tonnes > 0 ? Math.round((tonnes * 1000) / farmer.basketKg) : null;
  const isGapFill = options.purpose === 'gap fill';
  const pullForwardDay = options.pullForwardDay ?? DEMO_WEEK.endDay;
  const harvestDay = isGapFill ? pullForwardDay : farmer.harvestWindow.startDay;
  const gapFillNote = isGapFill
    ? (outcomeStatus === 'confirmed' || outcomeStatus === 'partial'
      ? ` Harvest pulled forward from D+${farmer.harvestWindow.startDay} to D+${pullForwardDay}.`
      : ` Gap-fill attempt for early harvest from D+${farmer.harvestWindow.startDay} to D+${pullForwardDay}.`)
    : '';
  const call: OrchestratedCall = {
    id: callId,
    farmerId: farmer.id,
    farmerName: farmer.dummyName,
    language: farmer.language,
    district: farmer.district,
    clusterName: farmer.clusterName,
    lane,
    agentName: AGENT_NAMES[lane],
    purpose: options.purpose,
    startedAtSim,
    durationSim,
    stages,
    transcript,
    extraction: {
      baskets,
      basketKg: baskets ? farmer.basketKg : null,
      tonnes: tonnes > 0 ? tonnes : null,
      harvestDay: tonnes > 0 ? harvestDay : null,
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
        outcomeStatus === 'escalated' ? (exceptionType === 'transport' ? `Quantity agreed, but transport support is needed.${gapFillNote}` : `Farmer asked above the ₦${ceiling.toLocaleString()}/t ceiling; escalated without counting supply.${gapFillNote}`) :
        outcomeStatus === 'unreachable' ? `No answer after simulated attempts; no quantity guessed.${gapFillNote}` :
        outcomeStatus === 'declined' ? `Farmer declined because a side-seller offered more; no tonnes counted.${gapFillNote}` :
        outcomeStatus === 'callback' ? `Farmer requested a callback; no quantity counted yet.${gapFillNote}` :
        `Conflicting quantity read-back; excluded until a human approves.${gapFillNote}`,
      exceptionType,
    },
  };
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
  });
}

function countedCallTonnes(calls: OrchestratedCall[]) {
  return calls.reduce(
    (sum, call) => (call.outcome.status === 'confirmed' || call.outcome.status === 'partial' ? sum + call.outcome.tonnes : sum),
    0,
  );
}

function projectedCommittedTonnes(records: SupplyRecord[], calls: OrchestratedCall[]) {
  return countedConfirmed(records).reduce((sum, record) => sum + record.tonnes, 0) + countedCallTonnes(calls);
}

export function planCampaign(
  sourceFarmers: SheetFarmer[],
  sourceRecords: SupplyRecord[],
  settings: PlantSettings,
): PlannedCampaign {
  const primaryQueue = dueThisWeek(sourceFarmers).filter((farmer) => {
    const existing = sourceRecords.find((record) => record.farmerId === farmer.id);
    return !existing || !['confirmed', 'partial'].includes(existing.status);
  });
  const state: CallPlanState = {
    nextIndex: 0,
    laneEnds: Array.from({ length: AGENT_LANES }, () => 0),
  };
  const primary = orchestrateBatch(primaryQueue, settings, state, { purpose: 'due this week' });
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
        pullForwardDay: DEMO_WEEK.endDay,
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
  if (simTime < call.startedAtSim) return 'queued';
  if (simTime < call.stages[1].atSim) return 'ringing';
  if (simTime < call.stages[3].atSim) return 'in conversation';
  if (simTime < call.outcome.recordedAtSim) return 'haggling';
  return call.outcome.status;
}

export function callOutcomeRecord(
  call: OrchestratedCall,
  farmer: SheetFarmer,
  createdAt: number,
): SupplyRecord {
  const status: RecordStatus = call.outcome.status;
  const harvestDay = call.extraction.harvestDay ?? farmer.harvestWindow.startDay;
  const windowLabel = call.purpose === 'gap fill' && call.extraction.harvestDay != null
    ? `D+${harvestDay} pull-forward (was D+${farmer.harvestWindow.startDay} to D+${farmer.harvestWindow.endDay})`
    : `D+${farmer.harvestWindow.startDay} to D+${farmer.harvestWindow.endDay}`;
  return {
    id: `SR-${call.id}`,
    farmerId: farmer.id,
    farmerName: farmer.dummyName,
    clusterId: farmer.clusterId,
    clusterName: farmer.clusterName,
    district: farmer.district,
    crop: farmer.crop,
    tonnes: call.outcome.tonnes,
    harvestDay,
    windowLabel,
    language: farmer.language,
    confidence: status === 'confirmed' ? 0.94 : status === 'partial' ? 0.87 : 0.55,
    status,
    source: 'agent',
    extractionMode: 'deterministic',
    notes: [call.outcome.detail],
    countsTowardVerdict: status === 'confirmed' || status === 'partial',
    expectedBaskets: call.extraction.baskets ?? undefined,
    basketKg: call.extraction.basketKg ?? undefined,
    harvestDate: farmer.harvestDate,
    gateSlotHour: call.extraction.gateSlotHour ?? undefined,
    priceAskedPerTonne: call.outcome.priceAskedPerTonne ?? undefined,
    priceCounterPerTonne: call.outcome.priceCounterPerTonne ?? undefined,
    priceAgreedPerTonne: call.outcome.priceAgreedPerTonne ?? undefined,
    haggleRounds: call.extraction.haggleRounds,
    createdAt,
  };
}

export function initialSundayRecords(): SupplyRecord[] {
  return dueThisWeek(farmers).slice(0, 8).map((farmer, index) => {
    const status: RecordStatus =
      index < 4 ? 'confirmed' : index === 4 ? 'conflict' : index === 5 ? 'needs_review' : index === 6 ? 'confirmed' : 'rejected';
    const tonnes = status === 'confirmed' ? farmer.expectedYieldTonnes : status === 'conflict' ? farmer.expectedYieldTonnes : 0;
    return {
      id: `SR-SEED-${String(index + 1).padStart(3, '0')}`,
      farmerId: farmer.id,
      farmerName: farmer.dummyName,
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
      notes: ['Dummy seed row: deterministic demo-week slice.'],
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
    .slice()
    .sort((a, b) => a.harvestDay - b.harvestDay || a.district.localeCompare(b.district));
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
      if (currentTonnes + record.tonnes > TRUCK_CAPACITY_TONNES && currentFarmers.length) flush();
      currentTonnes += record.tonnes;
      currentFarmers.push(record);
      if (currentTonnes >= TRUCK_CAPACITY_TONNES) flush();
    });
    flush();
  });
  return loads;
}

export function formatNaira(value: number | null | undefined) {
  return value == null ? '—' : `₦${value.toLocaleString()}`;
}

export function settingsGateHours(settings: PlantSettings) {
  return Array.from({ length: Math.max(0, settings.gateEndHour - settings.gateStartHour) }, (_, i) => settings.gateStartHour + i);
}
