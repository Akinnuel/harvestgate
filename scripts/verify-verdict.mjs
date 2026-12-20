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
    'backup calls must include counted outcomes',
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
  assert.equal(migrated.version, 3, 'restored state should be upgraded to v3');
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
  console.log(`- Partial tonnes counted: ${partialTonnes.toFixed(2)}t from ${partialRecords.length} call(s)`);
  console.log(`- Final committed: ${finalVerdict.committedTonnes.toFixed(2)}t (${pct(finalVerdict.coverage)} coverage), gap ${finalVerdict.gapTonnes.toFixed(2)}t, verdict "${finalVerdict.verdict}", autoTrigger=${finalVerdict.autoTrigger}`);
  console.log('- Migration: v2 default 800 -> 28 with other settings preserved; v2 custom 50 preserved; v3 intentional 800 preserved');
  console.log('PASS');
} finally {
  rmSync(outDir, { recursive: true, force: true });
}
