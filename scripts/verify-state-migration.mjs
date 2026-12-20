#!/usr/bin/env node
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const outDir = mkdtempSync(path.join(tmpdir(), 'harvestgate-state-verify-'));
const require = createRequire(import.meta.url);
const ts = require('typescript');

try {
  for (const name of ['types', 'data', 'sunday', 'storage']) {
    const source = readFileSync(path.join(root, 'lib', `${name}.ts`), 'utf8');
    const { outputText } = ts.transpileModule(source, {
      fileName: `${name}.ts`,
      compilerOptions: {
        module: ts.ModuleKind.CommonJS,
        target: ts.ScriptTarget.ES2020,
        esModuleInterop: true,
        moduleResolution: ts.ModuleResolutionKind.Node10,
      },
    });
    writeFileSync(path.join(outDir, `${name}.js`), outputText);
  }

  const data = require(path.join(outDir, 'data.js'));
  const sunday = require(path.join(outDir, 'sunday.js'));
  const storage = require(path.join(outDir, 'storage.js'));

  // rollHarvestDate must accept unknown values without throwing.
  for (const bad of [undefined, null, '', 'not-a-date', 12345, {}, [], new Date('invalid')]) {
    assert.equal(data.rollHarvestDate(bad), data.CURRENT_DATE, `rollHarvestDate must repair ${String(bad)}`);
  }
  assert.equal(data.rollHarvestDate('2026-01-05'), '2027-01-05');
  assert.equal(data.rollHarvestDate('2026-12-20'), '2026-12-20');
  assert.equal(data.rollHarvestDate('2027-01-04'), '2027-01-04');

  const seedOne = data.farmers.find((farmer) => farmer.id === 'F-0001');
  const seedTwo = data.farmers.find((farmer) => farmer.id === 'F-0002');
  assert.ok(seedOne && seedTwo, 'seed farmers must exist');

  // Old farmer rows: legacy shape missing SheetFarmer fields, minimal row, legacy name, invalid rows.
  const legacyFarmerShape = {
    id: 'F-0001',
    clusterId: 'C01',
    clusterName: 'Asa North',
    district: 'Ilorin West',
    phoneType: 'feature phone',
    language: 'Yoruba',
    farmSizeBand: '1–2 ha',
    expectedYieldTonnes: 2.1,
    harvestWindow: { startDay: 1, endDay: 3 },
    contractStatus: 'active',
    paymentDelayFlag: false,
    lastConfirmationDaysAgo: 1,
    missedConfirmations: 0,
    priceGapExposure: 0.1,
  };
  const minimalFarmer = { id: 'F-0002' };
  const legacyNameFarmer = { id: 'F-0003', dummyName: 'Chinelo Okafor (dummy)', clusterId: 'C03' };

  const oldRecords = [
    { id: 'SR-OLD-1', farmerId: 'F-001', farmerName: 'Adaeze Okafor (dummy)', tonnes: '2.5', status: 'confirmed', notes: ['Seed dummy record: voice confirmation captured.'] },
    { id: 'SR-OLD-2', farmerId: 'F-0002', status: 'needs-review', tonnes: 1.2, notes: 'single note' },
    { farmerId: 'F-0003', tonnes: 0.5 },
    { id: 'SR-BAD', farmerName: 'No farmer id' },
    null,
    'bad-row',
  ];
  const oldRewards = [
    { id: 'R1', farmerId: 'F-0001', farmerName: 'Adaeze Okafor (dummy)', amountNaira: '2500', reason: 'early', state: 'settled' },
    { farmerId: 'F-0002', amountNaira: 1000 },
    null,
  ];
  const oldExceptions = [
    {
      id: 'EX1',
      type: 'price-reward',
      farmerId: 'F-0001',
      farmerName: 'Adaeze Okafor (dummy)',
      issue: 'Seed dummy record price above ceiling',
      detail: 'Seed dummy record flagged for human review.',
      tonnesAtStake: '2',
      status: 'rejected',
      rewardAmount: '2500',
      priceAskedPerTonne: '170000',
    },
    { id: 'EX2', type: 'unknown-type', status: 'pending' },
    { id: 'EX3', type: 'conflict', status: 'approved', tonnesAtStake: 1 },
    null,
  ];
  const oldCampaignCall = {
    id: 'CALL-OLD-1',
    farmerId: 'F-0001',
    farmerName: 'Adaeze Okafor (dummy)',
    district: 'Ilorin West',
    clusterName: 'Asa North',
    language: 'Yoruba',
    phoneType: 'feature phone',
    purpose: 'primary',
    startedAtSim: 0,
    durationSim: 120,
    decision: { gapDistrict: 'Ilorin West' },
    stages: [
      { stage: 'ringing', label: 'Ringing', atSim: 0, detail: '' },
      { stage: 'greeting', label: 'Greeting', atSim: 8, detail: '' },
      { stage: 'quantity', label: 'Quantity', atSim: 24, detail: '' },
      { stage: 'baskets', label: 'Baskets', atSim: 48, detail: '' },
      { stage: 'day-gate', label: 'Gate', atSim: 80, detail: '' },
      { stage: 'close', label: 'Close', atSim: 104, detail: '' },
    ],
    outcome: { status: 'confirmed', tonnes: 2.1, expectedTonnes: 2.1, detail: 'Seed dummy record confirmed', recordedAtSim: 120 },
  };
  const oldRiskCall = {
    id: 'CALL-OLD-2',
    farmerId: 'F-0002',
    farmerName: 'Bello Bala (dummy)',
    purpose: 'gap-fill',
    startedAtSim: 120,
    durationSim: 90,
    outcome: { status: 'risk-intervention', tonnes: 0, detail: 'escalated', recordedAtSim: 210 },
  };
  const oldNeedsReviewCall = {
    id: 'CALL-OLD-3',
    farmerId: 'F-0003',
    purpose: 'callback',
    startedAtSim: 210,
    durationSim: 90,
    outcome: { status: 'needs-review', tonnes: 0, recordedAtSim: 300 },
  };

  const oldState = {
    version: 2,
    settings: { ...sunday.DEFAULT_SETTINGS, plantNeedTonnesPerWeek: 800, targetPricePerTonne: 123_456 },
    farmers: [legacyFarmerShape, minimalFarmer, legacyNameFarmer, null, 'bad-farmer', { name: 'No id' }, 42],
    records: oldRecords,
    rewards: oldRewards,
    exceptions: oldExceptions,
    calls: [oldCampaignCall, oldRiskCall, oldNeedsReviewCall, { id: 'CALL-BAD' }, null],
    simTime: 12.5,
    processedCallIds: ['CALL-OLD-1', 123, null],
    running: false,
    paused: false,
    savedAt: 123_456_789,
  };

  const migrated = storage.normalizeState(oldState);
  assert.ok(migrated, 'old v2 state must normalize instead of returning null');
  assert.equal(migrated.version, 4, 'state version must be upgraded to v4');
  assert.equal(migrated.settings.plantNeedTonnesPerWeek, 28, 'v2 legacy 800 need migrates to 28');
  assert.equal(migrated.settings.targetPricePerTonne, 123_456, 'other saved settings survive');
  assert.equal(migrated.farmers.length, 3, 'invalid farmer rows are dropped');
  assert.equal(migrated.records.length, 3, 'invalid record rows are dropped');
  assert.equal(migrated.rewards.length, 2, 'invalid reward rows are dropped');
  assert.equal(migrated.exceptions.length, 3, 'invalid exception rows are dropped');
  assert.equal(migrated.calls.length, 3, 'invalid call rows are dropped');
  assert.deepEqual(migrated.processedCallIds, ['CALL-OLD-1'], 'only string call ids survive');

  // Continuous fields are defensively defaulted for old states.
  assert.equal(migrated.weekStartedAt, 123_456_789, 'old state derives weekStartedAt from savedAt');
  assert.deepEqual(migrated.backgroundCalls, [], 'old state gets empty background calls');
  assert.deepEqual(migrated.backgroundRecords, [], 'old state gets empty background records');
  assert.deepEqual(migrated.backgroundExceptions, [], 'old state gets empty background exceptions');
  assert.equal(migrated.backgroundSimTime, 0, 'old state gets zero background clock');
  assert.equal(migrated.backgroundPrepared, false, 'old state is not background-prepared');
  assert.deepEqual(migrated.history, [], 'old state gets empty history');

  // Background fields survive normalization and invalid history rows are dropped.
  const backgroundCall = { ...oldCampaignCall, id: 'W2-CALL-001' };
  const backgroundState = storage.normalizeState({
    ...oldState,
    version: 4,
    farmers: data.farmers,
    weekStartedAt: 1_700_000_000_000,
    backgroundCalls: [backgroundCall],
    backgroundRecords: [{ id: 'SR-W2-SEED-001', farmerId: 'F-0001', tonnes: 2.5, status: 'confirmed' }],
    backgroundExceptions: [{ id: 'EX-W2-1', type: 'conflict', farmerId: 'F-0001', status: 'pending', tonnesAtStake: 2 }],
    backgroundSimTime: 321.5,
    backgroundPrepared: true,
    history: [
      { weekOffset: 0, weekStartedAt: 1_600_000_000_000, weekEndedAt: 1_700_000_000_000, needTonnes: 28, committedTonnes: 27.68, securedTonnes: 27.68, coverage: 0.9886, verdict: 'Supply secured', recordCount: 24, callCount: 19, exceptionCount: 8 },
      null,
      'bad-history',
    ],
  });
  assert.ok(backgroundState, 'background state normalizes');
  assert.equal(backgroundState.weekStartedAt, 1_700_000_000_000);
  assert.equal(backgroundState.backgroundCalls.length, 1, 'background calls survive');
  assert.equal(backgroundState.backgroundCalls[0].id, 'W2-CALL-001');
  assert.equal(backgroundState.backgroundRecords.length, 1, 'background records survive');
  assert.equal(backgroundState.backgroundExceptions.length, 1, 'background exceptions survive');
  assert.equal(backgroundState.backgroundSimTime, 321.5, 'background clock survives');
  assert.equal(backgroundState.backgroundPrepared, true, 'background prepared flag survives');
  assert.equal(backgroundState.history.length, 1, 'invalid history rows are dropped');
  assert.equal(backgroundState.history[0].securedTonnes, 27.68, 'history secured tonnes survive');
  assert.equal(backgroundState.history[0].verdict, 'Supply secured', 'history verdict survives');

  const [farmerOne, farmerTwo, farmerLegacyId] = migrated.farmers;
  assert.equal(farmerOne.id, 'F-0001');
  assert.equal(farmerOne.name, seedOne.name, 'missing name merges from seed by id');
  assert.equal(farmerOne.phone, seedOne.phone, 'missing phone merges from seed by id');
  assert.equal(farmerOne.crop, 'Tomato');
  assert.ok(farmerOne.expectedBaskets > 0, 'missing expectedBaskets is derived');
  assert.equal(farmerOne.basketKg, seedOne.basketKg, 'missing basketKg merges from seed');
  assert.equal(farmerOne.harvestDate, seedOne.harvestDate, 'missing harvestDate merges from seed');
  assert.equal(farmerOne.harvestWindow.startDay, 1);
  assert.equal(farmerOne.harvestWindow.endDay, 3);

  assert.equal(farmerTwo.id, 'F-0002');
  assert.equal(farmerTwo.name, seedTwo.name);
  assert.equal(farmerTwo.district, seedTwo.district);
  assert.equal(farmerTwo.language, seedTwo.language);
  assert.equal(farmerTwo.phone, seedTwo.phone);
  assert.equal(farmerTwo.crop, seedTwo.crop);
  assert.equal(farmerTwo.harvestWindow.startDay, seedTwo.harvestWindow.startDay);
  assert.equal(farmerTwo.harvestDate, seedTwo.harvestDate);

  assert.equal(farmerLegacyId.id, 'F-0003');
  assert.equal(farmerLegacyId.name, 'Chinelo Okafor', 'legacy parenthetical suffix is cleaned');
  assert.ok(!/dummy|demo/i.test(farmerLegacyId.name), 'restored name has no placeholder label');
  assert.equal(farmerLegacyId.phone, data.farmers.find((farmer) => farmer.id === 'F-0003').phone, 'missing fields merge from seed F-0003');

  for (const farmer of migrated.farmers) {
    for (const key of ['id', 'name', 'clusterId', 'clusterName', 'district', 'phone', 'crop', 'harvestDate']) {
      assert.equal(typeof farmer[key], 'string', `${farmer.id}.${key} must be a string`);
      assert.ok(farmer[key].length > 0, `${farmer.id}.${key} must not be empty`);
    }
    assert.ok(['Yoruba', 'Hausa', 'Igbo', 'Pidgin'].includes(farmer.language), 'valid language');
    assert.ok(['Ilorin West', 'Enugu East', 'Kano North', 'Warri South'].includes(farmer.district), 'valid district');
    assert.ok(Number.isFinite(farmer.harvestWindow.startDay), 'numeric harvestWindow.startDay');
    assert.ok(Number.isFinite(farmer.harvestWindow.endDay), 'numeric harvestWindow.endDay');
    assert.ok(Number.isFinite(farmer.expectedYieldTonnes), 'numeric expectedYieldTonnes');
    assert.ok(Number.isFinite(farmer.expectedBaskets), 'numeric expectedBaskets');
    assert.ok(Number.isFinite(farmer.basketKg) && farmer.basketKg > 0, 'positive basketKg');
    assert.match(farmer.harvestDate, /^\d{4}-\d{2}-\d{2}$/, 'ISO harvestDate');
    assert.doesNotThrow(() => data.rollHarvestDate(farmer.harvestDate));
    assert.equal(typeof sunday.farmerSheetStatus(farmer, undefined), 'string');
  }
  assert.ok(Array.isArray(sunday.dueThisWeek(migrated.farmers)), 'dueThisWeek survives repaired farmers');

  const [recordOne, recordTwo, recordThree] = migrated.records;
  assert.equal(recordOne.id, 'SR-OLD-1');
  assert.equal(recordOne.farmerId, 'F-0001', 'legacy F-001 record id canonicalizes to seed F-0001');
  assert.equal(recordOne.tonnes, 2.5, 'numeric string tonnes repaired');
  assert.equal(recordOne.status, 'confirmed');
  assert.equal(recordOne.countsTowardVerdict, true);
  assert.equal(recordOne.farmerName, 'Adaeze Okafor');
  assert.ok(!/dummy|demo/i.test(recordOne.farmerName), 'restored record name is clean');
  assert.ok(Number.isFinite(recordOne.harvestDay) && recordOne.harvestDay >= 1 && recordOne.harvestDay <= 365);
  assert.ok(recordOne.windowLabel.length > 0);
  assert.deepEqual(recordOne.notes, ['Seed record: voice confirmation captured.'], 'legacy placeholder words cleaned from notes');
  assert.ok(Number.isFinite(recordOne.createdAt));

  assert.equal(recordTwo.id, 'SR-OLD-2');
  assert.equal(recordTwo.status, 'needs_review', 'legacy needs-review status repaired');
  assert.deepEqual(recordTwo.notes, ['single note'], 'single note string repaired to array');
  assert.equal(recordTwo.countsTowardVerdict, false);

  assert.match(recordThree.id, /^SR-RESTORED-/, 'missing record id repaired');
  assert.equal(recordThree.tonnes, 0.5);
  assert.equal(recordThree.status, 'needs_review');
  assert.equal(recordThree.countsTowardVerdict, false);

  const repairedVerdict = sunday.settingsVerdict(migrated.records, migrated.settings);
  assert.equal(repairedVerdict.needTonnes, 28);
  assert.equal(repairedVerdict.committedTonnes, 2.5, 'confirmed repaired record counts toward verdict');
  assert.doesNotThrow(() => sunday.buildOperations(migrated.records, migrated.settings));

  assert.equal(migrated.rewards[0].amountNaira, 2500, 'reward amount repaired to number');
  assert.equal(migrated.rewards[0].farmerName, 'Adaeze Okafor');
  assert.equal(migrated.rewards[1].farmerName, seedTwo.name, 'reward farmer name merges from seed');
  assert.equal(migrated.rewards[1].state, 'settled');

  assert.equal(migrated.exceptions[0].status, 'dismissed', 'legacy rejected status maps to dismissed');
  assert.equal(migrated.exceptions[0].tonnesAtStake, 2);
  assert.equal(migrated.exceptions[0].rewardAmount, 2500);
  assert.equal(migrated.exceptions[0].priceAskedPerTonne, 170000);
  assert.equal(migrated.exceptions[0].issue, 'Seed record price above ceiling');
  assert.equal(migrated.exceptions[0].detail, 'Seed record flagged for human review.');
  assert.equal(migrated.exceptions[1].type, 'conflict', 'unknown exception type repaired');
  assert.equal(migrated.exceptions[1].status, 'pending');
  assert.ok(migrated.exceptions[1].issue.length > 0);
  assert.equal(migrated.exceptions[2].status, 'approved');

  const [callOne, callTwo, callThree] = migrated.calls;
  assert.equal(callOne.id, 'CALL-OLD-1');
  assert.equal(callOne.purpose, 'due this week');
  assert.equal(callOne.farmerName, 'Adaeze Okafor');
  assert.equal(callOne.language, 'Yoruba');
  assert.equal(callOne.district, 'Ilorin West');
  assert.equal(callOne.clusterName, 'Asa North');
  assert.ok(Number.isInteger(callOne.lane) && callOne.lane >= 0 && callOne.lane <= 3);
  assert.ok(callOne.agentName.length > 0);
  assert.deepEqual(callOne.stages.map((stage) => stage.id), ['ringing', 'greeting', 'quantity', 'haggle', 'day-gate', 'close']);
  assert.ok(callOne.stages.every((stage) => Number.isFinite(stage.atSim) && stage.label.length > 0));
  assert.ok(callOne.stages.every((stage, index) => index === 0 || stage.atSim >= callOne.stages[index - 1].atSim));
  assert.ok(Array.isArray(callOne.transcript));
  assert.equal(typeof callOne.extraction, 'object');
  for (const key of ['baskets', 'basketKg', 'tonnes', 'harvestDay', 'gateSlotHour', 'priceAskedPerTonne', 'priceCounterPerTonne', 'priceAgreedPerTonne']) {
    assert.ok(key in callOne.extraction, `extraction.${key} exists`);
  }
  assert.equal(callOne.outcome.status, 'confirmed');
  assert.equal(callOne.outcome.tonnes, 2.1);
  assert.equal(callOne.outcome.recordedAtSim, 120);
  // Pricing repair fills a settled price at/below ceiling so restored
  // confirmed calls never render an undefined price.
  assert.ok(Number.isFinite(callOne.outcome.priceAgreedPerTonne) && callOne.outcome.priceAgreedPerTonne <= 165000);
  assert.match(callOne.outcome.detail, /confirmed 2\.10t at ₦[\d,]+\/t/);
  assert.equal(callOne.extraction.tonnes, 2.1);
  assert.ok(callOne.extraction.baskets > 0, 'baskets derived from repaired tonnes and seed basketKg');

  assert.equal(callTwo.purpose, 'gap fill');
  assert.equal(callTwo.outcome.status, 'escalated', 'legacy risk-intervention outcome maps to escalated');
  assert.equal(callTwo.farmerName, 'Bello Bala', 'restored call name is cleaned');
  assert.equal(callTwo.stages.length, 6);
  assert.equal(callThree.purpose, 'callback');
  assert.equal(callThree.outcome.status, 'conflict', 'legacy needs-review outcome maps to conflict');
  assert.equal(callThree.stages.length, 6);

  assert.equal(sunday.callStatusAt(callOne, 0), 'ringing');
  assert.equal(sunday.callStatusAt(callOne, 50), 'haggling');
  assert.equal(sunday.callStatusAt(callOne, 130), 'confirmed');
  assert.doesNotThrow(() => sunday.callOutcomeRecord(callOne, farmerOne, Date.UTC(2026, 0, 5)));

  // Old v1 plan.calls and processedEventIds migrate too.
  const v1State = {
    version: 1,
    settings: { ...sunday.DEFAULT_SETTINGS, plantNeedTonnesPerWeek: 800 },
    records: oldRecords,
    rewards: oldRewards,
    exceptions: oldExceptions,
    campaignState: 'complete',
    simTime: 300,
    plan: { events: [], calls: [oldCampaignCall], totalSimSeconds: 300, acceleration: 12, summary: '' },
    processedEventIds: ['event-1', 'event-2'],
    savedAt: 1,
  };
  const v1Migrated = storage.normalizeState(v1State);
  assert.ok(v1Migrated, 'v1 state must normalize');
  assert.equal(v1Migrated.version, 4);
  assert.equal(v1Migrated.settings.plantNeedTonnesPerWeek, 28);
  assert.equal(v1Migrated.farmers.length, data.farmers.length, 'missing farmers fall back to the seed calendar');
  assert.equal(v1Migrated.calls.length, 1, 'plan.calls migrates to calls');
  assert.equal(v1Migrated.calls[0].id, 'CALL-OLD-1');
  assert.equal(v1Migrated.records[0].farmerId, 'F-0001', 'legacy F-001 record aligns with seed F-0001');
  assert.deepEqual(v1Migrated.processedCallIds, ['event-1', 'event-2']);
  assert.equal(v1Migrated.running, false);

  // v3 partial farmer rows are repaired too.
  const seedFour = data.farmers.find((farmer) => farmer.id === 'F-0004');
  const v3Partial = storage.normalizeState({
    version: 3,
    settings: sunday.DEFAULT_SETTINGS,
    farmers: [{ id: 'F-0004' }],
    records: [],
    rewards: [],
    exceptions: [],
    calls: [],
  });
  assert.equal(v3Partial.version, 4);
  assert.equal(v3Partial.farmers[0].name, seedFour.name);
  assert.equal(v3Partial.farmers[0].phone, seedFour.phone);
  assert.equal(v3Partial.farmers[0].crop, seedFour.crop);
  assert.equal(v3Partial.farmers[0].harvestDate, seedFour.harvestDate);

  // Empty, missing, or fully invalid farmers recover the seed calendar.
  for (const farmers of [undefined, [], [null, 'bad', { name: 'no id' }]]) {
    const recovered = storage.normalizeState({
      version: 3,
      farmers,
      records: [],
      rewards: [],
      exceptions: [],
      calls: [],
    });
    assert.ok(recovered);
    assert.equal(recovered.farmers.length, data.farmers.length, 'farmer fallback restores the seed calendar');
  }

  // v3 intentional 800 must survive the v4 bump; v2 custom 50 must survive.
  const v3Intentional = storage.normalizeState({
    version: 3,
    settings: { ...sunday.DEFAULT_SETTINGS, plantNeedTonnesPerWeek: 800 },
    farmers: [],
    records: [],
    rewards: [],
    exceptions: [],
    calls: [],
  });
  assert.equal(v3Intentional.version, 4);
  assert.equal(v3Intentional.settings.plantNeedTonnesPerWeek, 800);

  const v2Custom = storage.normalizeState({
    version: 2,
    settings: { ...sunday.DEFAULT_SETTINGS, plantNeedTonnesPerWeek: 50 },
    farmers: [],
    records: [],
    rewards: [],
    exceptions: [],
    calls: [],
  });
  assert.equal(v2Custom.settings.plantNeedTonnesPerWeek, 50);

  // Non-state payloads stay rejected.
  assert.equal(storage.normalizeState(null), null);
  assert.equal(storage.normalizeState(42), null);
  assert.equal(storage.normalizeState('text'), null);
  assert.equal(storage.normalizeState({ foo: 'bar' }), null);

  // Normalized state round-trips through JSON and normalizes idempotently.
  const roundTrip = storage.normalizeState(JSON.parse(JSON.stringify(migrated)));
  assert.ok(roundTrip);
  assert.equal(roundTrip.version, 4);
  assert.equal(roundTrip.farmers.length, migrated.farmers.length);
  assert.equal(roundTrip.records.length, migrated.records.length);
  assert.equal(roundTrip.calls.length, migrated.calls.length);

  console.log('HarvestGate state migration verification');
  console.log(`- Seed farmers: ${data.farmers.length}`);
  console.log(`- Repaired farmers: ${migrated.farmers.length}; records: ${migrated.records.length}; rewards: ${migrated.rewards.length}; exceptions: ${migrated.exceptions.length}; calls: ${migrated.calls.length}`);
  console.log(`- Version bump: 2 → ${migrated.version}; legacy need 800 → ${migrated.settings.plantNeedTonnesPerWeek}`);
  console.log(`- Repaired verdict committed: ${repairedVerdict.committedTonnes}t / ${repairedVerdict.needTonnes}t`);
  console.log('- rollHarvestDate(unknown) returns safe current date');
  console.log(`- Continuous defaults: weekStartedAt=${migrated.weekStartedAt}, background prepared=${migrated.backgroundPrepared}, history=${migrated.history.length}`);
  console.log('PASS');
} finally {
  rmSync(outDir, { recursive: true, force: true });
}
