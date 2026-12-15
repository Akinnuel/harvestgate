export type Language = 'Yoruba' | 'Hausa' | 'Igbo' | 'Pidgin';
export type PhoneType = 'feature phone' | 'smartphone' | 'shared village phone';
export type ContractStatus = 'active' | 'verbal' | 'inactive';
export type RecordStatus = 'confirmed' | 'needs_review' | 'conflict' | 'rejected';

export interface Farmer {
  id: string;
  dummyName: string;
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

export type CampaignState = 'idle' | 'running' | 'complete';

export type AgentEventKind = 'reasoning' | 'call' | 'outcome' | 'exception' | 'system';

export interface AgentEvent {
  id: string;
  delayMs: number;
  kind: AgentEventKind;
  at: number;
  title: string;
  detail: string;
  farmerId?: string;
  farmerName?: string;
  district?: string;
  clusterName?: string;
  outcome?: {
    status: 'confirmed' | 'unreachable' | 'conflict' | 'risk-intervention';
    tonnes: number;
    action?: string;
  };
}

export interface ExceptionTask {
  id: string;
  farmerId: string;
  farmerName: string;
  district: string;
  clusterName: string;
  issue: string;
  tonnesAtStake: number;
  recommendation: string;
  status: 'pending' | 'approved' | 'rejected';
  recordId?: string;
  decision?: string;
}

export interface VoiceProviderStatus {
  id: 'gemini-live' | 'yarngpt' | 'offline';
  label: string;
  configured: boolean;
  integrated: boolean;
  detail: string;
}
