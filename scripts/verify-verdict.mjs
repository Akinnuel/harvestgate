#!/usr/bin/env node
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const outDir = mkdtempSync(path.join(tmpdir(), 'harvestgate-verify-'));
const require = createRequire(import.meta.url);
const ts = require('typescript');

const round2 = (value) => Math.round((value + Number.EPSILON) * 100) / 100;
const pct = (value) => `${(value * 100).toFixed(1)}%`;

try {
  // Transpile the real lib modules with the repo's TypeScript install (no child process, no extra deps).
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

  // Scale and seed numbers.
  assert.equal(sunday.DEFAULT_SETTINGS.plantNeedTonnesPerWeek, 28, 'default plant need must be 28t');
  const due = sunday.dueThisWeek(data.farmers);
  const duePotential = round2(due.reduce((sum, farmer) => sum + farmer.expectedYieldTonnes, 0));
  assert.equal(due.length, 20, 'due-week farmer count');
  assert.equal(duePotential, 41.24, 'due-week potential tonnes');

  const settings = { ...sunday.DEFAULT_SETTINGS };
  const initial = sunday.initialSundayRecords();
  const initialVerdict = sunday.settingsVerdict(initial, settings);
  assert.equal(initial.some((record) => record.status === 'partial'), false, 'initial records have no partial status');
  assert.equal(initialVerdict.needTonnes, 28);
  assert.equal(initialVerdict.committedTonnes, 10.89, 'initial confirmed committed tonnes');
  assert.equal(round2(initialVerdict.coverage), round2(10.89 / 28));
  assert.equal(initialVerdict.gapTonnes, 17.11);
  assert.equal(initialVerdict.autoTrigger, true, 'initial coverage below 85% should auto-start');

  // District arithmetic: shares sum to 1, demand allocations sum to plant need, committed sums to the
  // verdict, and signed district gaps (demand - committed) sum to the overall gap with surplus offset.
  const shareSum = Object.values(data.DISTRICT_DEMAND_SHARE).reduce((sum, share) => sum + share, 0);
  assert.equal(round2(shareSum), 1, 'district demand shares must sum to 1');
  const checkDistrictBalance = (label, sourceRecords, expectedVerdict) => {
    const rows = sunday.settingsDistrictRows(sourceRecords, settings);
    const demandSum = round2(rows.reduce((sum, row) => sum + row.demand, 0));
    const committedSum = round2(rows.reduce((sum, row) => sum + row.committed, 0));
    const signedGapSum = round2(rows.reduce((sum, row) => sum + row.gap, 0));
    assert.equal(rows.length, data.DISTRICTS.length, `${label}: one row per district`);
    assert.equal(demandSum, round2(expectedVerdict.needTonnes), `${label}: district demand allocations must sum to plant need`);
    assert.equal(committedSum, round2(expectedVerdict.committedTonnes), `${label}: district committed must sum to verdict committed`);
    assert.equal(signedGapSum, round2(expectedVerdict.gapTonnes), `${label}: district signed gaps must sum to overall gap`);
    return rows;
  };
  const initialDistrictRows = checkDistrictBalance('initial', initial, initialVerdict);

  // Deterministic campaign from planCampaign: primary due-week queue + backup gap-fill wave.
  assert.equal(sunday.SATIABLE_COVERAGE_THRESHOLD, 0.95, 'satiable coverage threshold must be 95%');
  const queue = due.filter((farmer) => {
    const existing = initial.find((record) => record.farmerId === farmer.id);
    return !existing || !['confirmed', 'partial'].includes(existing.status);
  });
  assert.equal(queue.length, 15, 'campaign queue size');
  assert.equal(sunday.orchestrateCalls(queue, settings).calls.length, queue.length, 'orchestrateCalls should still plan the primary queue');

  const planned = sunday.planCampaign(data.farmers, initial, settings);
  const { calls, exceptions, primaryCalls, backupCalls } = planned;
  assert.equal(primaryCalls.length, 15, 'primary due-week queue size');
  assert.ok(backupCalls.length > 0, 'campaign must add backup gap-fill calls to reach 95%');
  assert.equal(calls.length, primaryCalls.length + backupCalls.length, 'call count includes primary + backup');
  calls.forEach((call, index) => {
    assert.equal(call.id, `CALL-${String(index + 1).padStart(3, '0')}`, 'call IDs must continue sequentially');
  });
  const backupFarmers = backupCalls.map((call) => {
    const farmer = data.farmers.find((item) => item.id === call.farmerId);
    assert.ok(farmer, `farmer for ${call.id}`);
    assert.equal(call.purpose, 'gap fill', 'backup calls must be gap fill');
    assert.ok(farmer.harvestWindow.startDay >= 8 && farmer.harvestWindow.startDay <= 14, 'backup farmer must start harvest D+8-14');
    return farmer;
  });
  for (let index = 1; index < backupFarmers.length; index += 1) {
    const previous = backupFarmers[index - 1];
    const current = backupFarmers[index];
    assert.ok(
      previous.harvestWindow.startDay < current.harvestWindow.startDay ||
      (previous.harvestWindow.startDay === current.harvestWindow.startDay && previous.expectedYieldTonnes >= current.expectedYieldTonnes),
      'backup queue must be sorted by startDay then expectedYield desc',
    );
  }
  const primaryEnd = Math.max(...primaryCalls.map((call) => call.outcome.recordedAtSim));
  for (const call of backupCalls) {
    assert.ok(call.startedAtSim >= primaryEnd, `${call.id} must start after the primary wave frees lanes`);
  }
  for (let lane = 0; lane < sunday.AGENT_LANES; lane += 1) {
    const laneCalls = calls
      .filter((call) => call.lane === lane)
      .sort((a, b) => a.startedAtSim - b.startedAtSim);
    for (let index = 1; index < laneCalls.length; index += 1) {
      assert.ok(
        laneCalls[index].startedAtSim >= laneCalls[index - 1].outcome.recordedAtSim,
        `lane ${lane} calls must not overlap`,
      );
    }
  }

  const outcomeCounts = {};
  for (const call of calls) {
    outcomeCounts[call.outcome.status] = (outcomeCounts[call.outcome.status] ?? 0) + 1;
  }
  for (const required of ['confirmed', 'partial', 'declined', 'unreachable', 'callback', 'conflict', 'escalated']) {
    assert.ok((outcomeCounts[required] ?? 0) > 0, `campaign must retain ${required} outcome`);
  }
  assert.ok(
    backupCalls.some((call) => call.outcome.status === 'confirmed' || call.outcome.status === 'partial'),
    'backup calls must include confirmed/partial outcomes',
  );
  assert.ok(
    backupCalls.some((call) => call.outcome.status !== 'confirmed' && call.outcome.status !== 'partial'),
    'backup calls must retain mixed outcomes',
  );
  assert.ok(exceptions.length > 0, 'campaign must retain exception tasks');
  const exceptionCounts = {};
  for (const exception of exceptions) {
    exceptionCounts[exception.type] = (exceptionCounts[exception.type] ?? 0) + 1;
  }
  for (const required of ['price-reward', 'transport', 'unreachable', 'side-selling', 'conflict']) {
    assert.ok((exceptionCounts[required] ?? 0) > 0, `campaign must retain ${required} exception`);
  }

  // Primary stage: only primary due-week calls have written back, before the backup gap-fill wave.
  let primaryRecords = [...initial];
  for (const call of primaryCalls) {
    const farmer = data.farmers.find((item) => item.id === call.farmerId);
    assert.ok(farmer, `farmer for ${call.id}`);
    const record = sunday.callOutcomeRecord(call, farmer, Date.UTC(2026, 0, 5) + Math.round(call.outcome.recordedAtSim * 1000));
    primaryRecords = [record, ...primaryRecords.filter((item) => item.farmerId !== record.farmerId)];
  }
  const primaryVerdict = sunday.settingsVerdict(primaryRecords, settings);
  assert.equal(primaryVerdict.needTonnes, 28);
  assert.equal(primaryVerdict.committedTonnes, 25.33, 'primary-stage committed tonnes');
  assert.equal(round2(primaryVerdict.coverage), round2(25.33 / 28));
  assert.equal(primaryVerdict.gapTonnes, 2.67, 'primary-stage gap tonnes');
  const primaryDistrictRows = checkDistrictBalance('primary', primaryRecords, primaryVerdict);
  assert.ok(primaryDistrictRows.some((row) => row.gap > 0), 'primary stage must have deficit districts');
  assert.ok(primaryDistrictRows.some((row) => row.gap < 0), 'primary stage must include surplus districts to offset deficits');
  assert.ok(primaryDistrictRows.some((row) => row.fill > 1), 'primary surplus district fill must show actual coverage above 100%');

  // Partial outcomes count toward the verdict; non-confirmed/non-partial outcomes do not.
  let records = [...initial];
  const partialRecords = [];
  for (const call of calls) {
    const farmer = data.farmers.find((item) => item.id === call.farmerId);
    assert.ok(farmer, `farmer for ${call.id}`);
    const record = sunday.callOutcomeRecord(call, farmer, Date.UTC(2026, 0, 5) + Math.round(call.outcome.recordedAtSim * 1000));
    if (record.status === 'partial') {
      partialRecords.push(record);
      assert.equal(record.countsTowardVerdict, true, 'partial outcome should count toward verdict');
    } else if (record.status === 'confirmed') {
      assert.equal(record.countsTowardVerdict, true, 'confirmed outcome should count toward verdict');
    } else {
      assert.equal(record.countsTowardVerdict, false, `${record.status} outcome should not count toward verdict`);
    }
    records = [record, ...records.filter((item) => item.farmerId !== record.farmerId)];
  }
  const partialTonnes = round2(partialRecords.reduce((sum, record) => sum + record.tonnes, 0));

  const finalVerdict = sunday.settingsVerdict(records, settings);
  assert.equal(finalVerdict.needTonnes, 28);
  assert.ok(finalVerdict.coverage >= sunday.SATIABLE_COVERAGE_THRESHOLD, `final coverage ${pct(finalVerdict.coverage)} should be at least 95%`);
  assert.ok(finalVerdict.coverage <= 1, `final coverage ${pct(finalVerdict.coverage)} should not exceed 100%`);
  assert.equal(finalVerdict.committedTonnes, 27.68, 'final committed tonnes');
  assert.equal(round2(finalVerdict.coverage), round2(27.68 / 28));
  assert.equal(finalVerdict.gapTonnes, 0.32, 'final gap tonnes');
  assert.equal(finalVerdict.autoTrigger, false, 'final coverage should clear the 85% gap trigger');
  assert.equal(planned.projectedVerdict.committedTonnes, finalVerdict.committedTonnes, 'plan projection should match recorded outcomes');
  assert.equal(planned.projectedVerdict.gapTonnes, finalVerdict.gapTonnes, 'plan projection gap should match recorded outcomes');

  const finalDistrictRows = checkDistrictBalance('final', records, finalVerdict);
  assert.ok(finalDistrictRows.some((row) => row.gap > 0), 'final stage must have deficit districts');
  assert.ok(finalDistrictRows.some((row) => row.gap < 0), 'final stage must include surplus districts to offset deficits');
  assert.ok(finalDistrictRows.some((row) => row.fill > 1), 'final surplus district fill must show actual coverage above 100%');
  const deficitOnlySum = round2(finalDistrictRows.reduce((sum, row) => sum + Math.max(0, row.gap), 0));
  assert.ok(deficitOnlySum > finalVerdict.gapTonnes, 'surplus districts must offset the raw district deficit sum');

  // Backup gap-fill outcomes (confirmed/partial) must raise their district committed totals.
  const backupCountedCalls = backupCalls.filter((call) => call.outcome.status === 'confirmed' || call.outcome.status === 'partial');
  assert.ok(backupCountedCalls.length > 0, 'backup calls must include confirmed/partial outcomes');
  const primaryCommittedByDistrict = new Map(primaryDistrictRows.map((row) => [row.district, row.committed]));
  const finalCommittedByDistrict = new Map(finalDistrictRows.map((row) => [row.district, row.committed]));
  for (const call of backupCountedCalls) {
    const farmer = data.farmers.find((item) => item.id === call.farmerId);
    assert.ok(farmer, `farmer for backup ${call.id}`);
    assert.ok(
      finalCommittedByDistrict.get(farmer.district) > primaryCommittedByDistrict.get(farmer.district),
      `${call.id} backup outcome must increase ${farmer.district} district committed`,
    );
  }


  // Browser-found pricing/exception bugs: agreed prices, ceiling logic, conflict distinctness.
  for (const call of calls) {
    assert.ok(!/undefined/.test(call.outcome.detail), `${call.id} detail must not contain undefined`);
    if (call.outcome.status === 'confirmed' || call.outcome.status === 'partial') {
      assert.ok(Number.isFinite(call.outcome.priceAgreedPerTonne), `${call.id} agreed price must exist`);
      assert.ok(call.outcome.priceAgreedPerTonne <= settings.maxHaggleCeilingPerTonne, `${call.id} agreed <= ceiling`);
      assert.equal(call.extraction.priceAgreedPerTonne, call.outcome.priceAgreedPerTonne, `${call.id} extraction agreed matches outcome`);
    }
    if (call.outcome.exceptionType === 'price-reward') {
      assert.ok(call.outcome.priceAskedPerTonne > settings.maxHaggleCeilingPerTonne, `${call.id} price exception ask above ceiling`);
    }
    if (call.outcome.status === 'conflict') {
      const farmer = data.farmers.find((item) => item.id === call.farmerId);
      assert.ok(Math.abs(call.extraction.tonnes - farmer.expectedYieldTonnes) > 0.005, `${call.id} conflict read-back distinct`);
    }
  }
  for (const item of exceptions) {
    if (item.type === 'price-reward') assert.ok(item.priceAskedPerTonne > item.priceCeilingPerTonne, `${item.id} ask above ceiling`);
    if (item.type === 'conflict') {
      const nums = [...item.issue.matchAll(/(\d+\.\d+)t/g)].map((m) => Number(m[1]));
      assert.ok(nums.length >= 2 && Math.abs(nums[0] - nums[1]) > 0.005, `${item.id} conflict values distinct: ${item.issue}`);
    }
  }
  // Restored buggy state repair (Fausat 157k labelled above 165k, Musa 2.80 vs 2.80, confirmed undefined).
  const buggyFarmer = data.farmers[0];
  const buggy = storage.normalizeState({
    version: 4, settings, farmers: data.farmers, records: [], rewards: [], simTime: 9999,
    processedCallIds: [], running: false, paused: false, savedAt: 1,
    calls: [
      { id: 'CALL-901', farmerId: buggyFarmer.id, farmerName: 'Fausat Test', language: 'Yoruba', district: buggyFarmer.district, clusterName: buggyFarmer.clusterName, lane: 0, agentName: 'Agent Amara', purpose: 'due this week', startedAtSim: 0, durationSim: 120, stages: [], transcript: [], extraction: { priceAskedPerTonne: 157000, priceCounterPerTonne: 145000, priceAgreedPerTonne: null }, outcome: { status: 'escalated', recordedAtSim: 120, tonnes: 0, priceAskedPerTonne: 157000, priceCounterPerTonne: 145000, priceAgreedPerTonne: null, detail: 'above ceiling', exceptionType: 'price-reward' } },
      { id: 'CALL-902', farmerId: buggyFarmer.id, farmerName: 'Musa Test', language: 'Hausa', district: buggyFarmer.district, clusterName: buggyFarmer.clusterName, lane: 1, agentName: 'Agent Sadiq', purpose: 'due this week', startedAtSim: 0, durationSim: 120, stages: [], transcript: [], extraction: { tonnes: buggyFarmer.expectedYieldTonnes }, outcome: { status: 'conflict', recordedAtSim: 120, tonnes: 0, detail: 'conflict', exceptionType: 'conflict' } },
      { id: 'CALL-903', farmerId: buggyFarmer.id, farmerName: 'Confirmed Test', language: 'Igbo', district: buggyFarmer.district, clusterName: buggyFarmer.clusterName, lane: 2, agentName: 'Agent Tunde', purpose: 'due this week', startedAtSim: 0, durationSim: 120, stages: [], transcript: [], extraction: { tonnes: 2, priceAskedPerTonne: 180000, priceAgreedPerTonne: null }, outcome: { status: 'confirmed', recordedAtSim: 120, tonnes: 2, priceAskedPerTonne: 180000, priceAgreedPerTonne: null, detail: 'Farmer confirmed 2.00t at ₦undefined/t.' } },
    ],
    exceptions: [
      { id: 'EX-901', type: 'price-reward', farmerId: buggyFarmer.id, farmerName: 'Fausat Test', district: buggyFarmer.district, clusterName: buggyFarmer.clusterName, issue: 'Price above ceiling: farmer asked ₦157,000/t, ceiling is ₦165,000/t', tonnesAtStake: 2, recommendation: 'x', status: 'pending', priceAskedPerTonne: 157000, priceCeilingPerTonne: 165000 },
      { id: 'EX-902', type: 'conflict', farmerId: buggyFarmer.id, farmerName: 'Musa Test', district: buggyFarmer.district, clusterName: buggyFarmer.clusterName, issue: `Conflicting quantity: sheet expected ${buggyFarmer.expectedYieldTonnes.toFixed(2)}t versus call read-back ${buggyFarmer.expectedYieldTonnes.toFixed(2)}t`, tonnesAtStake: buggyFarmer.expectedYieldTonnes, recommendation: 'x', status: 'pending' },
    ],
  });
  assert.ok(buggy.calls.find((c) => c.id === 'CALL-901').outcome.priceAskedPerTonne > 165000, 'restored Fausat ask repaired above ceiling');
  assert.ok(buggy.exceptions.find((e) => e.id === 'EX-901').priceAskedPerTonne > 165000, 'restored Fausat exception repaired');
  const musaNums = [...buggy.exceptions.find((e) => e.id === 'EX-902').issue.matchAll(/(\d+\.\d+)t/g)].map((m) => Number(m[1]));
  assert.ok(Math.abs(musaNums[0] - musaNums[1]) > 0.005, 'restored Musa conflict distinct');
  const repairedConfirmed = buggy.calls.find((c) => c.id === 'CALL-903');
  assert.ok(Number.isFinite(repairedConfirmed.outcome.priceAgreedPerTonne) && !/undefined/.test(repairedConfirmed.outcome.detail), 'restored confirmed price repaired');

  // Storage migration: old v2 default 800 becomes 28, other settings and intentional values survive.
  const baseState = {
    version: 2,
    settings: { ...sunday.DEFAULT_SETTINGS, plantNeedTonnesPerWeek: 800, targetPricePerTonne: 123_456 },
    farmers: [],
    records: [],
    rewards: [],
    exceptions: [],
    calls: [],
    simTime: 0,
    processedCallIds: [],
    running: false,
    paused: false,
    savedAt: 1,
  };
  const migrated = storage.normalizeState(baseState);
  assert.ok(migrated, 'v2 state should still normalize');
  assert.equal(migrated.version, 4, 'restored state should be upgraded to v4');
  assert.equal(migrated.settings.plantNeedTonnesPerWeek, 28, 'old default 800 should migrate to 28');
  assert.equal(migrated.settings.targetPricePerTonne, 123_456, 'other saved settings must be preserved');

  const customNeed = storage.normalizeState({
    ...baseState,
    settings: { ...baseState.settings, plantNeedTonnesPerWeek: 50 },
  });
  assert.equal(customNeed.settings.plantNeedTonnesPerWeek, 50, 'non-default saved need must be preserved');

  const intentional800 = storage.normalizeState({
    ...baseState,
    version: 3,
    settings: { ...baseState.settings, plantNeedTonnesPerWeek: 800 },
  });
  assert.equal(intentional800.settings.plantNeedTonnesPerWeek, 800, 'v3 intentional 800 must be preserved');

  console.log('HarvestGate verdict verification');
  console.log(`- Due-week farmers: ${due.length}`);
  console.log(`- Due-week potential: ${duePotential.toFixed(2)}t`);
  console.log(`- Plant need: ${settings.plantNeedTonnesPerWeek}t`);
  console.log(`- Initial committed: ${initialVerdict.committedTonnes.toFixed(2)}t (${pct(initialVerdict.coverage)} coverage), gap ${initialVerdict.gapTonnes.toFixed(2)}t, verdict "${initialVerdict.verdict}", autoTrigger=${initialVerdict.autoTrigger}`);
  console.log(`- Primary due-week calls: ${primaryCalls.length}`);
  console.log(`- Backup gap-fill calls: ${backupCalls.length}`);
  backupCalls.forEach((call) => {
    const farmer = data.farmers.find((item) => item.id === call.farmerId);
    console.log(`  - ${call.id} ${call.farmerId} D+${farmer.harvestWindow.startDay}→D+${call.extraction.harvestDay ?? farmer.harvestWindow.startDay} ${call.outcome.status} ${call.outcome.tonnes.toFixed(2)}t at ${call.startedAtSim}s (${call.purpose})`);
  });
  console.log(`- Campaign calls: ${calls.length}`);
  console.log(`- Outcome counts: ${Object.entries(outcomeCounts).map(([key, count]) => `${key}=${count}`).join(', ')}`);
  console.log(`- Exceptions: ${Object.entries(exceptionCounts).map(([key, count]) => `${key}=${count}`).join(', ')}`);
  console.log(`- Partial tonnes confirmed: ${partialTonnes.toFixed(2)}t from ${partialRecords.length} call(s)`);
  const summarizeDistricts = (rows) => ({
    demand: round2(rows.reduce((sum, row) => sum + row.demand, 0)),
    committed: round2(rows.reduce((sum, row) => sum + row.committed, 0)),
    signedGap: round2(rows.reduce((sum, row) => sum + row.gap, 0)),
  });
  const initialDistrictSum = summarizeDistricts(initialDistrictRows);
  const primaryDistrictSum = summarizeDistricts(primaryDistrictRows);
  const finalDistrictSum = summarizeDistricts(finalDistrictRows);
  console.log(`- District shares sum: ${shareSum.toFixed(2)} (plant need ${settings.plantNeedTonnesPerWeek}t)`);
  console.log(`- Initial districts: demand ${initialDistrictSum.demand.toFixed(2)}t, committed ${initialDistrictSum.committed.toFixed(2)}t, signed gap ${initialDistrictSum.signedGap.toFixed(2)}t (overall gap ${initialVerdict.gapTonnes.toFixed(2)}t)`);
  console.log(`- Primary-stage districts: demand ${primaryDistrictSum.demand.toFixed(2)}t, committed ${primaryDistrictSum.committed.toFixed(2)}t, signed gap ${primaryDistrictSum.signedGap.toFixed(2)}t (overall gap ${primaryVerdict.gapTonnes.toFixed(2)}t)`);
  console.log(`- Final committed: ${finalVerdict.committedTonnes.toFixed(2)}t (${pct(finalVerdict.coverage)} coverage), gap ${finalVerdict.gapTonnes.toFixed(2)}t, verdict "${finalVerdict.verdict}", autoTrigger=${finalVerdict.autoTrigger}`);
  console.log('- Final districts (signed gap = demand - committed; positive = deficit, negative = surplus):');
  finalDistrictRows.forEach((row) => {
    console.log(`  - ${row.district.padEnd(12)} demand ${row.demand.toFixed(2)}t committed ${row.committed.toFixed(2)}t fill ${pct(row.fill)} signed gap ${row.gap >= 0 ? '+' : ''}${row.gap.toFixed(2)}t`);
  });
  console.log(`  - SUM demand ${finalDistrictSum.demand.toFixed(2)}t committed ${finalDistrictSum.committed.toFixed(2)}t signed gap ${finalDistrictSum.signedGap >= 0 ? '+' : ''}${finalDistrictSum.signedGap.toFixed(2)}t = overall gap ${finalVerdict.gapTonnes.toFixed(2)}t`);
  console.log('- Migration: v2 default 800 -> 28 with other settings preserved; v2 custom 50 preserved; v3 intentional 800 preserved');
  console.log('PASS');
} finally {
  rmSync(outDir, { recursive: true, force: true });
}
