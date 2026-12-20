export type Language = 'Yoruba' | 'Hausa' | 'Igbo' | 'Pidgin';
export type PhoneType = 'feature phone' | 'smartphone' | 'shared village phone';
export type ContractStatus = 'active' | 'verbal' | 'inactive';
export type RecordStatus =
  | 'confirmed'
  | 'needs_review'
  | 'conflict'
  | 'rejected'
  | 'partial'
  | 'declined'
  | 'unreachable'
  | 'callback'
  | 'escalated';

export interface Farmer {
  id: string;
  name: string;
  clusterId: string;
  clusterName: string;
  district: string;
  phoneType: PhoneType;
  language: Language;
  farmSizeBand: string;
  expectedYieldTonnes: number;
  harvestWindow: { startDay: number; endDay: number };
  contractStatus: ContractStatus;
  paymentDelayFlag: boolean;
  lastConfirmationDaysAgo: number;
  missedConfirmations: number;
  priceGapExposure: number;
}

export interface Cluster {
  id: string;
  name: string;
  district: string;
  aggregator: string;
}

export interface DemandDay {
  day: number;
  label: string;
  demand: number;
  committed: number;
  byDistrict: Record<string, number>;
}

export interface SupplyRecord {
  id: string;
  farmerId: string;
  farmerName: string;
  clusterId: string;
  clusterName: string;
  district: string;
  crop: string;
  tonnes: number;
  harvestDay: number;
  windowLabel: string;
  language: Language;
  confidence: number;
  status: RecordStatus;
  source: 'seed' | 'call' | 'agent' | 'escalation';
  extractionMode: 'fireworks' | 'deterministic';
  notes: string[];
  duplicateOf?: string;
  previousTonnes?: number;
  basketConfirmed?: boolean;
  countsTowardVerdict?: boolean;
  expectedBaskets?: number;
  basketKg?: number;
  harvestDate?: string;
  gateSlotHour?: number;
  priceAskedPerTonne?: number;
  priceCounterPerTonne?: number;
  priceAgreedPerTonne?: number;
  haggleRounds?: number;
  createdAt: number;
}

export interface RewardReceipt {
  id: string;
  farmerId: string;
  farmerName: string;
  amountNaira: number;
  reason: string;
  issuedAt: number;
  state: 'sent' | 'settled';
}

export interface Truckload {
  id: string;
  clusterId: string;
  clusterName: string;
  district: string;
  day: number;
  tonnes: number;
  farmerIds: string[];
  slotHour: number;
}

export type CampaignState = 'idle' | 'planning' | 'running' | 'complete' | 'error';

export type AgentEventKind = 'reasoning' | 'call' | 'outcome' | 'exception' | 'system';

export type OutcomeStatus =
  | 'confirmed'
  | 'partial'
  | 'declined'
  | 'unreachable'
  | 'callback'
  | 'conflict'
  | 'risk-intervention'
  | 'price-reward'
  | 'needs-review';

export type CallStageId = 'ringing' | 'greeting' | 'quantity' | 'baskets' | 'day-gate' | 'close';

export type CallPurpose = 'primary' | 'retry' | 'gap-fill' | 'replacement' | 'callback';

export interface CallStage {
  stage: CallStageId;
  label: string;
  atSim: number;
  detail: string;
  line?: string;
  english?: string;
  skipped?: boolean;
  skipReason?: string;
}

export interface CallDecision {
  gapDistrict: string;
  districtGapTonnes: number;
  districtCoverage: number;
  harvestWindow: string;
  windowClosesInDays: number;
  riskScore: number;
  riskLabel: 'low' | 'elevated' | 'high';
  expectedTonnes: number;
  summary: string;
}

export interface AgentRecordDraft {
  tonnes: number;
  harvestDay: number;
  status: RecordStatus;
  confidence: number;
  notes: string[];
  countsTowardVerdict?: boolean;
  basketConfirmed?: boolean;
}

export interface CampaignCallOutcome {
  status: OutcomeStatus;
  tonnes: number;
  expectedTonnes: number;
  detail: string;
  action?: string;
  recordedAtSim: number;
  record?: AgentRecordDraft;
  exceptionId?: string;
  followUpCallId?: string;
}

export interface CampaignCall {
  id: string;
  farmerId: string;
  farmerName: string;
  district: string;
  clusterName: string;
  language: Language;
  phoneType: PhoneType;
  purpose: CallPurpose;
  startedAtSim: number;
  durationSim: number;
  decision: CallDecision;
  stages: CallStage[];
  outcome: CampaignCallOutcome;
  relatedCallId?: string;
  relatedExceptionId?: string;
}

export interface AgentEvent {
  id: string;
  atSim: number;
  kind: AgentEventKind;
  title: string;
  detail: string;
  farmerId?: string;
  farmerName?: string;
  district?: string;
  clusterName?: string;
  decision?: CallDecision;
  followUp?: 'retry' | 'clarification' | 'escalation' | 'gap-fill' | 'replacement' | 'callback';
  relatedEventId?: string;
  callId?: string;
  outcome?: {
    status: OutcomeStatus;
    tonnes: number;
    expectedTonnes?: number;
    action?: string;
  };
}

export interface CampaignEvent extends AgentEvent {
  record?: AgentRecordDraft;
  exception?: Omit<ExceptionTask, 'status'>;
}

export interface CampaignPlan {
  events: CampaignEvent[];
  calls: CampaignCall[];
  totalSimSeconds: number;
  acceleration: number;
  summary: string;
}

export type ExceptionType = 'price-reward' | 'conflict' | 'side-selling' | 'transport' | 'unreachable';

export interface ExceptionTask {
  id: string;
  type: ExceptionType;
  farmerId: string;
  farmerName: string;
  district: string;
  clusterName: string;
  issue: string;
  detail?: string;
  tonnesAtStake: number;
  recommendation: string;
  status: 'pending' | 'approved' | 'dismissed';
  recordId?: string;
  decision?: string;
  rewardAmount?: number;
  harvestDay?: number;
  resolvedAt?: number;
}

export interface VoiceProviderStatus {
  id: 'gemini-live' | 'spitch' | 'yarngpt' | 'offline';
  label: string;
  configured: boolean;
  integrated: boolean;
  detail: string;
}

export interface WeekHistoryEntry {
  weekOffset: number;
  weekStartedAt: number;
  weekEndedAt: number;
  needTonnes: number;
  committedTonnes: number;
  securedTonnes: number;
  coverage: number;
  verdict: string;
  recordCount: number;
  callCount: number;
  exceptionCount: number;
}

export interface PersistedState {
  version: 4;
  settings: PlantSettings;
  farmers: SheetFarmer[];
  records: SupplyRecord[];
  rewards: RewardReceipt[];
  exceptions: SundayException[];
  calls: OrchestratedCall[];
  simTime: number;
  processedCallIds: string[];
  running: boolean;
  paused: boolean;
  savedAt: number;
  visitorId?: string;
  campaignWeekOffset?: number;
  weekStartedAt?: number;
  backgroundCalls?: OrchestratedCall[];
  backgroundRecords?: SupplyRecord[];
  backgroundExceptions?: SundayException[];
  backgroundSimTime?: number;
  backgroundPrepared?: boolean;
  history?: WeekHistoryEntry[];
}

export interface PlantSettings {
  crop: string;
  plantNeedTonnesPerWeek: number;
  targetPricePerTonne: number;
  maxHaggleCeilingPerTonne: number;
  loyaltyRewardNaira: number;
  gateStartHour: number;
  gateEndHour: number;
}

export interface SheetFarmer extends Farmer {
  phone: string;
  crop: string;
  expectedBaskets: number;
  basketKg: number;
  harvestDate: string;
  manual?: boolean;
}

export type SundayCallStatus =
  | 'queued'
  | 'ringing'
  | 'in conversation'
  | 'haggling'
  | 'confirmed'
  | 'partial'
  | 'declined'
  | 'unreachable'
  | 'callback'
  | 'conflict'
  | 'escalated';

export interface SundayDialogueLine {
  id: string;
  speaker: 'agent' | 'farmer';
  atSim: number;
  local: string;
  english: string;
  haggleRound?: number;
}

export interface SundayExtraction {
  baskets: number | null;
  basketKg: number | null;
  tonnes: number | null;
  harvestDay: number | null;
  gateSlotHour: number | null;
  priceAskedPerTonne: number | null;
  priceCounterPerTonne: number | null;
  priceAgreedPerTonne: number | null;
  haggleRounds: number;
}

export interface SundayCallStage {
  id: 'ringing' | 'greeting' | 'quantity' | 'haggle' | 'day-gate' | 'close';
  label: string;
  atSim: number;
}

export interface SundayCallOutcome {
  status: Exclude<SundayCallStatus, 'queued' | 'ringing' | 'in conversation' | 'haggling'>;
  recordedAtSim: number;
  tonnes: number;
  priceAskedPerTonne: number | null;
  priceCounterPerTonne: number | null;
  priceAgreedPerTonne: number | null;
  detail: string;
  exceptionId?: string;
  exceptionType?: ExceptionType;
}

export interface OrchestratedCall {
  id: string;
  farmerId: string;
  farmerName: string;
  language: Language;
  district: string;
  clusterName: string;
  lane: number;
  agentName: string;
  purpose: 'due this week' | 'gap fill' | 'callback';
  startedAtSim: number;
  durationSim: number;
  stages: SundayCallStage[];
  transcript: SundayDialogueLine[];
  extraction: SundayExtraction;
  outcome: SundayCallOutcome;
  exception?: SundayException;
}

export interface SundayException extends ExceptionTask {
  priceAskedPerTonne?: number;
  priceCeilingPerTonne?: number;
}
