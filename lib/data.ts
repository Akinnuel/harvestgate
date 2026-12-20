import type { Cluster, DemandDay, Farmer, RewardReceipt, SheetFarmer, SupplyRecord, Truckload } from './types';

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

export const CURRENT_DATE = '2026-12-20';

export function rollHarvestDate(date: unknown, currentDate = CURRENT_DATE): string {
  const safeCurrent = typeof currentDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(currentDate)
    ? currentDate
    : CURRENT_DATE;
  let normalized = '';
  if (typeof date === 'string') normalized = date.trim();
  else if (date instanceof Date && !Number.isNaN(date.getTime())) normalized = date.toISOString().slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(normalized)) return safeCurrent;
  const [year, month, day] = normalized.split('-').map(Number);
  const parsed = new Date(Date.UTC(year, month - 1, day));
  if (parsed.getUTCFullYear() !== year || parsed.getUTCMonth() !== month - 1 || parsed.getUTCDate() !== day) {
    return safeCurrent;
  }
  let rolledYear = year;
  let candidate = normalized;
  while (candidate < safeCurrent) {
    rolledYear += 1;
    candidate = `${rolledYear}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  }
  return candidate;
}

export function addIsoDays(date: string, days: number): string {
  const [year, month, day] = date.split('-').map(Number);
  return new Date(Date.UTC(year, month - 1, day + days)).toISOString().slice(0, 10);
}

export const DISTRICTS = [
  { name: 'Ilorin West', language: 'Yoruba', fill: 0.93 },
  { name: 'Enugu East', language: 'Igbo', fill: 0.90 },
  { name: 'Kano North', language: 'Hausa', fill: 0.38 },
  { name: 'Warri South', language: 'Pidgin', fill: 0.43 },
] as const;

export const GATE_HOURS = Array.from({ length: 10 }, (_, i) => 6 + i);
export const TRUCK_CAPACITY_TONNES = 10;
export const SLOT_CAPACITY_TRUCKS = 8;
export const TOTAL_DEMAND_TONNES = 720;

export const DISTRICT_DEMAND_SHARE: Record<string, number> = {
  'Ilorin West': 0.31,
  'Enugu East': 0.24,
  'Kano North': 0.26,
  'Warri South': 0.19,
};

export const clusters: Cluster[] = [
  { id: 'C01', name: 'Asa North', district: 'Ilorin West', aggregator: 'Aggregator Bode' },
  { id: 'C02', name: 'Oke-Oyi', district: 'Ilorin West', aggregator: 'Aggregator Tunde' },
  { id: 'C03', name: 'Otan Metro', district: 'Ilorin West', aggregator: 'Aggregator Ayo' },
  { id: 'C04', name: 'Nike Ridge', district: 'Enugu East', aggregator: 'Aggregator Chidi' },
  { id: 'C05', name: 'Emene East', district: 'Enugu East', aggregator: 'Aggregator Ngozi' },
  { id: 'C06', name: 'Abakpa Belt', district: 'Enugu East', aggregator: 'Aggregator Obi' },
  { id: 'C07', name: 'Dawakin Zone', district: 'Kano North', aggregator: 'Aggregator Sadiya' },
  { id: 'C08', name: 'Gwarzo Road', district: 'Kano North', aggregator: 'Aggregator Ibrahim' },
  { id: 'C09', name: 'Tofa Corridor', district: 'Kano North', aggregator: 'Aggregator Amina' },
  { id: 'C10', name: 'Udu Loop', district: 'Warri South', aggregator: 'Aggregator Ejiro' },
  { id: 'C11', name: 'Effurun Gate', district: 'Warri South', aggregator: 'Aggregator Preye' },
  { id: 'C12', name: 'Uvwie North', district: 'Warri South', aggregator: 'Aggregator Tone' },
];

const givenNames = [
  'Adaeze', 'Bello', 'Chinelo', 'Danjuma', 'Emeka', 'Fausat', 'Gbenga', 'Halima', 'Ifeoma', 'Jide',
  'Kemi', 'Ladi', 'Musa', 'Nnamdi', 'Olu', 'Preye', 'Rabi', 'Sani', 'Titi', 'Uche',
];
const familyNames = ['Okafor', 'Bala', 'Adeyemi', 'Eze', 'Garba', 'Olubunmi', 'Nwosu', 'Yusuf', 'Ogundipe', 'Udu'];

export const farmers: SheetFarmer[] = Array.from({ length: 1000 }, (_, i) => {
  const cluster = clusters[i % clusters.length];
  const random = mulberry32(1000 + i * 7919);
  // Exactly staggered across 365 days: about 2-3 farmers start harvest each day,
  // so the campaign week is a real slice of the year calendar rather than one static event.
  const startDay = 1 + Math.floor((i * 365) / 1000);
  const endDay = Math.min(365, startDay + 1 + Math.floor(random() * 3));
  const expected = 0.8 + random() * 2.7;
  const basketKg = [18, 20, 22][i % 3];
  const harvestDate = new Date(Date.UTC(2026, 0, 5 + startDay - 1)).toISOString().slice(0, 10);
  return {
    id: `F-${String(i + 1).padStart(4, '0')}`,
    name: `${givenNames[i % givenNames.length]} ${familyNames[Math.floor(i / givenNames.length) % familyNames.length]}`,
    clusterId: cluster.id,
    clusterName: cluster.name,
    district: cluster.district,
    phoneType: (['feature phone', 'smartphone', 'shared village phone'] as const)[i % 3],
    language: DISTRICTS.find((d) => d.name === cluster.district)!.language,
    farmSizeBand: (['0.5–1 ha', '1–2 ha', '2–3.5 ha'] as const)[Math.min(2, Math.floor(expected / 1.25))],
    expectedYieldTonnes: Number(expected.toFixed(2)),
    harvestWindow: { startDay, endDay },
    contractStatus: (['active', 'active', 'verbal', 'inactive'] as const)[Math.floor(random() * 4)],
    paymentDelayFlag: random() < 0.24,
    lastConfirmationDaysAgo: Math.floor(random() * 18),
    missedConfirmations: random() < 0.32 ? Math.floor(random() * 3) : 0,
    priceGapExposure: Number((random() * 0.34).toFixed(2)),
    phone: `+23480${String(100000000 + i).slice(-9)}`,
    crop: 'Tomato',
    expectedBaskets: Math.round((expected * 1000) / basketKg),
    basketKg,
    harvestDate,
  };
});

export const demand: DemandDay[] = Array.from({ length: 14 }, (_, i) => {
  const random = mulberry32(4200 + i * 31);
  const total = 45 + random() * 15;
  const byDistrict: Record<string, number> = {};
  let committed = 0;
  DISTRICTS.forEach((district, index) => {
    const districtDemand = Number((total * [0.31, 0.24, 0.26, 0.19][index]).toFixed(1));
    const districtCommitted = Number((districtDemand * district.fill).toFixed(1));
    byDistrict[district.name] = districtCommitted;
    committed += districtCommitted;
  });
  return {
    day: i + 1,
    label: `D+${i + 1}`,
    demand: Number(total.toFixed(1)),
    committed: Number(committed.toFixed(1)),
    byDistrict,
  };
});

export const committedTotal = Number(demand.reduce((sum, day) => sum + day.committed, 0).toFixed(1));

export const initialRecords: SupplyRecord[] = Array.from({ length: 22 }, (_, i) => {
  const farmer = i === 13 ? farmers[22] : farmers[(i * 5 + 12) % farmers.length];
  const random = mulberry32(7700 + i * 113);
  const tonnes = Number((0.9 + random() * 2.4).toFixed(2));
  const needsReview = i % 9 === 4;
  const conflict = i === 13;
  return {
    id: `SR-${String(i + 1).padStart(3, '0')}`,
    farmerId: farmer.id,
    farmerName: farmer.name,
    clusterId: farmer.clusterId,
    clusterName: farmer.clusterName,
    district: farmer.district,
    crop: 'Tomato',
    tonnes,
    harvestDay: farmer.harvestWindow.startDay,
    windowLabel: `D+${farmer.harvestWindow.startDay} to D+${farmer.harvestWindow.endDay}`,
    language: farmer.language,
    confidence: conflict ? 0.62 : needsReview ? 0.58 : 0.91,
    status: conflict ? 'conflict' : needsReview ? 'needs_review' : 'confirmed',
    source: 'seed',
    extractionMode: 'deterministic',
    notes: conflict
      ? ['Seed record: second call gave a different quantity; excluded until resolved.']
      : needsReview
        ? ['Seed record: short answer on quantity; queued for aggregator review.']
        : ['Seed record: voice confirmation captured.'],
    duplicateOf: conflict ? 'SR-003' : undefined,
    previousTonnes: conflict ? 2.15 : undefined,
    countsTowardVerdict: false,
    createdAt: 1_760_000_000_000 + i * 3_600_000,
  };
});

function confirmedExtraRecords(records: SupplyRecord[]) {
  return records.filter((record) => record.status === 'confirmed' && record.countsTowardVerdict);
}

export interface LiveVerdict {
  totalDemand: number;
  committed: number;
  coverage: number;
  gap: number;
  securedToday: number;
  verdict: string;
}

export function liveVerdict(records: SupplyRecord[]): LiveVerdict {
  const totalDemand = Number(demand.reduce((sum, day) => sum + day.demand, 0).toFixed(1));
  const securedToday = Number(
    confirmedExtraRecords(records)
      .reduce((sum, record) => sum + record.tonnes, 0)
      .toFixed(2),
  );
  const committed = Number((committedTotal + securedToday).toFixed(1));
  const coverage = committed / totalDemand;
  const gap = Number((totalDemand - committed).toFixed(1));
  const verdict = coverage >= 0.95 ? 'Supply secured' : coverage >= 0.85 ? 'Nearly there' : coverage >= 0.7 ? 'At risk' : 'Not enough';
  return { totalDemand, committed, coverage, gap, securedToday, verdict };
}

export interface DistrictSummary {
  district: string;
  demand: number;
  committed: number;
  fill: number;
  // Signed gap = demand - committed. Positive is a deficit; negative is a surplus.
  gap: number;
}

export function districtSummaryRows(records: SupplyRecord[]): DistrictSummary[] {
  const totalDemand = demand.reduce((sum, day) => sum + day.demand, 0);
  const extra = confirmedExtraRecords(records);
  return DISTRICTS.map((district) => {
    const districtDemand = totalDemand * DISTRICT_DEMAND_SHARE[district.name];
    const baseline = demand.reduce((sum, day) => sum + day.byDistrict[district.name], 0);
    const added = extra.filter((record) => record.district === district.name).reduce((sum, record) => sum + record.tonnes, 0);
    const committed = baseline + added;
    return {
      district: district.name,
      demand: districtDemand,
      committed,
      fill: districtDemand > 0 ? committed / districtDemand : 0,
      gap: districtDemand - committed,
    };
  }).sort((a, b) => b.gap - a.gap || a.district.localeCompare(b.district));
}

export function liveDemandDays(records: SupplyRecord[]): DemandDay[] {
  const extraByDay = new Map<number, number>();
  confirmedExtraRecords(records).forEach((record) => {
    extraByDay.set(record.harvestDay, (extraByDay.get(record.harvestDay) ?? 0) + record.tonnes);
  });
  return demand.map((day) => ({
    ...day,
    committed: Number((day.committed + (extraByDay.get(day.day) ?? 0)).toFixed(1)),
  }));
}

export function riskScore(farmer: Farmer) {
  const delayed = farmer.paymentDelayFlag ? 0.36 : 0;
  const missed = Math.min(farmer.missedConfirmations, 3) / 3 * 0.29;
  const priceGap = farmer.priceGapExposure * 0.62;
  const contract = farmer.contractStatus === 'active' ? 0 : farmer.contractStatus === 'verbal' ? 0.08 : 0.15;
  return Math.min(1, delayed + missed + priceGap + contract);
}

export interface Intervention {
  farmer: Farmer;
  score: number;
  flags: string[];
  recommended: string;
  expectedRecovered: number;
  rewardAmount: number;
}

export function riskQueue(records: SupplyRecord[]): Intervention[] {
  return farmers
    .map((farmer) => {
      const score = riskScore(farmer);
      const flags = [
        farmer.paymentDelayFlag ? 'payment delay' : null,
        farmer.missedConfirmations > 0 ? `${farmer.missedConfirmations} missed confirmation(s)` : null,
        farmer.priceGapExposure > 0.15 ? 'price-gap exposure' : null,
        farmer.contractStatus !== 'active' ? `${farmer.contractStatus} contract` : null,
      ].filter(Boolean) as string[];
      const hasConflict = records.some((r) => r.farmerId === farmer.id && r.status === 'conflict');
      if (hasConflict) flags.push('conflicting quantity');
      const expectedRecovered = Number((farmer.expectedYieldTonnes * Math.min(1, score * 1.25) * 0.72).toFixed(2));
      const recommended =
        score > 0.72
          ? 'Pull collection forward + instant loyalty reward'
          : farmer.paymentDelayFlag
            ? 'Instant mobile-money loyalty reward'
            : farmer.missedConfirmations >= 2
              ? 'Backup aggregator callback'
              : farmer.priceGapExposure > 0.2
                ? 'Transport support + price assurance message'
                : 'Standard reminder call';
      return {
        farmer,
        score: Number(score.toFixed(2)),
        flags,
        recommended,
        expectedRecovered,
        rewardAmount: farmer.paymentDelayFlag ? 2500 : 1500,
      };
    })
    .sort((a, b) => b.score - a.score || b.expectedRecovered - a.expectedRecovered);
}

export function buildTruckloads(records: SupplyRecord[]): Truckload[] {
  const confirmed = records.filter((r) => r.status === 'confirmed' && r.tonnes > 0);
  const groups = new Map<string, SupplyRecord[]>();
  confirmed.forEach((record) => {
    const key = `${record.clusterId}|${record.harvestDay}`;
    groups.set(key, [...(groups.get(key) ?? []), record]);
  });

  const slotUse = new Map<string, number>();
  type LoadGroup = { records: SupplyRecord[]; tonnes: number; clusterId: string; day: number; groupIndex: number };
  const groupsToPack: LoadGroup[] = [];
  [...groups.entries()].sort((a, b) => a[0].localeCompare(b[0])).forEach(([key, group], groupIndex) => {
    const [clusterId, dayText] = key.split('|');
    const day = Number(dayText);
    let current: SupplyRecord[] = [];
    let currentTonnes = 0;
    group.forEach((record) => {
      if (currentTonnes + record.tonnes > TRUCK_CAPACITY_TONNES && current.length) {
        groupsToPack.push({ records: current, tonnes: currentTonnes, clusterId, day, groupIndex });
        current = [];
        currentTonnes = 0;
      }
      current.push(record);
      currentTonnes += record.tonnes;
    });
    if (current.length) groupsToPack.push({ records: current, tonnes: currentTonnes, clusterId, day, groupIndex });
  });

  return groupsToPack.map((load, index) => {
    let hour = GATE_HOURS[(load.day - 1 + index) % GATE_HOURS.length];
    let slotKey = `${load.day}|${hour}`;
    while ((slotUse.get(slotKey) ?? 0) >= SLOT_CAPACITY_TRUCKS && hour < GATE_HOURS[GATE_HOURS.length - 1]) {
      hour += 1;
      slotKey = `${load.day}|${hour}`;
    }
    slotUse.set(slotKey, (slotUse.get(slotKey) ?? 0) + 1);
    const cluster = clusters.find((c) => c.id === load.clusterId)!;
    return {
      id: `TRUCK-${String(index + 1).padStart(3, '0')}`,
      clusterId: load.clusterId,
      clusterName: cluster.name,
      district: cluster.district,
      day: load.day,
      tonnes: Number(load.tonnes.toFixed(2)),
      farmerIds: load.records.map((r) => r.farmerId),
      slotHour: hour,
    };
  });
}

export const initialRewards: RewardReceipt[] = [
  {
    id: 'RCPT-001',
    farmerId: 'F-016',
    farmerName: farmers[15].name,
    amountNaira: 2500,
    reason: 'Two days early delivery',
    issuedAt: 1_760_100_000_000,
    state: 'settled',
  },
];
