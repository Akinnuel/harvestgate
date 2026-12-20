'use client';

import { AUTO_START_COVERAGE_THRESHOLD, SATIABLE_COVERAGE_THRESHOLD, SUNDAY_ACCELERATION, formatNaira, settingsGateHours } from '@/lib/sunday';
import { SLOT_CAPACITY_TRUCKS } from '@/lib/data';
import { formatSimClock } from '@/lib/sim';
import type { OrchestratedCall, PlantSettings, SundayException, Truckload } from '@/lib/types';
import type { SettingsVerdict } from '@/lib/sunday';

export default function DashboardView({
  verdict,
  districts,
  calls,
  simTime,
  running,
  paused,
  exceptions,
  settings,
  truckloads,
}: {
  verdict: SettingsVerdict;
  districts: Array<{ district: string; demand: number; committed: number; fill: number; gap: number }>;
  calls: OrchestratedCall[];
  simTime: number;
  running: boolean;
  paused: boolean;
  exceptions: SundayException[];
  settings: PlantSettings;
  truckloads: Truckload[];
}) {
  const pending = exceptions.filter((item) => item.status === 'pending').length;
  const live = calls.filter((call) => simTime >= call.startedAtSim && simTime < call.outcome.recordedAtSim).length;
  const closed = calls.filter((call) => simTime >= call.outcome.recordedAtSim).length;
  const gapFillCalls = calls.filter((call) => call.purpose === 'gap fill');
  const tomorrowLoads = truckloads.filter((load) => load.day === 1);
  const gateHours = settingsGateHours(settings);

  return (
    <section className="stack">
      <div className="verdict-grid">
        <article className="card verdict-card">
          <div className="eyebrow">Weekly supply verdict</div>
          <h1>{verdict.verdict}</h1>
          <div className="verdict-row" aria-live="polite">
            <div className="verdict-number">{Math.round(verdict.coverage * 100)}%</div>
            <span className={`pill ${verdict.coverage < 0.75 ? 'pill-alert' : verdict.coverage < 0.9 ? 'pill-live' : 'pill-good'}`}>
              {verdict.committedTonnes.toFixed(1)}t / {verdict.needTonnes.toFixed(0)}t
            </span>
          </div>
          <div className="supply-meter" aria-hidden="true"><span style={{ width: `${Math.min(100, verdict.coverage * 100)}%` }} /></div>
          <dl className="verdict-facts">
            <div><dt>{settings.crop} need</dt><dd>{verdict.needTonnes.toFixed(0)}t</dd></div>
            <div><dt>Committed</dt><dd>{verdict.committedTonnes.toFixed(1)}t</dd></div>
            <div><dt>Gap</dt><dd className="accent">{verdict.gapTonnes.toFixed(1)}t</dd></div>
          </dl>
          <p className="helper">Counts confirmed and partial call outcomes; unverified rows stay out of the total. The campaign auto-started because coverage was below the {Math.round(AUTO_START_COVERAGE_THRESHOLD * 100)}% gap trigger.</p>
        </article>

        <article className="card agent-card">
          <div className="card-head"><span>Autonomous campaign</span><span className={`pill ${running && !paused ? 'pill-live' : 'pill-good'}`}>{running ? (paused ? 'paused override' : 'auto-running') : 'run complete'}</span></div>
          <div className="metric-grid">
            <div className="metric"><strong>{live}</strong><span>live lanes</span></div>
            <div className="metric"><strong>{closed}/{calls.length}</strong><span>calls closed</span></div>
            <div className="metric"><strong>{pending}</strong><span>exceptions</span></div>
            <div className="metric"><strong>{formatNaira(settings.targetPricePerTonne)}</strong><span>target / tonne</span></div>
          </div>
          <div className="sim-status"><span className="pill pill-live">sim clock {formatSimClock(simTime)}</span><span>{SUNDAY_ACCELERATION}× accelerated playback · natural calls are 90–240 simulated seconds</span></div>
          {gapFillCalls.length > 0 && (
            <p className="helper">
              Gap-fill wave: {gapFillCalls.length} backup call{gapFillCalls.length === 1 ? '' : 's'} from the next harvest window pull early harvest forward to reach the {Math.round(SATIABLE_COVERAGE_THRESHOLD * 100)}% satiable target.
            </p>
          )}
          <p className="helper">There is no manual Run ignition. Pause/Resume is the only human override.</p>
        </article>
      </div>

      <div className="home-secondary">
        <article className="card">
          <div className="card-head"><span>Where the weekly gap sits</span><span className="muted">counted outcomes</span></div>
          <ul className="district-list">
            {districts.map((row) => (
              <li key={row.district}>
                <span>{row.district}</span>
                <span className="track"><span style={{ width: `${row.fill * 100}%` }} /></span>
                <strong>{Math.round(row.fill * 100)}%</strong>
                <span className="accent">-{row.gap.toFixed(0)}t</span>
              </li>
            ))}
          </ul>
        </article>

        <article className="card">
          <div className="card-head"><span>Tomorrow’s gate</span><span className="muted">{tomorrowLoads.length} loads · max {SLOT_CAPACITY_TRUCKS}/slot</span></div>
          <div className="slot-board">
            {gateHours.map((hour) => {
              const count = tomorrowLoads.filter((load) => load.slotHour === hour).length;
              return <div className={`slot ${count >= SLOT_CAPACITY_TRUCKS ? 'full' : ''}`} key={hour}><strong>{String(hour).padStart(2, '0')}:00</strong><span>{count}/{SLOT_CAPACITY_TRUCKS}</span></div>;
            })}
          </div>
          <div className="card-foot">Slots are derived from counted rows and the plant gate-hour settings.</div>
        </article>
      </div>
    </section>
  );
}
