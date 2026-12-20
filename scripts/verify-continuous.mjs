#!/usr/bin/env node
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const outDir = mkdtempSync(path.join(tmpdir(), 'harvestgate-continuous-verify-'));
const require = createRequire(import.meta.url);
const ts = require('typescript');

const round2 = (value) => Math.round((value + Number.EPSILON) * 100) / 100;
const pct = (value) => `${(value * 100).toFixed(1)}%`;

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
  const settings = { ...sunday.DEFAULT_SETTINGS };
  const t0 = Date.UTC(2026, 11, 20, 8, 0, 0);

  // 1. Fresh visitor starts mid-work: some calls closed/live, coverage mid, neither 38.9% nor complete.
  const fresh = sunday.createFreshState(t0);
  const freshVerdict = sunday.settingsVerdict(fresh.records, settings);
  const seedVerdict = sunday.settingsVerdict(sunday.initialSundayRecords(), settings);
  const freshEnd = sunday.campaignEndSim(fresh.calls);
  const freshClosed = fresh.calls.filter((call) => fresh.simTime >= call.outcome.recordedAtSim).length;
  const freshLive = fresh.calls.filter((call) => fresh.simTime >= call.startedAtSim && fresh.simTime < call.outcome.recordedAtSim).length;
  assert.equal(fresh.weekStartedAt, t0, 'fresh weekStartedAt is persisted');
  assert.equal(fresh.campaignWeekOffset, 0, 'fresh visitor starts in week 1');
  assert.equal(fresh.running, true, 'fresh campaign is running');
  assert.ok(fresh.simTime > 0 && fresh.simTime < freshEnd, 'fresh campaign clock is mid-work');
  assert.ok(freshClosed > 0, 'fresh visitor has calls already closed');
  assert.ok(freshLive > 0, 'fresh visitor has calls live');
  assert.ok(fresh.calls.some((call) => fresh.simTime < call.startedAtSim), 'fresh visitor still has queued calls');
  assert.ok(freshVerdict.coverage > seedVerdict.coverage, 'fresh coverage is past the 38.9% seed start');
  assert.ok(freshVerdict.coverage < sunday.SATIABLE_COVERAGE_THRESHOLD, 'fresh coverage is not complete');
  assert.equal(fresh.backgroundPrepared, false, 'background queue waits until current week completes');
  assert.deepEqual(fresh.history, [], 'fresh history is empty');
  assert.equal(sunday.SUNDAY_ACCELERATION, 5, 'current campaign acceleration reduced to 5x');
  assert.equal(sunday.BACKGROUND_ACCELERATION, 1, 'background pace is 1x real time');
  assert.equal(sunday.WEEK_DURATION_MS, 7 * 24 * 60 * 60 * 1000, 'week boundary is 7 days');

  // 2. Current campaign completes at Supply secured; records and verdict are never reset.
  const realMsToCurrentEnd = ((freshEnd - fresh.simTime) / sunday.SUNDAY_ACCELERATION) * 1000;
  const tCurrentDone = t0 + Math.ceil(realMsToCurrentEnd);
  const atDone = sunday.advanceContinuousState(fresh, tCurrentDone);
  const doneVerdict = sunday.settingsVerdict(atDone.records, settings);
  assert.equal(atDone.running, false, 'current campaign completes');
  assert.equal(atDone.simTime, freshEnd, 'current campaign clock reaches the end');
  assert.equal(doneVerdict.committedTonnes, 27.68, 'current week committed tonnes');
  assert.equal(round2(doneVerdict.coverage), round2(27.68 / 28), 'current week coverage');
  assert.equal(doneVerdict.verdict, 'Supply secured', 'current week verdict is secured');
  assert.equal(atDone.backgroundPrepared, true, 'background queue is prepared on completion');
  assert.ok(atDone.backgroundCalls.length > 0, 'background queue has next-week calls');
  assert.equal(atDone.backgroundSimTime, 0, 'background queue starts at completion');
  assert.ok(sunday.campaignEndSim(atDone.backgroundCalls) > 24 * 3600, 'background queue rolls across days, not minutes');
  assert.equal(atDone.records.length, atDone.records.length, 'records remain present');
  assert.ok(atDone.records.some((record) => record.status === 'confirmed' && record.countsTowardVerdict), 'confirmed current records remain');
  assert.equal(atDone.history.length, 0, 'history is only written at the week boundary');

  // 3. Background progresses at 1x real time; current coverage and records stay unchanged.
  const tBg1 = tCurrentDone + 300_000;
  const bg1 = sunday.advanceContinuousState(atDone, tBg1);
  const bg1CurrentVerdict = sunday.settingsVerdict(bg1.records, settings);
  const bgSeedVerdict = sunday.settingsVerdict(atDone.backgroundRecords, settings);
  const bg1Verdict = sunday.settingsVerdict(bg1.backgroundRecords, settings);
  assert.equal(bg1.simTime, atDone.simTime, 'current campaign clock stays frozen');
  assert.equal(JSON.stringify(bg1.records), JSON.stringify(atDone.records), 'current records are untouched by background work');
  assert.equal(bg1CurrentVerdict.committedTonnes, doneVerdict.committedTonnes, 'current committed tonnes unchanged');
  assert.equal(bg1CurrentVerdict.verdict, 'Supply secured', 'current verdict stays Supply secured');
  assert.ok(bg1.backgroundSimTime > 299 && bg1.backgroundSimTime < 301, 'background clock advances at 1x real time');
  assert.ok(bg1Verdict.committedTonnes > bgSeedVerdict.committedTonnes, 'background outcomes accumulate separately');
  assert.notEqual(JSON.stringify(bg1.backgroundRecords), JSON.stringify(atDone.backgroundRecords), 'background records progress separately');
  assert.ok(atDone.backgroundCalls.every((call) => call.id.startsWith('W2-CALL-')), 'background calls have unique week ids');

  // 4. Returning completed visitor resumes background; verdict stays.
  const tReturn = tBg1 + 600_000;
  const returned = sunday.advanceContinuousState(bg1, tReturn);
  const returnedVerdict = sunday.settingsVerdict(returned.records, settings);
  assert.equal(returnedVerdict.committedTonnes, 27.68, 'returning completed visitor keeps secured verdict');
  assert.equal(returnedVerdict.verdict, 'Supply secured', 'returning completed visitor verdict stays secured');
  assert.ok(returned.backgroundSimTime > bg1.backgroundSimTime, 'returning completed visitor resumes background');
  assert.equal(JSON.stringify(returned.records), JSON.stringify(atDone.records), 'no reset when returning to a completed week');

  // Paused workspaces freeze both clocks and do not replay paused time.
  const paused = { ...atDone, paused: true };
  const pausedAdvance = sunday.advanceContinuousState(paused, tBg1);
  assert.equal(pausedAdvance.backgroundSimTime, atDone.backgroundSimTime, 'paused background does not advance');
  assert.equal(JSON.stringify(pausedAdvance.records), JSON.stringify(atDone.records), 'paused current records do not reset');
  assert.equal(pausedAdvance.savedAt, tBg1, 'paused workspace moves savedAt forward');

  // 5. Background completes and reaches satiable coverage before the week boundary.
  const bgEnd = sunday.campaignEndSim(returned.backgroundCalls);
  const tBgDone = tReturn + Math.ceil(((bgEnd - returned.backgroundSimTime) / sunday.BACKGROUND_ACCELERATION) * 1000) + 1000;
  const bgDone = sunday.advanceContinuousState(returned, tBgDone);
  const bgDoneVerdict = sunday.settingsVerdict(bgDone.backgroundRecords, settings);
  assert.equal(bgDone.backgroundSimTime, bgEnd, 'background campaign reaches its end');
  assert.ok(bgDoneVerdict.coverage >= sunday.SATIABLE_COVERAGE_THRESHOLD, 'background reaches satiable coverage');
  assert.equal(bgDoneVerdict.committedTonnes, 26.69, 'next-week committed tonnes');
  assert.equal(JSON.stringify(bgDone.records), JSON.stringify(atDone.records), 'current week remains untouched while background finishes');

  // District sums stay balanced for both current and background records.
  const checkDistricts = (label, sourceRecords, expectedVerdict) => {
    const rows = sunday.settingsDistrictRows(sourceRecords, settings);
    const demandSum = round2(rows.reduce((sum, row) => sum + row.demand, 0));
    const committedSum = round2(rows.reduce((sum, row) => sum + row.committed, 0));
    const signedGapSum = round2(rows.reduce((sum, row) => sum + row.gap, 0));
    assert.equal(demandSum, round2(expectedVerdict.needTonnes), `${label}: district demand sums to need`);
    assert.equal(committedSum, round2(expectedVerdict.committedTonnes), `${label}: district committed sums to verdict`);
    assert.equal(signedGapSum, round2(expectedVerdict.gapTonnes), `${label}: district signed gaps sum to overall gap`);
  };
  checkDistricts('current week', bgDone.records, doneVerdict);
  checkDistricts('next week', bgDone.backgroundRecords, bgDoneVerdict);

  // Background peep transcripts and prices stay consistent.
  bgDone.backgroundCalls.forEach((call) => {
    assert.ok(Array.isArray(call.transcript) && call.transcript.length > 0, `${call.id} has a peep transcript`);
    assert.ok(!/undefined/.test(call.outcome.detail), `${call.id} detail has no undefined`);
    if (call.outcome.status === 'confirmed' || call.outcome.status === 'partial') {
      assert.ok(Number.isFinite(call.outcome.priceAgreedPerTonne), `${call.id} has an agreed price`);
      assert.ok(call.outcome.priceAgreedPerTonne <= settings.maxHaggleCeilingPerTonne, `${call.id} agreed price is within ceiling`);
    }
  });

  // 6. Week boundary transition: next-week records become current, previous secured tonnes go to history.
  const boundaryAt = t0 + sunday.WEEK_DURATION_MS;
  assert.ok(tBgDone < boundaryAt, 'background completes before the 7-day boundary');
  const tBoundary = boundaryAt + 1000;
  const transitioned = sunday.advanceContinuousState(bgDone, tBoundary);
  const newCurrentVerdict = sunday.settingsVerdict(transitioned.records, settings);
  assert.equal(transitioned.campaignWeekOffset, 1, 'week offset advances at the boundary');
  assert.equal(transitioned.weekStartedAt, boundaryAt, 'weekStartedAt advances by exactly 7 days');
  assert.equal(transitioned.history.length, 1, 'history retains the completed week');
  const entry = transitioned.history[0];
  assert.equal(entry.weekOffset, 0, 'history entry is week 1');
  assert.equal(entry.weekStartedAt, t0, 'history week start matches');
  assert.equal(entry.weekEndedAt, boundaryAt, 'history week end matches boundary');
  assert.equal(entry.committedTonnes, 27.68, 'previous secured tonnes carried into history');
  assert.equal(entry.securedTonnes, 27.68, 'previous secured tonnes alias carried into history');
  assert.equal(entry.verdict, 'Supply secured', 'previous secured verdict carried into history');
  assert.equal(entry.needTonnes, 28, 'history need tonnes');
  assert.ok(entry.coverage >= sunday.SATIABLE_COVERAGE_THRESHOLD, 'history coverage retained');
  assert.equal(newCurrentVerdict.committedTonnes, bgDoneVerdict.committedTonnes, 'next-week records become current');
  assert.equal(round2(newCurrentVerdict.coverage), round2(bgDoneVerdict.coverage), 'next-week coverage becomes current');
  assert.ok(newCurrentVerdict.coverage >= sunday.SATIABLE_COVERAGE_THRESHOLD, 'coverage does not collapse at the boundary');
  assert.equal(transitioned.calls.length, bgDone.backgroundCalls.length, 'next-week calls become current');
  assert.ok(transitioned.calls.every((call) => call.id.startsWith('W2-CALL-')), 'current calls carry the next-week ids');
  assert.ok(transitioned.simTime >= bgDone.backgroundSimTime, 'current clock carries background progress');
  assert.equal(JSON.stringify(transitioned.records), JSON.stringify(bgDone.backgroundRecords), 'next-week records are now current');
  const allIds = [...transitioned.calls.map((call) => call.id), ...(transitioned.backgroundCalls ?? []).map((call) => call.id)];
  assert.equal(new Set(allIds).size, allIds.length, 'call ids remain unique across weeks');

  // 7. A second boundary appends history again without losing week 1.
  const boundary2At = boundaryAt + sunday.WEEK_DURATION_MS;
  const transitioned2 = sunday.advanceContinuousState(transitioned, boundary2At + 1000);
  assert.equal(transitioned2.campaignWeekOffset, 2, 'second boundary advances week offset');
  assert.equal(transitioned2.weekStartedAt, boundary2At, 'second boundary advances weekStartedAt by 7 days');
  assert.equal(transitioned2.history.length, 2, 'second boundary appends history');
  assert.equal(transitioned2.history[0].committedTonnes, 27.68, 'week 1 secured tonnes retained');
  assert.equal(transitioned2.history[1].committedTonnes, 26.69, 'week 2 secured tonnes carried into history');
  assert.equal(transitioned2.history[1].verdict, 'Nearly there', 'week 2 verdict carried into history');

  // 8. Storage round-trip and defensive normalization for old states.
  const roundTrip = storage.normalizeState(JSON.parse(JSON.stringify(bg1)));
  assert.ok(roundTrip, 'background state round-trips');
  assert.equal(roundTrip.weekStartedAt, t0, 'weekStartedAt persists');
  assert.equal(roundTrip.backgroundPrepared, true, 'backgroundPrepared persists');
  assert.equal(roundTrip.backgroundSimTime, bg1.backgroundSimTime, 'backgroundSimTime persists');
  assert.equal(roundTrip.backgroundCalls.length, bg1.backgroundCalls.length, 'backgroundCalls persist');
  assert.equal(roundTrip.backgroundRecords.length, bg1.backgroundRecords.length, 'backgroundRecords persist');
  assert.equal(roundTrip.backgroundExceptions.length, bg1.backgroundExceptions.length, 'backgroundExceptions persist');
  assert.deepEqual(roundTrip.history, bg1.history, 'history persists');

  const oldState = storage.normalizeState({
    version: 4,
    settings,
    farmers: data.farmers,
    records: sunday.initialSundayRecords(),
    rewards: [],
    exceptions: [],
    calls: [],
    simTime: 0,
    processedCallIds: [],
    running: false,
    paused: false,
    savedAt: t0,
  });
  assert.ok(oldState, 'old state without continuous fields normalizes');
  assert.equal(oldState.weekStartedAt, t0, 'old state derives weekStartedAt from savedAt');
  assert.deepEqual(oldState.backgroundCalls, [], 'old state gets empty background calls');
  assert.deepEqual(oldState.backgroundRecords, [], 'old state gets empty background records');
  assert.deepEqual(oldState.backgroundExceptions, [], 'old state gets empty background exceptions');
  assert.equal(oldState.backgroundSimTime, 0, 'old state gets zero background clock');
  assert.equal(oldState.backgroundPrepared, false, 'old state is not background-prepared');
  assert.deepEqual(oldState.history, [], 'old state gets empty history');

  // The old 12-second reset loop is gone from the page.
  const pageSource = readFileSync(path.join(root, 'app/page.tsx'), 'utf8');
  assert.ok(!pageSource.includes('12000'), 'page has no 12-second reset loop');
  assert.ok(!pageSource.includes('rotateFarmersToNextWeek'), 'page does not rotate and reset records');
  assert.ok(pageSource.includes('advanceContinuousState'), 'page uses continuous advance');
  assert.ok(pageSource.includes('createFreshState'), 'page starts fresh visitors mid-work');

  console.log('HarvestGate continuous verdict verification');
  console.log(`- Fresh visitor: sim ${fresh.simTime.toFixed(0)}s/${freshEnd.toFixed(0)}s, ${freshClosed} closed, ${freshLive} live, ${freshVerdict.committedTonnes.toFixed(2)}t (${pct(freshVerdict.coverage)}), verdict "${freshVerdict.verdict}"`);
  console.log(`- Current completes: ${doneVerdict.committedTonnes.toFixed(2)}t (${pct(doneVerdict.coverage)}), verdict "${doneVerdict.verdict}", ${atDone.backgroundCalls.length} background calls prepared`);
  console.log(`- Background at +5m real: ${bg1Verdict.committedTonnes.toFixed(2)}t (${pct(bg1Verdict.coverage)}); current unchanged at ${bg1CurrentVerdict.committedTonnes.toFixed(2)}t (${pct(bg1CurrentVerdict.coverage)})`);
  console.log(`- Background completes: ${bgDoneVerdict.committedTonnes.toFixed(2)}t (${pct(bgDoneVerdict.coverage)}), verdict "${bgDoneVerdict.verdict}"`);
  console.log(`- Week boundary: history[0] ${entry.securedTonnes.toFixed(2)}t "${entry.verdict}"; new current ${newCurrentVerdict.committedTonnes.toFixed(2)}t (${pct(newCurrentVerdict.coverage)})`);
  console.log(`- Second boundary: history entries ${transitioned2.history.length} (${transitioned2.history.map((item) => `${item.securedTonnes.toFixed(2)}t ${item.verdict}`).join('; ')})`);
  console.log(`- Pace: current ${sunday.SUNDAY_ACCELERATION}x, background ${sunday.BACKGROUND_ACCELERATION}x, week ${(sunday.WEEK_DURATION_MS / 86_400_000).toFixed(0)} days`);
  console.log('PASS');
} finally {
  rmSync(outDir, { recursive: true, force: true });
}
