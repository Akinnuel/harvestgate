import type { AgentEvent, ExceptionTask, Farmer } from './types';

interface ScriptStep {
  delayMs: number;
  kind: AgentEvent['kind'];
  title: string;
  detail: string;
  outcome?: AgentEvent['outcome'];
  exception?: Omit<ExceptionTask, 'status'>;
  record?: {
    tonnes: number;
    harvestDay: number;
    status: 'confirmed' | 'needs_review' | 'conflict';
    confidence: number;
    notes: string[];
  };
}

export function campaignScript(farmers: Farmer[]) {
  const kano = farmers.filter((f) => f.district === 'Kano North');
  const warri = farmers.filter((f) => f.district === 'Warri South');
  const selected = [kano[2], kano[5], kano[8], warri[1], warri[4], kano[11], warri[7], kano[14], warri[10], kano[17], warri[13], kano[20]];

  const steps: ScriptStep[] = [
    {
      delayMs: 700,
      kind: 'reasoning',
      title: 'Campaign plan locked',
      detail: 'Coverage is 68.5%. I rank Kano North and Warri South first because their district gaps are largest, then prioritize farmers whose harvest windows close within three days.',
    },
    {
      delayMs: 1500,
      kind: 'call',
      title: `Calling ${selected[0].dummyName.replace(' (dummy)', '')}`,
      detail: `Why this call: ${selected[0].clusterName} is in the worst gap district; the harvest window closes D+${selected[0].harvestWindow.endDay}; expected yield ${selected[0].expectedYieldTonnes.toFixed(2)}t.`,
    },
    {
      delayMs: 1800,
      kind: 'outcome',
      title: 'Confirmed in Hausa',
      detail: 'Farmer confirmed 18 baskets at 18kg each. Basket conversion was read back and accepted before writing 0.324t.',
      outcome: { status: 'confirmed', tonnes: 0.324, action: 'Confirmed basket conversion' },
      record: {
        tonnes: 0.324,
        harvestDay: selected[0].harvestWindow.startDay,
        status: 'confirmed',
        confidence: 0.91,
        notes: ['Agent campaign call: 18 baskets × 18kg confirmed by read-back.'],
      },
    },
    {
      delayMs: 1200,
      kind: 'reasoning',
      title: 'Next-best call selected',
      detail: `Gwarzo Road also feeds the same D+${selected[1].harvestWindow.startDay} gap. I choose ${selected[1].dummyName.replace(' (dummy)', '')} because a 10t truck is already 70% full in that cluster.`,
    },
    {
      delayMs: 1900,
      kind: 'outcome',
      title: 'Unreachable → aggregator',
      detail: 'Two dial attempts timed out. I did not guess supply. I routed the name, window, and expected yield to the cluster aggregator for a physical follow-up.',
      outcome: { status: 'unreachable', tonnes: 0, action: 'Escalated to cluster aggregator' },
    },
    {
      delayMs: 1000,
      kind: 'reasoning',
      title: 'Risk signal interrupts sequence',
      detail: `${selected[2].dummyName.replace(' (dummy)', '')} has a payment-delay flag and two missed confirmations. Side-selling risk now outranks the marginal tonnage call.`,
    },
    {
      delayMs: 2100,
      kind: 'outcome',
      title: 'Side-selling intervention',
      detail: 'Agent offered early collection plus a ₦2,500 loyalty reward and confirmed the original quantity remains reserved for the plant.',
      outcome: { status: 'risk-intervention', tonnes: selected[2].expectedYieldTonnes, action: 'Early collection + reward offer' },
    },
    {
      delayMs: 1300,
      kind: 'call',
      title: `Calling ${selected[3].dummyName.replace(' (dummy)', '')} in Pidgin`,
      detail: `Why: Warri South coverage is only 43%; this farmer can join tomorrow's Udu Loop load and avoid a second trip.`,
    },
    {
      delayMs: 1800,
      kind: 'outcome',
      title: 'Confirmed in Pidgin',
      detail: 'Farmer confirmed 1.86t for D+1 and accepted the 07:00 gate slot with cluster transport.',
      outcome: { status: 'confirmed', tonnes: 1.86, action: 'D+1 collection confirmed' },
      record: {
        tonnes: 1.86,
        harvestDay: 1,
        status: 'confirmed',
        confidence: 0.93,
        notes: ['Agent campaign call: direct tonnage and collection day confirmed.'],
      },
    },
    {
      delayMs: 1400,
      kind: 'exception',
      title: 'Human approval needed',
      detail: 'Two calls for the same farmer produced different quantities (2.15t versus 3.40t). Both values are excluded until a human chooses one; this is the only human task in the campaign.',
      exception: {
        id: 'EX-CONFLICT-001',
        farmerId: selected[4].id,
        farmerName: selected[4].dummyName,
        district: selected[4].district,
        clusterName: selected[4].clusterName,
        issue: 'Conflicting quantities on duplicate calls',
        tonnesAtStake: 3.4,
        recommendation: 'Call back with a supervisor or approve the newer value only after read-back.',
      },
    },
    {
      delayMs: 1500,
      kind: 'call',
      title: `Calling ${selected[5].dummyName.replace(' (dummy)', '')}`,
      detail: 'Why: this call can complete a second full 10t Kano North truck and reduce tomorrow’s shortfall without extra transport.',
    },
    {
      delayMs: 1700,
      kind: 'outcome',
      title: 'Confirmed in Hausa',
      detail: 'Farmer confirmed 2.40t, then asked to move collection one day earlier. Agent accepted because the D+1 slot still has capacity.',
      outcome: { status: 'confirmed', tonnes: 2.4, action: 'Window moved earlier' },
      record: {
        tonnes: 2.4,
        harvestDay: 1,
        status: 'confirmed',
        confidence: 0.92,
        notes: ['Agent campaign call: quantity confirmed and collection moved one day earlier.'],
      },
    },
    {
      delayMs: 1200,
      kind: 'reasoning',
      title: 'Truckload formed',
      detail: 'Dawakin Zone D+1 now has a full 10t manifest. I assigned 08:00 because 06:00 and 07:00 remain near the eight-truck ceiling.',
    },
    {
      delayMs: 1600,
      kind: 'outcome',
      title: 'Confirmed in Yoruba',
      detail: 'Ilorin West reinforcement call added 1.92t, keeping the high-coverage district from becoming tomorrow’s bottleneck.',
      outcome: { status: 'confirmed', tonnes: 1.92, action: 'Reinforcement confirmation' },
      record: {
        tonnes: 1.92,
        harvestDay: 1,
        status: 'confirmed',
        confidence: 0.94,
        notes: ['Agent campaign call: direct tonnage confirmed.'],
      },
    },
    {
      delayMs: 1800,
      kind: 'exception',
      title: 'Basket ambiguity needs approval',
      detail: 'The farmer said “three small baskets.” No basket weight was confirmed, so the agent wrote zero tonnes and queued the call for review.',
      exception: {
        id: 'EX-BASKET-002',
        farmerId: selected[6].id,
        farmerName: selected[6].dummyName,
        district: selected[6].district,
        clusterName: selected[6].clusterName,
        issue: 'Basket size not confirmed',
        tonnesAtStake: 0,
        recommendation: 'Aggregator should weigh one basket tomorrow, then confirm the converted quantity.',
      },
    },
    {
      delayMs: 1300,
      kind: 'outcome',
      title: 'Confirmed in Pidgin',
      detail: 'Warri South farmer confirmed 2.10t and accepted a shared cluster truck, raising tomorrow’s committed tonnes without another gate slot.',
      outcome: { status: 'confirmed', tonnes: 2.1, action: 'Shared truck accepted' },
      record: {
        tonnes: 2.1,
        harvestDay: 1,
        status: 'confirmed',
        confidence: 0.92,
        notes: ['Agent campaign call: shared cluster truck accepted.'],
      },
    },
    {
      delayMs: 1100,
      kind: 'reasoning',
      title: 'Campaign pause point',
      detail: 'The next 18 calls have lower expected marginal tonnes. I will hold them until the two human exceptions are resolved and tomorrow’s gate load is verified.',
    },
    {
      delayMs: 900,
      kind: 'system',
      title: 'Run complete',
      detail: 'Campaign retained a human-only exception queue and updated the verdict, trucks, and slot board. No presenter clicked through farmers.',
    },
  ];

  return steps.map((step, index) => ({
    ...step,
    id: `AE-${String(index + 1).padStart(3, '0')}`,
    farmerId: step.kind === 'call' || step.kind === 'outcome' ? selected[Math.min(index, selected.length - 1)]?.id : step.exception?.farmerId,
    farmerName: step.kind === 'call' || step.kind === 'outcome' ? selected[Math.min(index, selected.length - 1)]?.dummyName : step.exception?.farmerName,
    district: step.kind === 'call' || step.kind === 'outcome' ? selected[Math.min(index, selected.length - 1)]?.district : step.exception?.district,
    clusterName: step.kind === 'call' || step.kind === 'outcome' ? selected[Math.min(index, selected.length - 1)]?.clusterName : step.exception?.clusterName,
  })) as Array<AgentEvent & { record?: ScriptStep['record']; exception?: ScriptStep['exception'] }>;
}

export function initialExceptions(): ExceptionTask[] {
  return [
    {
      id: 'EX-SEED-001',
      farmerId: 'F-023',
      farmerName: 'Jide Eze (dummy)',
      district: 'Enugu East',
      clusterName: 'Nike Ridge',
      issue: 'Existing seed conflict: 2.15t versus a later different value',
      tonnesAtStake: 2.15,
      recommendation: 'Keep the value with the stronger read-back, reject the other, then recount trucks.',
      status: 'pending',
    },
  ];
}
