#!/usr/bin/env node
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const outDir = mkdtempSync(path.join(tmpdir(), 'harvestgate-peep-verify-'));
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

  const money = (value) => `₦${value.toLocaleString('en-NG')}`;
  function assertCall(call, label) {
    const text = call.transcript.map((line) => `${line.local}\n${line.english}`).join('\n');
    const e = call.extraction;
    if (e.baskets != null && e.basketKg != null && e.tonnes != null) {
      for (const exact of [`${e.baskets}`, `${e.basketKg}kg`, `${e.tonnes.toFixed(2)}t`]) {
        assert.ok(text.includes(exact), `${label}: transcript must include exact ${exact}`);
      }
      const quantity = call.transcript.find((line) => line.id.includes('-quantity-'));
      assert.ok(quantity, `${label}: quantity line exists`);
      for (const exact of [`${e.baskets}`, `${e.basketKg}kg`, `${e.tonnes.toFixed(2)}t`]) {
        assert.ok(quantity.local.includes(exact), `${label}: local quantity includes ${exact}`);
        assert.ok(quantity.english.includes(exact), `${label}: English quantity includes ${exact}`);
      }
    }
    for (const [field, key] of [
      ['priceAskedPerTonne', 'haggle'],
      ['priceCounterPerTonne', 'counter'],
    ]) {
      if (e[field] != null && call.outcome.status !== 'unreachable') {
        const line = call.transcript.find((item) => item.id.includes(`-${key}-`));
        assert.ok(line?.local.includes(money(e[field])), `${label}: local ${field} exact`);
        assert.ok(line?.english.includes(money(e[field])), `${label}: English ${field} exact`);
      }
    }
    if (call.outcome.status !== 'unreachable') {
      const settle = call.transcript.find((line) => line.id.includes('-settle-'));
      const settlePrice = e.priceAgreedPerTonne ?? e.priceAskedPerTonne;
      if (settlePrice != null) {
        assert.ok(settle?.local.includes(money(settlePrice)), `${label}: local settle price exact`);
        assert.ok(settle?.english.includes(money(settlePrice)), `${label}: English settle price exact`);
      }
      if (e.harvestDay != null) {
        const dayGate = call.transcript.find((line) => line.id.includes('-dayGate-'));
        assert.ok(dayGate?.local.includes(`D+${e.harvestDay}`), `${label}: local harvest day exact`);
        assert.ok(dayGate?.english.includes(`D+${e.harvestDay}`), `${label}: English harvest day exact`);
        if (e.gateSlotHour != null) {
          const gate = `${String(e.gateSlotHour).padStart(2, '0')}:00`;
          assert.ok(dayGate.local.includes(gate), `${label}: local gate exact`);
          assert.ok(dayGate.english.includes(gate), `${label}: English gate exact`);
        }
      }
    }
    assert.ok(!/18 baskets|eighteen basket|₦51,000|fifty-one thousand/i.test(text), `${label}: stale template numbers absent`);
  }

  const plan = sunday.planCampaign(data.farmers, sunday.initialSundayRecords(), sunday.DEFAULT_SETTINGS);
  assert.ok(plan.calls.length >= 19, 'campaign calls planned');
  plan.calls.forEach((call) => assertCall(call, `${call.id} ${call.language}`));

  // Browser regression: chips 122 baskets, 20kg, 2.44t in every language.
  for (const language of ['Yoruba', 'Hausa', 'Igbo', 'Pidgin']) {
    const base = structuredClone(plan.calls.find((call) => call.outcome.status === 'confirmed'));
    base.language = language;
    base.extraction = {
      baskets: 122,
      basketKg: 20,
      tonnes: 2.44,
      harvestDay: 4,
      gateSlotHour: 10,
      priceAskedPerTonne: 157500,
      priceCounterPerTonne: 145000,
      priceAgreedPerTonne: 151000,
      haggleRounds: 3,
    };
    base.transcript = sunday.buildPeepTranscript(base);
    assertCall(base, `synthetic ${language}`);
    const quantity = base.transcript.find((line) => line.id.includes('-quantity-'));
    assert.match(quantity.local, /122/);
    assert.match(quantity.local, /20kg/);
    assert.match(quantity.local, /2\.44t/);
    assert.match(quantity.english, /122 baskets/);
    assert.match(quantity.english, /20kg/);
    assert.match(quantity.english, /2\.44t/);
  }

  // Restored stale transcript must be regenerated from repaired extraction.
  const stale = structuredClone(plan.calls.find((call) => call.outcome.status === 'confirmed'));
  stale.extraction = {
    baskets: 122, basketKg: 20, tonnes: 2.44, harvestDay: 4, gateSlotHour: 10,
    priceAskedPerTonne: 157500, priceCounterPerTonne: 145000,
    priceAgreedPerTonne: 151000, haggleRounds: 3,
  };
  stale.outcome = {
    ...stale.outcome, tonnes: 2.44, priceAskedPerTonne: 157500,
    priceCounterPerTonne: 145000, priceAgreedPerTonne: 151000,
  };
  stale.transcript = [{
    id: 'stale', speaker: 'farmer', atSim: stale.startedAtSim + 10,
    local: 'I have 18 baskets and each basket weighs 18kg.',
    english: 'I have 18 baskets and each basket weighs 18kg.',
  }];
  const restored = storage.normalizeState({
    version: 4,
    farmers: data.farmers,
    records: sunday.initialSundayRecords(),
    calls: [stale],
    exceptions: [],
    rewards: [],
    settings: sunday.DEFAULT_SETTINGS,
    simTime: stale.outcome.recordedAtSim,
  });
  assert.ok(restored?.calls?.[0], 'restored call normalized');
  assertCall(restored.calls[0], 'restored stale transcript');
  assert.ok(!JSON.stringify(restored.calls[0].transcript).includes('18 baskets'), 'stale restored quantity removed');

  console.log('HarvestGate Peep consistency verification');
  console.log(`- Campaign calls checked: ${plan.calls.length}`);
  console.log('- Synthetic regression all languages: 122 baskets × 20kg = 2.44t, D+4, 10:00, asked/counter/agreed exact');
  console.log('- Restored stale 18/18 transcript regenerated from extraction');
  console.log('PASS');
} finally {
  rmSync(outDir, { recursive: true, force: true });
}
