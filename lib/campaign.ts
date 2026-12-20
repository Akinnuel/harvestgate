import voiceLines from './voice-lines.json';
import { districtSummaryRows, riskScore } from './data';
import { CAMPAIGN_ACCELERATION, formatSimClock } from './sim';
import type {
  AgentRecordDraft,
  CallDecision,
  CallPurpose,
  CallStage,
  CallStageId,
  CampaignCall,
  CampaignCallOutcome,
  CampaignEvent,
  CampaignPlan,
  ExceptionTask,
  Farmer,
  Language,
  SupplyRecord,
} from './types';

export const CAMPAIGN_EPOCH = 1_760_000_000_000;

type VoiceKey = 'greeting' | 'quantity' | 'basket' | 'confirm' | 'window' | 'gate' | 'close';

const ENGLISH_LINES: Record<Language, Record<VoiceKey, string>> = {
  Yoruba: {
    greeting:
      'Good morning. Greetings to you and your household. Please listen to me — I am calling from the tomato paste factory.',
    quantity: 'Please tell me how much tomato you have — in tonnes or in baskets?',
    basket: 'Please tell me how many kilograms one basket weighs.',
    confirm: 'Please confirm the tonne figure we have read back.',
    window: 'Please tell me the day you will bring the tomatoes.',
    gate: 'Please tell me the time that suits you for delivery to the factory.',
    close: 'Thank you for your time. Greetings to your household. Stay well.',
  },
  Hausa: {
    greeting:
      'Good afternoon. Respectful greetings to you; how are you? How is the household and family? I am calling from the tomato factory.',
    quantity: 'Please, can you tell me how much tomato you have — in tonnes or in baskets?',
    basket: 'Please, how many kilograms does one basket weigh?',
    confirm: 'Please confirm the tonne figure we have calculated.',
    window: 'Which day are you preparing to harvest the tomatoes?',
    gate: 'Which time suits you best for delivery to the factory?',
    close: 'Thank you for your time, may God make it easy. See you later.',
  },
  Igbo: {
    greeting:
      'Greetings, elder. Good morning. How are you? Is all well? Thank you for your time — I am calling from the tomato paste factory.',
    quantity: 'Please, how many tonnes or baskets of tomato are you expecting to harvest?',
    basket: 'Please, how many kilograms does one basket weigh?',
    confirm: 'Please confirm the tonnes we have calculated.',
    window: 'Please, which day will you harvest them?',
    gate: 'Which time is convenient for you to bring them to the factory?',
    close: 'Thank you, elder, for your time. God bless you. Until tomorrow.',
  },
  Pidgin: {
    greeting:
      'Good morning sir. Sorry for disturbing you. I dey call from the tomato paste factory. How you and your family dey?',
    quantity: 'Please sir, how many tonnes or baskets of tomato you dey expect?',
    basket: 'Please sir, one basket dey weigh how many kilos?',
    confirm: 'Please sir, you agree with the tonne figure we calculate?',
    window: 'Which day sir you go ready so dem fit carry am?',
    gate: 'Which time sir go fit work for factory drop-off?',
    close: 'Thank you sir for your time, God bless you. I go call you back if needed.',
  },
};

const STAGE_DEFS: Array<{ stage: CallStageId; label: string; startFraction: number }> = [
  { stage: 'ringing', label: 'Ringing', startFraction: 0 },
  { stage: 'greeting', label: 'Greeting / respect', startFraction: 0.08 },
  { stage: 'quantity', label: 'Quantity', startFraction: 0.24 },
  { stage: 'baskets', label: 'Baskets clarification', startFraction: 0.48 },
  { stage: 'day-gate', label: 'Day / gate', startFraction: 0.62 },
  { stage: 'close', label: 'Close', startFraction: 0.84 },
];

const PURPOSE_LABELS: Record<CallPurpose, string> = {
  primary: 'Primary call',
  retry: 'Retry after escalation',
  'gap-fill': 'Gap-fill call',
  replacement: 'Replacement call',
  callback: 'Rescheduled callback',
};

const OUTCOME_TITLES: Record<CampaignCallOutcome['status'], string> = {
  confirmed: 'Confirmed after close stage',
  partial: 'Partial quantity confirmed',
  declined: 'Declined / side-sold',
  unreachable: 'Unreachable',
  callback: 'Callback later',
  conflict: 'Conflict → clarification task',
  'risk-intervention': 'Risk intervention queued',
  'price-reward': 'Price/reward request queued',
  'needs-review': 'Needs review',
};

function shortName(farmer: Farmer) {
  return farmer.name;
}

function localVoiceLine(language: Language, key: VoiceKey) {
  const lines = (voiceLines as Record<string, Record<string, string>>)[language];
  return lines?.[key] ?? '';
}

function englishVoiceLine(language: Language, key: VoiceKey) {
  return ENGLISH_LINES[language][key];
}

function buildDecision(
  farmer: Farmer,
  districts: ReturnType<typeof districtSummaryRows>,
  note?: string,
): CallDecision {
  const summary = districts.find((row) => row.district === farmer.district);
  const risk = riskScore(farmer);
  const riskLabel = risk >= 0.65 ? 'high' : risk >= 0.4 ? 'elevated' : 'low';
  const harvestWindow = `D+${farmer.harvestWindow.startDay}–D+${farmer.harvestWindow.endDay}`;
  const gap = summary?.gap ?? 0;
  const coverage = summary?.fill ?? 0;
  const shortfall = Math.max(0, gap);
  const surplus = Math.max(0, -gap);
  const balance = shortfall > 0 ? `${shortfall.toFixed(1)}t short` : surplus > 0 ? `${surplus.toFixed(1)}t surplus` : 'balanced';
  const base = `${farmer.district} is ${shortfall > 0 ? 'a gap district' : surplus > 0 ? 'a surplus district' : 'balanced'} (${balance}, ${Math.round(coverage * 100)}% covered); harvest window ${harvestWindow} closes in ${farmer.harvestWindow.endDay} days; ${riskLabel} side-selling risk at ${Math.round(risk * 100)}%; expected ${farmer.expectedYieldTonnes.toFixed(2)}t.`;
  return {
    gapDistrict: farmer.district,
    districtGapTonnes: Number(gap.toFixed(1)),
    districtCoverage: Number(coverage.toFixed(2)),
    harvestWindow,
    windowClosesInDays: farmer.harvestWindow.endDay,
    riskScore: Number(risk.toFixed(2)),
    riskLabel,
    expectedTonnes: farmer.expectedYieldTonnes,
    summary: note ? `${base} ${note}` : base,
  };
}

interface StageDetail {
  detail: string;
  line?: string;
  english?: string;
  skipped?: boolean;
  skipReason?: string;
}

function baseStageDetails(farmer: Farmer): Record<CallStageId, StageDetail> {
  const language = farmer.language;
  const line = (key: VoiceKey) => localVoiceLine(language, key);
  const english = (key: VoiceKey) => englishVoiceLine(language, key);
  return {
    ringing: {
      detail: `Dialling ${farmer.phoneType} in ${farmer.clusterName}. Ringing tone.`,
    },
    greeting: {
      detail: `Agent opens with the respectful ${language} elder-register greeting, asks after the household, then states the tomato-supply purpose.`,
      line: line('greeting'),
      english: english('greeting'),
    },
    quantity: {
      detail: 'Agent asks for the tomato quantity in tonnes or baskets.',
      line: line('quantity'),
      english: english('quantity'),
    },
    baskets: {
      detail: 'Agent clarifies baskets. No basket weight is assumed; any basket conversion is read back for confirmation.',
      line: line('basket'),
      english: english('basket'),
    },
    'day-gate': {
      detail: 'Agent confirms the harvest day and the factory gate arrival window.',
      line: `${line('window')} ${line('gate')}`,
      english: `${english('window')} ${english('gate')}`,
    },
    close: {
      detail: 'Agent thanks the farmer respectfully, repeats the read-back, and closes the call.',
      line: line('close'),
      english: english('close'),
    },
  };
}

function makeStages(
  startedAtSim: number,
  durationSim: number,
  farmer: Farmer,
  overrides: Partial<Record<CallStageId, Partial<StageDetail>>>,
): CallStage[] {
  const base = baseStageDetails(farmer);
  return STAGE_DEFS.map((def) => {
    const detail = { ...base[def.stage], ...(overrides[def.stage] ?? {}) };
    return {
      stage: def.stage,
      label: def.label,
      atSim: Number((startedAtSim + durationSim * def.startFraction).toFixed(1)),
      detail: detail.detail,
      line: detail.line,
      english: detail.english,
      skipped: detail.skipped,
      skipReason: detail.skipReason,
    };
  });
}

function confirmedRecord(
  tonnes: number,
  harvestDay: number,
  confidence: number,
  notes: string[],
  countsTowardVerdict = true,
): AgentRecordDraft {
  return {
    tonnes: Number(tonnes.toFixed(3)),
    harvestDay,
    status: 'confirmed',
    confidence,
    notes,
    countsTowardVerdict,
  };
}

interface ScheduleCallInput {
  id: string;
  farmer: Farmer;
  purpose: CallPurpose;
  startedAtSim: number;
  durationSim: number;
  decisionNote?: string;
  decisionAtSim?: number;
  stages: Partial<Record<CallStageId, Partial<StageDetail>>>;
  outcome: Omit<CampaignCallOutcome, 'recordedAtSim' | 'expectedTonnes'> & { expectedTonnes?: number };
  exception?: Omit<ExceptionTask, 'status'>;
  relatedCallId?: string;
  followUp?: CampaignEvent['followUp'];
}

export function campaignPlan(farmers: Farmer[], records: SupplyRecord[] = []): CampaignPlan {
  const byId = new Map(farmers.map((farmer) => [farmer.id, farmer]));
  const pick = (id: string) => {
    const farmer = byId.get(id);
    if (!farmer) throw new Error(`Campaign seed farmer ${id} is missing.`);
    return farmer;
  };

  const districts = districtSummaryRows(records);
  const calls: CampaignCall[] = [];
  const eventDrafts: Array<Omit<CampaignEvent, 'id'>> = [];

  const addEvent = (event: Omit<CampaignEvent, 'id'>) => {
    eventDrafts.push(event);
  };

  const scheduleCall = (input: ScheduleCallInput): CampaignCall => {
    const { farmer } = input;
    const decision = buildDecision(farmer, districts, input.decisionNote);
    const recordedAtSim = Number((input.startedAtSim + input.durationSim).toFixed(1));
    const stages = makeStages(input.startedAtSim, input.durationSim, farmer, input.stages);
    const outcome: CampaignCallOutcome = {
      ...input.outcome,
      expectedTonnes: input.outcome.expectedTonnes ?? farmer.expectedYieldTonnes,
      recordedAtSim,
    };
    const call: CampaignCall = {
      id: input.id,
      farmerId: farmer.id,
      farmerName: farmer.name,
      district: farmer.district,
      clusterName: farmer.clusterName,
      language: farmer.language,
      phoneType: farmer.phoneType,
      purpose: input.purpose,
      startedAtSim: input.startedAtSim,
      durationSim: input.durationSim,
      decision,
      stages,
      outcome,
      relatedCallId: input.relatedCallId,
      relatedExceptionId: input.exception?.id,
    };
    calls.push(call);

    addEvent({
      atSim: input.decisionAtSim ?? Math.max(0, input.startedAtSim - 4),
      kind: 'reasoning',
      title: `Call decision: ${shortName(farmer)}`,
      detail: `Why this call: ${decision.summary}`,
      farmerId: farmer.id,
      farmerName: farmer.name,
      district: farmer.district,
      clusterName: farmer.clusterName,
      decision,
      followUp: input.followUp,
      callId: call.id,
    });

    addEvent({
      atSim: input.startedAtSim,
      kind: 'call',
      title: `Calling ${shortName(farmer)} · ${PURPOSE_LABELS[input.purpose]}`,
      detail: `Ringing now. Call duration ${Math.round(input.durationSim)}s (${formatSimClock(input.durationSim)} on the campaign timeline); ${farmer.phoneType} · ${farmer.clusterName}. Confirmation is recorded only after the close stage, never at the start.`,
      farmerId: farmer.id,
      farmerName: farmer.name,
      district: farmer.district,
      clusterName: farmer.clusterName,
      decision,
      followUp: input.followUp,
      callId: call.id,
    });

    addEvent({
      atSim: recordedAtSim,
      kind: 'outcome',
      title: `${OUTCOME_TITLES[outcome.status]} · ${shortName(farmer)}`,
      detail: outcome.detail,
      farmerId: farmer.id,
      farmerName: farmer.name,
      district: farmer.district,
      clusterName: farmer.clusterName,
      decision,
      followUp: input.followUp,
      callId: call.id,
      outcome: {
        status: outcome.status,
        tonnes: outcome.tonnes,
        expectedTonnes: outcome.expectedTonnes,
        action: outcome.action,
      },
      record: outcome.record,
    });

    if (input.exception) {
      addEvent({
        atSim: Number((recordedAtSim + 2).toFixed(1)),
        kind: 'exception',
        title: exceptionTitle(input.exception.type),
        detail: input.exception.detail ?? input.exception.recommendation,
        farmerId: farmer.id,
        farmerName: farmer.name,
        district: farmer.district,
        clusterName: farmer.clusterName,
        callId: call.id,
        followUp: input.exception.type === 'conflict' ? 'clarification' : input.followUp,
        exception: input.exception,
      });
    }

    return call;
  };

  const f45 = pick('F-045'); // Kano North, Tofa Corridor, Hausa, 3.50t, D+1–3
  const f43 = pick('F-043'); // Kano North, Dawakin Zone, Hausa, 2.10t, D+2–4
  const f67 = pick('F-067'); // Kano North, Dawakin Zone, Hausa, 3.25t, elevated risk, D+10–12
  const f11 = pick('F-011'); // Warri South, Effurun Gate, Pidgin, 2.32t, D+2–3
  const f44 = pick('F-044'); // Kano North, Gwarzo Road, Hausa, 3.21t, D+1–2
  const f10 = pick('F-010'); // Warri South, Udu Loop, Pidgin, 1.19t, D+2–4
  const f20 = pick('F-020'); // Kano North, Gwarzo Road, Hausa, 1.92t, D+5–7
  const f19 = pick('F-019'); // Kano North, Dawakin Zone, Hausa, 1.75t, D+6–8
  const f16 = pick('F-016'); // Enugu East, Nike Ridge, Igbo, 2.25t, D+1–3
  const f08 = pick('F-008'); // Kano North, Gwarzo Road, Hausa, 0.94t, D+4–6
  const f75 = pick('F-075'); // Ilorin West, Otan Metro, Yoruba, 3.46t, D+1–2
  const f25 = pick('F-025'); // Ilorin West, Asa North, Yoruba, 1.52t, D+4–5

  const ranked = [...districts].sort((a, b) => b.gap - a.gap);
  const topGap = ranked[0];
  const secondGap = ranked[1];
  const coverage = ranked.reduce((sum, row) => sum + row.committed, 0) / ranked.reduce((sum, row) => sum + row.demand, 0);
  const gapPhrase = (row: (typeof ranked)[number]) => row.gap > 0 ? `${row.gap.toFixed(1)}t gap` : row.gap < 0 ? `${Math.abs(row.gap).toFixed(1)}t surplus` : 'balanced';

  addEvent({
    atSim: 2,
    kind: 'reasoning',
    title: 'Campaign plan locked',
    detail: `Starting coverage is ${Math.round(coverage * 100)}%. I rank ${topGap.district} (${gapPhrase(topGap)}) and ${secondGap.district} (${gapPhrase(secondGap)}) first, then farmers whose harvest windows close soonest and whose risk flags need intervention. Calls run in parallel, staggered with at most two live at once; each call runs 60–150 seconds and confirms only after the close stage.`,
  });

  // 1. Confirmed call in Hausa — full stage sequence, recorded at close only.
  scheduleCall({
    id: 'CALL-01',
    farmer: f45,
    purpose: 'primary',
    startedAtSim: 10,
    durationSim: 96,
    decisionAtSim: 4,
    stages: {
      quantity: {
        detail: 'Farmer states 3.50 tonnes of tomato ready in the D+1–D+3 window.',
      },
      baskets: {
        detail: 'Agent checks whether the figure is in baskets; farmer confirms it is already in tonnes, so no basket conversion is needed.',
      },
      'day-gate': {
        detail: 'Farmer confirms D+1 collection and accepts the 07:00 gate slot at the plant.',
      },
      close: {
        detail: 'Agent thanks the farmer respectfully, repeats the 3.50t read-back, and closes the call. The record is written only now.',
      },
    },
    outcome: {
      status: 'confirmed',
      tonnes: 3.5,
      detail: 'Farmer confirmed 3.50t for D+1 at the 07:00 gate. The read-back and close stage completed before the record was written.',
      action: 'D+1 collection accepted at window start',
      record: confirmedRecord(3.5, 1, 0.93, [
        'Campaign call: 3.50t confirmed in Hausa after full stage sequence and close-stage read-back.',
      ]),
    },
  });

  // 2. Unreachable — ringing only, later stages skipped, aggregator escalation + retry.
  scheduleCall({
    id: 'CALL-02',
    farmer: f43,
    purpose: 'primary',
    startedAtSim: 40,
    durationSim: 68,
    decisionAtSim: 34,
    stages: {
      ringing: {
        detail: 'Ringing the feature phone for the full 68 seconds; no answer.',
      },
      greeting: { skipped: true, skipReason: 'Not reached — no answer.', detail: 'Skipped: no answer.' },
      quantity: { skipped: true, skipReason: 'Not reached — no answer.', detail: 'Skipped: no answer.' },
      baskets: { skipped: true, skipReason: 'Not reached — no answer.', detail: 'Skipped: no answer.' },
      'day-gate': { skipped: true, skipReason: 'Not reached — no answer.', detail: 'Skipped: no answer.' },
      close: {
        skipped: true,
        skipReason: 'Call ended unanswered.',
        detail: 'No quantity recorded. Aggregator escalation and one later retry are queued.',
      },
    },
    outcome: {
      status: 'unreachable',
      tonnes: 0,
      detail: 'Two dial attempts timed out. I did not guess supply. I routed the name, harvest window, and expected 2.10t to the Dawakin Zone aggregator and scheduled one retry later in this campaign.',
      action: 'Escalated to cluster aggregator; retry scheduled later in the campaign',
    },
    followUp: 'escalation',
  });

  // 3. Declined / side-sold — full call, triggers risk intervention + replacement call.
  const sideSellingException: Omit<ExceptionTask, 'status'> = {
    id: 'EX-SIDESELL-001',
    type: 'side-selling',
    farmerId: f67.id,
    farmerName: f67.name,
    district: f67.district,
    clusterName: f67.clusterName,
    issue: 'Declined / side-sold: farmer says a side-seller offered a higher price',
    detail: `Farmer declined the plant offer on a campaign call. Baseline risk score was ${Math.round(riskScore(f67) * 100)}% (payment delay + missed confirmation + price-gap exposure). The agent recommends an early collection and a loyalty reward to try to win the supply back, and has already scheduled a replacement call.`,
    tonnesAtStake: f67.expectedYieldTonnes,
    recommendation: 'Approve early collection + ₦2,500 loyalty reward to try to win the supply back, or dismiss and rely on the replacement call.',
    rewardAmount: 2500,
    harvestDay: f67.harvestWindow.startDay,
  };

  scheduleCall({
    id: 'CALL-03',
    farmer: f67,
    purpose: 'primary',
    startedAtSim: 118,
    durationSim: 88,
    decisionAtSim: 112,
    stages: {
      quantity: {
        detail: 'Farmer says a side-seller has already offered a higher price and he will not sell to the plant at the contract price.',
      },
      baskets: {
        detail: 'No basket conversion — farmer is holding stock for the side-seller. Agent does not argue.',
      },
      'day-gate': {
        detail: 'Farmer declines a collection window for the plant.',
      },
      close: {
        detail: 'Agent thanks the farmer respectfully, does not pressure him, and closes the call. Declined/side-sold outcome recorded; risk intervention queued.',
      },
    },
    outcome: {
      status: 'declined',
      tonnes: 0,
      detail: 'Farmer declined and said a side-seller offered a higher price. No tonnes are counted. The agent queued a human side-selling intervention and scheduled a replacement call in Kano North.',
      action: 'Risk intervention queued; replacement call scheduled in Kano North',
    },
    exception: sideSellingException,
    followUp: 'replacement',
  });

  // 4. Partial quantity — records only the confirmed part, triggers gap search.
  scheduleCall({
    id: 'CALL-04',
    farmer: f11,
    purpose: 'primary',
    startedAtSim: 150,
    durationSim: 102,
    decisionAtSim: 146,
    stages: {
      quantity: {
        detail: 'Farmer says only 1.40t is ready for the plant; the rest of the expected 2.32t is not ready yet.',
      },
      baskets: {
        detail: 'Farmer gives tonnes directly. Agent clarifies that no basket weight is needed and reads back 1.40t.',
      },
      'day-gate': {
        detail: 'Farmer confirms D+2 and accepts the 08:00 gate slot.',
      },
      close: {
        detail: 'Agent thanks the farmer and closes the call. Only 1.40t is recorded; the 0.92t shortfall triggers a gap search.',
      },
    },
    outcome: {
      status: 'partial',
      tonnes: 1.4,
      detail: 'Farmer confirmed 1.40t of the expected 2.32t for D+2. The 1.40t is recorded after close; the 0.92t shortfall triggers a gap search in Warri South.',
      action: 'Record 1.40t; search Warri South for the 0.92t gap',
      record: confirmedRecord(1.4, 2, 0.9, [
        'Campaign call: partial quantity — 1.40t confirmed in Pidgin of 2.32t expected; shortfall triggers gap search.',
      ]),
    },
    followUp: 'gap-fill',
  });

  // 5. Replacement call after decline.
  scheduleCall({
    id: 'CALL-05',
    farmer: f44,
    purpose: 'replacement',
    startedAtSim: 230,
    durationSim: 84,
    decisionAtSim: 224,
    decisionNote: 'Replacement call after F-067 declined/side-sold; Gwarzo Road farmer has an open D+1–D+2 window.',
    relatedCallId: 'CALL-03',
    stages: {
      quantity: { detail: 'Farmer states 3.21 tonnes ready for D+1–D+2.' },
      baskets: { detail: 'Farmer confirms the figure is in tonnes; agent reads back 3.21t.' },
      'day-gate': { detail: 'Farmer accepts D+1 collection and the 09:00 gate slot.' },
      close: { detail: 'Agent thanks the farmer respectfully and closes the call; 3.21t is written only now.' },
    },
    outcome: {
      status: 'confirmed',
      tonnes: 3.21,
      detail: 'Replacement call confirmed 3.21t for D+1 after the earlier decline. The replacement more than covers the declined 3.25t expected in Kano North.',
      action: 'Replacement call recovered 3.21t in Kano North',
      record: confirmedRecord(3.21, 1, 0.92, [
        'Replacement call: 3.21t confirmed in Hausa after F-067 declined/side-sold.',
      ]),
    },
    followUp: 'replacement',
  });

  // 6. Gap-fill call after partial.
  scheduleCall({
    id: 'CALL-06',
    farmer: f10,
    purpose: 'gap-fill',
    startedAtSim: 270,
    durationSim: 90,
    decisionAtSim: 264,
    decisionNote: 'Gap-fill call after F-011 confirmed only 1.40t of 2.32t; Udu Loop farmer has an open D+2–D+4 window.',
    relatedCallId: 'CALL-04',
    stages: {
      quantity: { detail: 'Farmer states 1.19 tonnes ready for D+2–D+4.' },
      baskets: { detail: 'Farmer confirms tonnes, not baskets; agent reads back 1.19t.' },
      'day-gate': { detail: 'Farmer accepts D+2 collection and the 10:00 gate slot.' },
      close: { detail: 'Agent thanks the farmer respectfully and closes the call; 1.19t is written only now.' },
    },
    outcome: {
      status: 'confirmed',
      tonnes: 1.19,
      detail: 'Gap-fill call confirmed 1.19t for D+2, closing the 0.92t shortfall from the partial call and adding a small surplus.',
      action: 'Gap-fill call closes the 0.92t shortfall; 1.19t added',
      record: confirmedRecord(1.19, 2, 0.92, [
        'Gap-fill call: 1.19t confirmed in Pidgin after partial quantity on F-011.',
      ]),
    },
    followUp: 'gap-fill',
  });

  // 7. Callback later — first call asks for a callback, later call confirms.
  scheduleCall({
    id: 'CALL-07',
    farmer: f20,
    purpose: 'primary',
    startedAtSim: 320,
    durationSim: 64,
    decisionAtSim: 314,
    stages: {
      quantity: {
        detail: 'Farmer is in the market and asks the agent to call back later; callback requested for campaign time 09:26 (t=566).',
      },
      baskets: { skipped: true, skipReason: 'Deferred to scheduled callback.', detail: 'Skipped: deferred to callback.' },
      'day-gate': { skipped: true, skipReason: 'Deferred to scheduled callback.', detail: 'Skipped: deferred to callback.' },
      close: {
        detail: 'Agent respects the request, confirms the callback time, and closes the call. No quantity is recorded now; callback rescheduled.',
      },
    },
    outcome: {
      status: 'callback',
      tonnes: 0,
      detail: 'Farmer asked to be called back later. No quantity is counted. The agent rescheduled a callback for campaign time 09:26 (t=566) and kept the original harvest window in view.',
      action: 'Callback scheduled for campaign time 09:26; no quantity recorded yet',
      followUpCallId: 'CALL-12',
    },
    followUp: 'callback',
  });

  // 8. Conflict — conflicting quantity, excluded, clarification task.
  const conflictException: Omit<ExceptionTask, 'status'> = {
    id: 'EX-CONFLICT-002',
    type: 'conflict',
    farmerId: f19.id,
    farmerName: f19.name,
    district: f19.district,
    clusterName: f19.clusterName,
    issue: 'Conflicting quantities: earlier call 1.75t versus this call 2.60t',
    detail: 'No tonnes are counted while the two values disagree. Approving counts the conservative 1.75t read-back; dismissing keeps the supply excluded until the aggregator reweighs.',
    tonnesAtStake: 1.75,
    recommendation: 'Approve 1.75t after read-back, or dismiss until the aggregator reweighs.',
    harvestDay: f19.harvestWindow.startDay,
  };

  scheduleCall({
    id: 'CALL-08',
    farmer: f19,
    purpose: 'primary',
    startedAtSim: 366,
    durationSim: 108,
    decisionAtSim: 360,
    stages: {
      quantity: {
        detail: 'Farmer says 2.60t. An earlier record for this farmer says 1.75t. Agent reads both numbers back and asks which is correct.',
      },
      baskets: {
        detail: 'Farmer says tonnes, not baskets. The quantity disagreement remains unresolved.',
      },
      'day-gate': {
        detail: 'Farmer confirms D+6, but the quantity conflict is still open.',
      },
      close: {
        detail: 'Agent does not choose a number. It closes the call, creates a conflict record with 0t counted, and queues a clarification task for a human.',
      },
    },
    outcome: {
      status: 'conflict',
      tonnes: 2.6,
      detail: 'Two calls gave different quantities (1.75t versus 2.60t). I excluded both values from counted supply and opened a clarification task for human approval.',
      action: 'Clarification task queued; 0t counted',
      record: {
        tonnes: 2.6,
        harvestDay: f19.harvestWindow.startDay,
        status: 'conflict',
        confidence: 0.62,
        notes: ['Campaign call: duplicate calls disagreed (1.75t versus 2.60t). Excluded until clarification.'],
        countsTowardVerdict: false,
      },
    },
    exception: conflictException,
    followUp: 'clarification',
  });

  // 9. Confirmed in Igbo — overlaps the conflict call.
  scheduleCall({
    id: 'CALL-09',
    farmer: f16,
    purpose: 'primary',
    startedAtSim: 390,
    durationSim: 82,
    decisionAtSim: 384,
    decisionNote: 'Reinforcement call: keeps the high-coverage Enugu East district from becoming tomorrow’s bottleneck.',
    stages: {
      quantity: { detail: 'Farmer states 2.25 tonnes ready for D+1–D+3.' },
      baskets: { detail: 'Farmer confirms tonnes; agent reads back 2.25t.' },
      'day-gate': { detail: 'Farmer accepts D+1 collection and the 11:00 gate slot.' },
      close: { detail: 'Agent thanks the farmer respectfully in Igbo and closes the call; 2.25t is written only now.' },
    },
    outcome: {
      status: 'confirmed',
      tonnes: 2.25,
      detail: 'Farmer confirmed 2.25t for D+1. This keeps the high-coverage Enugu East district from becoming tomorrow’s bottleneck.',
      action: 'Reinforcement confirmation in Igbo',
      record: confirmedRecord(2.25, 1, 0.94, [
        'Campaign call: 2.25t confirmed in Igbo after full stage sequence.',
      ]),
    },
  });

  // 10. Retry after unreachable.
  scheduleCall({
    id: 'CALL-10',
    farmer: f43,
    purpose: 'retry',
    startedAtSim: 480,
    durationSim: 80,
    decisionAtSim: 474,
    decisionNote: 'Scheduled retry after the first call was unreachable and the aggregator was escalated.',
    relatedCallId: 'CALL-02',
    stages: {
      quantity: { detail: 'Aggregator reached the farmer by phone. Farmer confirms 1.58t of the expected 2.10t for D+2–D+4.' },
      baskets: { detail: 'Farmer confirms tonnes, not baskets; agent reads back 1.58t.' },
      'day-gate': { detail: 'Farmer accepts D+2 collection and the 12:00 gate slot.' },
      close: { detail: 'Agent thanks the farmer respectfully and closes the call; 1.58t is written only now.' },
    },
    outcome: {
      status: 'confirmed',
      tonnes: 1.58,
      detail: 'Aggregator escalation reached the farmer. Farmer confirmed 1.58t for D+2 on the single scheduled retry.',
      action: 'Confirmed on scheduled retry after aggregator escalation',
      record: confirmedRecord(1.58, 2, 0.88, [
        'Campaign retry: aggregator escalation succeeded; 1.58t confirmed for D+2.',
      ]),
    },
    followUp: 'retry',
  });

  // 11. Basket clarification — explicit basket weight confirmation.
  scheduleCall({
    id: 'CALL-11',
    farmer: f08,
    purpose: 'primary',
    startedAtSim: 492,
    durationSim: 104,
    decisionAtSim: 486,
    stages: {
      quantity: { detail: 'Farmer says 52 tomato baskets.' },
      baskets: {
        detail: 'Agent asks the basket weight. Farmer confirms 18kg per basket. Agent reads back 52 × 18kg = 0.936t and asks for confirmation.',
      },
      'day-gate': { detail: 'Farmer confirms D+4 collection and the 13:00 gate slot.' },
      close: { detail: 'Agent thanks the farmer respectfully and closes the call; the converted 0.936t is written only now.' },
    },
    outcome: {
      status: 'confirmed',
      tonnes: 0.936,
      detail: 'Farmer confirmed 52 baskets at 18kg each. The agent read back 0.936t and recorded it only after the close stage.',
      action: 'Basket weight confirmed: 52 × 18kg = 0.936t',
      record: {
        ...confirmedRecord(0.936, 4, 0.91, [
          'Campaign call: 52 baskets × 18kg = 0.936t confirmed in Hausa after basket clarification and close-stage read-back.',
        ]),
        basketConfirmed: true,
      },
    },
  });

  // 12. Rescheduled callback that confirms.
  scheduleCall({
    id: 'CALL-12',
    farmer: f20,
    purpose: 'callback',
    startedAtSim: 566,
    durationSim: 76,
    decisionAtSim: 560,
    decisionNote: 'Rescheduled callback requested by the farmer during the earlier call (campaign time 09:26).',
    relatedCallId: 'CALL-07',
    stages: {
      quantity: { detail: 'Farmer now confirms 1.60t of the expected 1.92t for D+5–D+7.' },
      baskets: { detail: 'Farmer confirms tonnes, not baskets; agent reads back 1.60t.' },
      'day-gate': { detail: 'Farmer accepts D+5 collection and the 14:00 gate slot.' },
      close: { detail: 'Agent thanks the farmer respectfully and closes the callback; 1.60t is written only now.' },
    },
    outcome: {
      status: 'confirmed',
      tonnes: 1.6,
      detail: 'The rescheduled callback reached the farmer at the promised campaign time. Farmer confirmed 1.60t for D+5.',
      action: 'Callback kept; 1.60t confirmed for D+5',
      record: confirmedRecord(1.6, 5, 0.9, [
        'Rescheduled callback: 1.60t confirmed in Hausa for D+5.',
      ]),
    },
    followUp: 'callback',
  });

  // 13. Confirmed in Yoruba — elder-register greeting, full stage sequence.
  scheduleCall({
    id: 'CALL-13',
    farmer: f75,
    purpose: 'primary',
    startedAtSim: 604,
    durationSim: 94,
    decisionAtSim: 598,
    stages: {
      quantity: { detail: 'Farmer states 3.46 tonnes ready for D+1–D+2.' },
      baskets: { detail: 'Farmer confirms tonnes; agent reads back 3.46t in respectful Yoruba.' },
      'day-gate': { detail: 'Farmer accepts D+1 collection and the 15:00 gate slot.' },
      close: { detail: 'Agent thanks the elder respectfully in Yoruba and closes the call; 3.46t is written only now.' },
    },
    outcome: {
      status: 'confirmed',
      tonnes: 3.46,
      detail: 'Farmer confirmed 3.46t for D+1 after the respectful Yoruba elder-register greeting and full read-back.',
      action: 'D+1 confirmation in Yoruba with elder-register greeting',
      record: confirmedRecord(3.46, 1, 0.94, [
        'Campaign call: 3.46t confirmed in Yoruba after respectful elder-register greeting and full stage sequence.',
      ]),
    },
  });

  // 14. Price/reward request — human approval, no counted tonnes until approved.
  const priceException: Omit<ExceptionTask, 'status'> = {
    id: 'EX-PRICE-003',
    type: 'price-reward',
    farmerId: f25.id,
    farmerName: f25.name,
    district: f25.district,
    clusterName: f25.clusterName,
    issue: 'Price/reward request: ₦2,000 transport support',
    detail: 'Farmer confirmed 1.52t but will hold it for the plant only if transport support is approved. The agent did not promise anything; 0t is counted until a human decides.',
    tonnesAtStake: 1.52,
    recommendation: 'Approve the ₦2,000 reward to hold 1.52t, or dismiss and hold at standard terms.',
    rewardAmount: 2000,
    harvestDay: f25.harvestWindow.startDay,
  };

  scheduleCall({
    id: 'CALL-14',
    farmer: f25,
    purpose: 'primary',
    startedAtSim: 644,
    durationSim: 86,
    decisionAtSim: 638,
    stages: {
      quantity: {
        detail: 'Farmer confirms 1.52t but asks for ₦2,000 transport support before holding the supply for the plant.',
      },
      baskets: { detail: 'No baskets; agent reads back 1.52t and notes the support request.' },
      'day-gate': { detail: 'Farmer will hold the D+4 window only if support is approved; 16:00 gate noted.' },
      close: {
        detail: 'Agent does not promise support, thanks the farmer respectfully, and closes the call. 0t counted; human approval queued.',
      },
    },
    outcome: {
      status: 'price-reward',
      tonnes: 1.52,
      detail: 'Farmer confirmed 1.52t but asked for ₦2,000 transport support. The agent did not promise it; the request is queued for human approval and 0t is counted until then.',
      action: 'Approval needed: ₦2,000 price/reward support; 0t counted',
    },
    exception: priceException,
    followUp: 'clarification',
  });

  // Follow-up reasoning events.
  addEvent({
    atSim: 110,
    kind: 'reasoning',
    title: `Unreachable → aggregator escalation: ${shortName(f43)}`,
    detail: 'Two dial attempts timed out. I did not guess supply. I routed the name, harvest window, and expected 2.10t to the Dawakin Zone aggregator and scheduled one retry for campaign time 08:00 (t=480).',
    farmerId: f43.id,
    farmerName: f43.name,
    district: f43.district,
    clusterName: f43.clusterName,
    followUp: 'escalation',
    relatedEventId: 'CALL-02',
  });

  addEvent({
    atSim: 210,
    kind: 'reasoning',
    title: `Declined / side-sold → risk intervention + replacement: ${shortName(f67)}`,
    detail: `Farmer declined because a side-seller offered a higher price. I queued a human risk intervention (early collection + ₦2,500 loyalty reward) and scheduled a replacement call to ${shortName(f44)} in Gwarzo Road at campaign t=230.`,
    farmerId: f67.id,
    farmerName: f67.name,
    district: f67.district,
    clusterName: f67.clusterName,
    followUp: 'replacement',
    relatedEventId: 'CALL-03',
  });

  addEvent({
    atSim: 258,
    kind: 'reasoning',
    title: `Partial quantity → gap search: ${shortName(f11)}`,
    detail: `Farmer confirmed 1.40t of the expected 2.32t, leaving a 0.92t shortfall. I am searching Warri South for a nearby farmer whose harvest window is still open. I selected ${shortName(f10)} in Udu Loop and start the gap-fill call at campaign t=270.`,
    farmerId: f11.id,
    farmerName: f11.name,
    district: f11.district,
    clusterName: f11.clusterName,
    followUp: 'gap-fill',
    relatedEventId: 'CALL-04',
  });

  addEvent({
    atSim: 388,
    kind: 'reasoning',
    title: `Callback rescheduled: ${shortName(f20)}`,
    detail: 'Farmer asked to be called back later. I booked the callback for campaign time 09:26 (t=566) and kept the original D+5–D+7 harvest window in view. No tonnes are counted until that callback completes.',
    farmerId: f20.id,
    farmerName: f20.name,
    district: f20.district,
    clusterName: f20.clusterName,
    followUp: 'callback',
    relatedEventId: 'CALL-07',
  });

  addEvent({
    atSim: 736,
    kind: 'reasoning',
    title: 'Pending approvals held out of verdict',
    detail: 'The conflict clarification, side-selling intervention, and price/reward request remain pending. I am holding those tonnes out of the verdict and pausing lower-marginal calls until a human decides.',
    followUp: 'clarification',
  });

  addEvent({
    atSim: 740,
    kind: 'system',
    title: 'Run complete',
    detail: 'Campaign finished: 14 staggered calls (max 2 parallel), call durations 64–108s. Outcomes: 8 confirmed, 1 partial, 1 declined/side-sold, 1 unreachable, 1 callback rescheduled, 1 conflict, 1 price/reward request. Only true approvals reached the human queue.',
  });

  const events: CampaignEvent[] = eventDrafts
    .sort((a, b) => a.atSim - b.atSim)
    .map((event, index) => ({
      ...event,
      id: `AE-${String(index + 1).padStart(3, '0')}`,
    }));

  const totalSimSeconds = events.length ? events[events.length - 1].atSim : 0;
  return {
    events,
    calls: [...calls].sort((a, b) => a.startedAtSim - b.startedAtSim),
    totalSimSeconds,
    acceleration: CAMPAIGN_ACCELERATION,
    summary: '14 staggered calls (max 2 parallel) · call durations 64–108s · accelerated timeline',
  };
}

function exceptionTitle(type: ExceptionTask['type']) {
  if (type === 'side-selling') return 'Side-selling approval needed';
  if (type === 'price-reward') return 'Price/reward approval needed';
  return 'Clarification task created';
}

export function initialExceptions(records: SupplyRecord[]): ExceptionTask[] {
  const conflict = records.find((record) => record.status === 'conflict');
  if (!conflict) return [];
  const previous = conflict.previousTonnes ?? 0;
  return [
    {
      id: 'EX-SEED-001',
      type: 'conflict',
      farmerId: conflict.farmerId,
      farmerName: conflict.farmerName,
      district: conflict.district,
      clusterName: conflict.clusterName,
      issue: `Existing seed conflict: ${previous.toFixed(2)}t versus ${conflict.tonnes.toFixed(2)}t`,
      detail: 'Seed record flagged because a second call gave a different quantity. Excluded from counted supply until a human resolves it.',
      tonnesAtStake: Number(conflict.tonnes.toFixed(2)),
      recommendation: 'Keep the value with the stronger read-back, dismiss the other, then recount trucks.',
      status: 'pending',
      recordId: conflict.id,
      harvestDay: conflict.harvestDay,
    },
  ];
}
