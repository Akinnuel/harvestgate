'use client';

import PeepPanel from '@/components/PeepPanel';
import { AGENT_LANES, SATIABLE_COVERAGE_THRESHOLD, SUNDAY_ACCELERATION, callStatusAt, formatNaira } from '@/lib/sunday';
import { formatSimClock } from '@/lib/sim';
import type { OrchestratedCall, PlantSettings, SundayCallStatus } from '@/lib/types';

const statusClass: Record<SundayCallStatus, string> = {
  queued: '',
  ringing: 'pill-live',
  'in conversation': 'pill-live',
  haggling: 'pill-live',
  confirmed: 'pill-good',
  partial: 'pill-live',
  declined: 'pill-alert',
  unreachable: 'pill-alert',
  callback: 'pill-live',
  conflict: 'pill-alert',
  escalated: 'pill-alert',
};

export default function CallCenterView({
  calls,
  simTime,
  running,
  paused,
  settings,
  peepCallId,
  onTogglePause,
  onPeep,
  onClosePeep,
}: {
  calls: OrchestratedCall[];
  simTime: number;
  running: boolean;
  paused: boolean;
  settings: PlantSettings;
  peepCallId: string | null;
  onTogglePause: () => void;
  onPeep: (id: string) => void;
  onClosePeep: () => void;
}) {
  const peepCall = calls.find((call) => call.id === peepCallId) ?? null;
  const completed = calls.filter((call) => simTime >= call.outcome.recordedAtSim);
  const live = calls.filter((call) => simTime >= call.startedAtSim && simTime < call.outcome.recordedAtSim);
  const queued = calls.filter((call) => simTime < call.startedAtSim);
  const gapFillCalls = calls.filter((call) => call.purpose === 'gap fill');

  return (
    <section className="stack">
      <div className="card run-header">
        <div>
          <div className="eyebrow">Call center orchestration</div>
          <h2>Due farmers → four parallel agent lanes</h2>
          <p>The board auto-started from the weekly gap trigger. Calls are natural 90–240 second simulations played back at {SUNDAY_ACCELERATION}×; outcomes write back only at close. Haggling follows the plant target and ceiling in Settings.</p>
          {gapFillCalls.length > 0 && (
            <p className="helper">
              Gap-fill wave: after the due-week queue, {gapFillCalls.length} backup call{gapFillCalls.length === 1 ? '' : 's'} from the next harvest calendar pull early harvest forward to reach the {Math.round(SATIABLE_COVERAGE_THRESHOLD * 100)}% satiable target.
            </p>
          )}
        </div>
        <div className="call-center-controls">
          <span className={`pill ${running && !paused ? 'pill-live' : 'pill-good'}`}>{running ? (paused ? 'paused' : 'auto-running') : 'complete'}</span>
          <button className={paused ? 'button primary' : 'ghost'} onClick={onTogglePause} disabled={!running}>
            {paused ? 'Resume' : 'Pause'}
          </button>
        </div>
      </div>

      <div className="run-metrics" aria-live="polite">
        <div className="mini-metric"><strong>{queued.length}</strong><span>queued due farmers</span></div>
        <div className="mini-metric"><strong>{live.length}</strong><span>live lanes</span></div>
        <div className="mini-metric"><strong>{completed.length}</strong><span>closed calls</span></div>
        <div className="mini-metric"><strong>{formatSimClock(simTime)}</strong><span>simulated clock</span></div>
      </div>

      <div className="lane-grid">
        {Array.from({ length: AGENT_LANES }, (_, laneIndex) => {
          const laneCalls = calls.filter((call) => call.lane === laneIndex);
          const active = laneCalls.find((call) => simTime >= call.startedAtSim && simTime < call.outcome.recordedAtSim);
          const next = laneCalls.find((call) => simTime < call.startedAtSim);
          const last = [...laneCalls].reverse().find((call) => simTime >= call.outcome.recordedAtSim);
          const call = active ?? next ?? last;
          const status = call ? callStatusAt(call, simTime) : 'queued';
          return (
            <article className="lane-card" key={laneIndex}>
              <div className="card-head compact">
                <span>Lane {laneIndex + 1}</span>
                <span className={`pill ${statusClass[status]}`}>{status}</span>
              </div>
              {call ? (
                <>
                  <strong>{call.agentName}</strong>
                  <span>{call.farmerName}</span>
                  <span className="muted">{call.purpose === 'gap fill' ? 'Gap fill · ' : ''}{call.language} · {call.district} · {call.clusterName}</span>
                  <div className="stage-strip">
                    {call.stages.map((stage) => (
                      <span key={stage.id} className={`stage-chip ${simTime >= stage.atSim ? 'done' : ''}`}>{stage.label}</span>
                    ))}
                  </div>
                  <div className="lane-price">
                    <span>Ask {formatNaira(call.extraction.priceAskedPerTonne)}</span>
                    <span>Counter {formatNaira(call.extraction.priceCounterPerTonne)}</span>
                    <span>Agreed {formatNaira(call.extraction.priceAgreedPerTonne)}</span>
                  </div>
                  {['ringing', 'in conversation', 'haggling'].includes(status) && (
                    <button className="button primary" onClick={() => onPeep(call.id)}>Peep audio</button>
                  )}
                </>
              ) : <p className="empty">No call assigned.</p>}
            </article>
          );
        })}
      </div>

      <div className="card table-card">
        <div className="card-head"><span>Due-week + gap-fill queue</span><span className="muted">{calls.length} dummy farmers</span></div>
        <div className="table-scroll">
          <table className="data-table">
            <thead>
              <tr><th>Farmer</th><th>Language</th><th>District</th><th>Start</th><th>Status</th><th>Outcome</th><th>Price agreed</th><th>Peep</th></tr>
            </thead>
            <tbody>
              {calls.map((call) => {
                const status = callStatusAt(call, simTime);
                const canPeep = ['ringing', 'in conversation', 'haggling'].includes(status);
                return (
                  <tr key={call.id}>
                    <td>
                      {call.farmerName}
                      {call.purpose === 'gap fill' && <> <span className="pill pill-live">gap fill</span></>}
                    </td>
                    <td>{call.language}</td>
                    <td>{call.district}</td>
                    <td>{formatSimClock(call.startedAtSim)}</td>
                    <td><span className={`pill ${statusClass[status]}`}>{status}</span></td>
                    <td>{simTime >= call.outcome.recordedAtSim ? call.outcome.detail : '—'}</td>
                    <td>{simTime >= call.stages[3].atSim ? formatNaira(call.extraction.priceAgreedPerTonne) : '—'}</td>
                    <td>
                      {canPeep ? <button className="peep-button" onClick={() => onPeep(call.id)}>Peep</button> : <span className="muted">—</span>}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <div className="card-foot">Haggle rule: ask → counter toward ₦{settings.targetPricePerTonne.toLocaleString()} → agree only ≤ ₦{settings.maxHaggleCeilingPerTonne.toLocaleString()} → otherwise exception.</div>
      </div>

      {peepCall && <PeepPanel call={peepCall} simTime={simTime} onClose={onClosePeep} />}
    </section>
  );
}
