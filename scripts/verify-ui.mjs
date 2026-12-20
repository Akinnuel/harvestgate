#!/usr/bin/env node
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const outDir = mkdtempSync(path.join(tmpdir(), 'harvestgate-ui-verify-'));
const require = createRequire(import.meta.url);
const ts = require('typescript');

function sourceFiles(dir, extensions) {
  const results = [];
  for (const entry of readdirSync(dir)) {
    const full = path.join(dir, entry);
    if (statSync(full).isDirectory()) results.push(...sourceFiles(full, extensions));
    else if (extensions.some((extension) => entry.endsWith(extension))) results.push(full);
  }
  return results;
}

try {
  for (const name of ['types', 'data', 'sunday']) {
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

  assert.equal(data.CURRENT_DATE, '2026-12-20', 'current date must be 2026-12-20');
  assert.equal(data.rollHarvestDate('2026-01-05'), '2027-01-05', 'January past date rolls to next year');
  assert.equal(data.rollHarvestDate('2026-12-19'), '2027-12-19', 'December past date rolls to next year');
  assert.equal(data.rollHarvestDate('2026-12-20'), '2026-12-20', 'current date stays in current cycle');
  assert.equal(data.rollHarvestDate('2027-01-04'), '2027-01-04', 'future date stays unchanged');
  for (const bad of [undefined, null, '', 'bad-date', 42]) {
    assert.equal(data.rollHarvestDate(bad), data.CURRENT_DATE, 'unknown harvest date must fall back safely');
  }

  for (const farmer of data.farmers) {
    assert.ok(!/dummy|demo/i.test(farmer.name), `farmer name must be clean: ${farmer.name}`);
    assert.ok(!/dummy|demo/i.test(farmer.clusterName), `cluster must be clean: ${farmer.clusterName}`);
  }
  for (const cluster of data.clusters) {
    assert.ok(!/dummy|demo/i.test(cluster.aggregator), `aggregator must be clean: ${cluster.aggregator}`);
  }
  const masked = sunday.maskPhone('+23480100000000');
  assert.ok(!/dummy|demo/i.test(masked), 'masked phone must not contain a placeholder label');
  assert.match(masked, /^\d{4} •••• \d{3}$/, 'masked phone must stay masked');

  const records = sunday.initialSundayRecords();
  const latestByFarmer = new Map();
  for (const record of records) {
    const existing = latestByFarmer.get(record.farmerId);
    if (!existing || record.createdAt >= existing.createdAt) latestByFarmer.set(record.farmerId, record);
  }
  const sorted = [...data.farmers].sort((a, b) => {
    const dateCompare = data.rollHarvestDate(a.harvestDate).localeCompare(data.rollHarvestDate(b.harvestDate));
    return dateCompare || a.name.localeCompare(b.name);
  });
  const firstPage = sorted.slice(0, 50);
  const firstPageDates = firstPage.map((farmer) => data.rollHarvestDate(farmer.harvestDate));
  assert.ok(firstPageDates.every((date) => date >= '2026-12-20'), 'first rows must be on/after 2026-12-20');
  assert.equal(firstPageDates[0], '2026-12-20', 'nearest harvest starts on 2026-12-20');
  assert.ok(firstPageDates.every((date, index) => index === 0 || firstPageDates[index - 1] <= date), 'nearest harvest must be ascending');
  assert.ok(firstPageDates.every((date) => !date.startsWith('2026-01')), 'past January dates must not appear first');
  assert.ok(sorted.some((farmer) => data.rollHarvestDate(farmer.harvestDate).startsWith('2027-')), 'rolled 2027 dates must exist');

  const pastWithoutRecord = data.farmers.find((farmer) => farmer.harvestDate < data.CURRENT_DATE && !latestByFarmer.has(farmer.id));
  assert.ok(pastWithoutRecord, 'expected a past farmer without a record');
  assert.equal(sunday.farmerSheetStatus(pastWithoutRecord, undefined), 'next cycle', 'past unsupplied farmer status');
  const pastConfirmed = data.farmers.find((farmer) => {
    const record = latestByFarmer.get(farmer.id);
    return farmer.harvestDate < data.CURRENT_DATE && record && (record.status === 'confirmed' || record.status === 'partial');
  });
  assert.ok(pastConfirmed, 'expected a past confirmed farmer');
  assert.equal(sunday.farmerSheetStatus(pastConfirmed, latestByFarmer.get(pastConfirmed.id)), 'supplied cycle complete', 'past supplied farmer status');

  const visibleFiles = [
    ...sourceFiles(path.join(root, 'app'), ['.ts', '.tsx', '.css']),
    ...sourceFiles(path.join(root, 'components'), ['.ts', '.tsx', '.css']),
  ];
  for (const file of visibleFiles) {
    const text = readFileSync(file, 'utf8');
    assert.ok(!/demo|dummy|simulated/i.test(text), `visible UI source must not contain demo/dummy/simulated: ${path.relative(root, file)}`);
  }

  const libFiles = sourceFiles(path.join(root, 'lib'), ['.ts', '.tsx', '.json']);
  for (const file of libFiles) {
    const relative = path.relative(root, file);
    const text = readFileSync(file, 'utf8');
    const matches = text.split('\n').filter((line) => /demo|dummy|simulated/i.test(line));
    if (relative === 'lib/storage.ts') {
      assert.ok(matches.every((line) => line.includes("const ROW_ID = 'demo'")), 'storage.ts may only keep the internal persistence row id');
    } else {
      assert.equal(matches.length, 0, `lib source must not contain demo/dummy/simulated: ${relative}`);
    }
  }

  const page = readFileSync(path.join(root, 'app/page.tsx'), 'utf8');
  assert.ok(page.includes('Reset workspace'), 'reset button label');
  const storage = readFileSync(path.join(root, 'lib/storage.ts'), 'utf8');
  assert.ok(storage.includes("label: 'Workspace saved'"), 'storage label');
  const dashboard = readFileSync(path.join(root, 'components/DashboardView.tsx'), 'utf8');
  assert.ok(dashboard.includes('Campaign clock'), 'campaign clock label');
  assert.ok(!/sim clock|simulated clock/i.test(dashboard), 'old clock label removed');
  const farmerSheet = readFileSync(path.join(root, 'components/FarmerSheetView.tsx'), 'utf8');
  for (const label of ['Nearest harvest', 'Name', 'District', 'Status']) {
    assert.ok(farmerSheet.includes(label), `farmer sheet sort option present: ${label}`);
  }
  assert.ok(farmerSheet.includes('safeText') && farmerSheet.includes('safeNumber'), 'farmer sheet keeps String/Number guards');

  const callCenter = readFileSync(path.join(root, 'components/CallCenterView.tsx'), 'utf8');
  const peepPanel = readFileSync(path.join(root, 'components/PeepPanel.tsx'), 'utf8');
  assert.ok(callCenter.includes('<h2>Peep live conversation</h2>'), 'call center peep heading is exact');
  assert.ok(peepPanel.includes('<h2>Peep live conversation</h2>'), 'peep panel heading is exact');
  assert.ok(callCenter.includes('onClick={() => onPeep(call.id)}'), 'every lane and queue row exposes Peep');
  assert.ok(!callCenter.includes('canPeep'), 'Peep is not hidden behind a live-only guard');
  assert.ok(!page.includes('Live call'), 'mic/live-call tab removed from navigation');
  assert.equal((page.match(/\{ id: '/g) || []).length, 6, 'exactly six navigation items');
  assert.ok(callCenter.includes('defaultPeepCall') && callCenter.includes('peep-hero-button'), 'prominent default peep at top');
  assert.ok(callCenter.includes("completed.find((call) => call.outcome.status === 'confirmed')"), 'default peep prefers confirmed closed call');
  const css = readFileSync(path.join(root, 'app/globals.css'), 'utf8');
  assert.ok(css.includes('grid-template-columns: repeat(6, minmax(0, 1fr))'), 'mobile nav six columns fit');
  assert.ok(!/\.mobile-nav \{[^}]*overflow-x: auto/.test(css), 'mobile nav does not overflow horizontally');
  assert.ok(page.includes('ErrorBoundary'), 'main views are wrapped in the error boundary');
  const errorBoundaryPath = path.join(root, 'components/ErrorBoundary.tsx');
  assert.ok(existsSync(errorBoundaryPath), 'error boundary component exists');
  const errorBoundary = readFileSync(errorBoundaryPath, 'utf8');
  assert.ok(errorBoundary.includes('Reset workspace') && errorBoundary.includes('Go home'), 'error boundary recovery actions present');


  const storageSource = readFileSync(path.join(root, 'lib/storage.ts'), 'utf8');
  assert.ok(storageSource.includes('harvestgate_visitor_id') && storageSource.includes('visitorRowId'), 'unique visitor workspace id');
  assert.ok(!storageSource.includes("ROW_ID = 'demo'"), 'no shared demo row');
  const pageSource = readFileSync(path.join(root, 'app/page.tsx'), 'utf8');
  assert.ok(pageSource.includes('advanceContinuousState'), 'page advances continuous state');
  assert.ok(pageSource.includes('createFreshState'), 'fresh visitor starts mid-work');
  assert.ok(pageSource.includes('weekStartedAt') || pageSource.includes('WEEK_DURATION_MS'), 'week boundary clock persisted');
  assert.ok(!pageSource.includes('12000'), '12-second reset loop removed');
  assert.ok(!pageSource.includes('rotateFarmersToNextWeek'), 'page no longer rotates and resets records');
  assert.ok(!/Next due week/.test(pageSource), 'old next-week reset message removed');
  assert.ok(pageSource.includes('backgroundCalls') && pageSource.includes('backgroundSimTime'), 'background queue wired into page');
  const rotated = sunday.rotateFarmersToNextWeek(data.farmers);
  assert.ok(sunday.dueThisWeek(rotated).length > 0, 'next due week has farmers');
  const freshPlan = sunday.planCampaign(data.farmers, sunday.initialSundayRecords(), sunday.DEFAULT_SETTINGS);
  assert.ok(freshPlan.calls.length > 0 && freshPlan.projectedVerdict.coverage >= 0.95, 'fresh visitor seeded campaign satiable');
  const fresh = sunday.createFreshState(Date.UTC(2026, 11, 20, 8, 0, 0));
  const freshVerdict = sunday.settingsVerdict(fresh.records, sunday.DEFAULT_SETTINGS);
  assert.ok(fresh.running && fresh.simTime > 0 && fresh.simTime < sunday.campaignEndSim(fresh.calls), 'fresh visitor is mid-campaign');
  assert.ok(freshVerdict.coverage > 0.389 && freshVerdict.coverage < sunday.SATIABLE_COVERAGE_THRESHOLD, 'fresh coverage is mid-work');
  assert.ok(fresh.calls.some((call) => fresh.simTime >= call.outcome.recordedAtSim), 'fresh visitor has closed calls');
  assert.ok(fresh.calls.some((call) => fresh.simTime >= call.startedAtSim && fresh.simTime < call.outcome.recordedAtSim), 'fresh visitor has live calls');
  assert.ok(sunday.SUNDAY_ACCELERATION >= 4 && sunday.SUNDAY_ACCELERATION <= 6, 'current campaign acceleration 4-6x');
  assert.equal(sunday.BACKGROUND_ACCELERATION, 1, 'background queue runs at 1x real time');
  assert.equal(sunday.WEEK_DURATION_MS, 7 * 24 * 60 * 60 * 1000, 'week boundary is 7 days');
  console.log('HarvestGate UI verification');
  console.log(`- Current date: ${data.CURRENT_DATE}`);
  console.log(`- First row: ${firstPage[0].id} ${firstPage[0].name} ${firstPageDates[0]}`);
  console.log(`- First 50 dates: ${firstPageDates[0]} → ${firstPageDates[firstPageDates.length - 1]}`);
  console.log(`- Rolled 2027 rows: ${sorted.filter((farmer) => data.rollHarvestDate(farmer.harvestDate).startsWith('2027-')).length}`);
  console.log('- Labels: Reset workspace, Workspace saved, Campaign clock, accelerated timeline');
  console.log(`- Continuous: fresh mid-work ${(freshVerdict.coverage * 100).toFixed(1)}%, ${sunday.SUNDAY_ACCELERATION}x current / ${sunday.BACKGROUND_ACCELERATION}x background, 7-day boundary`);
  console.log('PASS');
} finally {
  rmSync(outDir, { recursive: true, force: true });
}
