'use client';

import { useEffect, useState } from 'react';
import { DEFAULT_SETTINGS, settingsGateHours, settingsVerdict } from '@/lib/sunday';
import type { PlantSettings, SupplyRecord } from '@/lib/types';

export default function SettingsView({
  settings,
  records,
  onChange,
}: {
  settings: PlantSettings;
  records: SupplyRecord[];
  onChange: (next: PlantSettings) => void;
}) {
  const [draft, setDraft] = useState<PlantSettings>(settings);
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    setDraft(settings);
  }, [settings]);
  const verdict = settingsVerdict(records, draft);
  const hours = settingsGateHours(draft);

  function update<K extends keyof PlantSettings>(key: K, value: PlantSettings[K]) {
    setSaved(false);
    setDraft((current) => ({ ...current, [key]: value }));
  }

  function updateNumber(key: keyof PlantSettings, value: string) {
    const parsed = Number(value.replace(/,/g, ''));
    update(key, (Number.isFinite(parsed) ? parsed : 0) as never);
  }

  function save() {
    const normalized = {
      ...draft,
      plantNeedTonnesPerWeek: Math.max(1, Number(draft.plantNeedTonnesPerWeek) || 1),
      targetPricePerTonne: Math.max(1, Number(draft.targetPricePerTonne) || 1),
      maxHaggleCeilingPerTonne: Math.max(1, Number(draft.maxHaggleCeilingPerTonne) || 1),
      loyaltyRewardNaira: Math.max(0, Number(draft.loyaltyRewardNaira) || 0),
      gateStartHour: Math.max(0, Math.min(23, Math.round(Number(draft.gateStartHour) || 0))),
      gateEndHour: Math.max(1, Math.min(23, Math.round(Number(draft.gateEndHour) || 1))),
    };
    if (normalized.gateEndHour <= normalized.gateStartHour) normalized.gateEndHour = Math.min(23, normalized.gateStartHour + 1);
    onChange(normalized);
    setSaved(true);
  }

  return (
    <section className="stack">
      <div className="card">
        <div className="card-head"><span>Plant settings</span><span className="pill">Plant profile</span></div>
        <p className="helper">These values drive the weekly verdict, haggle limits, gate planning, and reward ledger. Changes persist through the existing storage adapter.</p>
        <div className="settings-grid">
          <label className="field">
            <span>Plant need (tonnes / week)</span>
            <input inputMode="decimal" value={draft.plantNeedTonnesPerWeek} onChange={(event) => updateNumber('plantNeedTonnesPerWeek', event.target.value)} />
          </label>
          <label className="field">
            <span>Crop</span>
            <input value={draft.crop} onChange={(event) => update('crop', event.target.value)} />
          </label>
          <label className="field">
            <span>Target price (₦ / tonne)</span>
            <input inputMode="decimal" value={draft.targetPricePerTonne} onChange={(event) => updateNumber('targetPricePerTonne', event.target.value)} />
          </label>
          <label className="field">
            <span>Max haggle ceiling (₦ / tonne)</span>
            <input inputMode="decimal" value={draft.maxHaggleCeilingPerTonne} onChange={(event) => updateNumber('maxHaggleCeilingPerTonne', event.target.value)} />
          </label>
          <label className="field">
            <span>Loyalty reward (₦)</span>
            <input inputMode="decimal" value={draft.loyaltyRewardNaira} onChange={(event) => updateNumber('loyaltyRewardNaira', event.target.value)} />
          </label>
          <div className="field">
            <span>Gate hours</span>
            <div className="gate-range">
              <select value={draft.gateStartHour} onChange={(event) => update('gateStartHour', Number(event.target.value))}>
                {Array.from({ length: 24 }, (_, hour) => <option key={hour} value={hour}>{String(hour).padStart(2, '0')}:00</option>)}
              </select>
              <span>to</span>
              <select value={draft.gateEndHour} onChange={(event) => update('gateEndHour', Number(event.target.value))}>
                {Array.from({ length: 24 }, (_, hour) => <option key={hour} value={hour}>{String(hour).padStart(2, '0')}:00</option>)}
              </select>
            </div>
          </div>
        </div>
        <div className="settings-actions">
          <button className="button primary" onClick={save}>Save settings</button>
          <button className="ghost" onClick={() => { setDraft(DEFAULT_SETTINGS); setSaved(false); }}>Restore defaults</button>
          {saved && <span className="pill pill-good">saved</span>}
        </div>
      </div>

      <div className="card">
        <div className="card-head"><span>How the agent will haggle</span><span className="muted">rule preview</span></div>
        <ul className="rule-list">
          <li>Farmer asks a price → agent counters toward the ₦{draft.targetPricePerTonne.toLocaleString()}/t target.</li>
          <li>Agent may agree only at or below the ₦{draft.maxHaggleCeilingPerTonne.toLocaleString()}/t ceiling.</li>
          <li>If the ask stays above ceiling, no tonnes are confirmed and a price exception reaches the plant manager.</li>
        </ul>
        <div className="metric-grid">
          <div className="metric"><strong>{Math.round(verdict.coverage * 100)}%</strong><span>coverage at these settings</span></div>
          <div className="metric">
            <strong>{verdict.gapTonnes < 0 ? `+${Math.abs(verdict.gapTonnes).toFixed(1)}t` : `${verdict.gapTonnes.toFixed(1)}t`}</strong>
            <span>{verdict.gapTonnes < 0 ? 'weekly surplus' : 'weekly gap'}</span>
          </div>
        </div>
        <div className="card-foot">Gate slots will use {hours.length} hourly slots ({String(draft.gateStartHour).padStart(2, '0')}:00–{String(draft.gateEndHour).padStart(2, '0')}:00), maximum eight trucks each.</div>
      </div>
    </section>
  );
}
