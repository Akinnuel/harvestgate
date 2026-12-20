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

const LIVE_STATUSES: SundayCallStatus[] = ['ringing', 'in conversation', 'haggling'];

function peepHint(status: SundayCallStatus) {
  if (LIVE_STATUSES.includes(status)) return 'Listen live to this conversation';
  if (status === 'queued') return 'Peep will start when this call begins';
  return 'Replay this conversation';
}

function callStart(call: OrchestratedCall) {
  return Number.isFinite(call.startedAtSim) ? call.startedAtSim : 0;
}

function callEnd(call: OrchestratedCall) {
  return Number.isFinite(call.outcome?.recordedAtSim) ? call.outcome.recordedAtSim : Number.POSITIVE_INFINITY;
}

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
  const safeCalls = Array.isArray(calls) ? calls : [];
  const peepCall = safeCalls.find((call) => call.id === peepCallId) ?? null;
  const completed = safeCalls.filter((call) => simTime >= callEnd(call));
  const live = safeCalls.filter((call) => simTime >= callStart(call) && simTime < callEnd(call));
  const queued = safeCalls.filter((call) => simTime < callStart(call));
  const gapFillCalls = safeCalls.filter((call) => call.purpose === 'gap fill');
  const defaultPeepCall =
    live.find((call) => call.outcome.status === 'confirmed') ?? live[0] ??
    completed.find((call) => call.outcome.status === 'confirmed') ??
    completed.find((call) => call.outcome.status === 'partial') ??
    completed[0] ?? safeCalls[0] ?? null;
  const defaultStatus = defaultPeepCall ? callStatusAt(defaultPeepCall, simTime) : null;

  return (
    <section className="stack">
      {peepCall ? (
        <PeepPanel key={peepCall.id} call={peepCall} simTime={simTime} onClose={onClosePeep} />
      ) : (
        <div className="card peep-hero">
          <div>
            <div className="eyebrow">Eavesdrop</div>
            <h2>Peep live conversation</h2>
            <p>
              {defaultPeepCall
                ? `${defaultStatus && LIVE_STATUSES.includes(defaultStatus) ? 'Live now' : 'Replay'}: ${defaultPeepCall.agentName} → ${defaultPeepCall.farmerName} · ${defaultPeepCall.language} · ${defaultStatus}. Audio starts only when you peep; you only eavesdrop, no microphone or farmer role is needed.`
                : 'Calls will appear here as the campaign runs.'}
            </p>
          </div>
          {defaultPeepCall && (
            <button className="button primary peep-hero-button" onClick={() => onPeep(defaultPeepCall.id)}>
              Peep live conversation
            </button>
          )}
          <span className="pill pill-live">{live.length} live lane{live.length === 1 ? '' : 's'}</span>
        </div>
      )}

      <div className="card run-header">
        <div>
          <div className="eyebrow">Call center orchestration</div>
          <h2>Due farmers → four parallel agent lanes</h2>
          <p>The board auto-started from the weekly gap trigger. Calls run 90–240 seconds on a {SUNDAY_ACCELERATION}× accelerated timeline; outcomes write back only at close. Haggling follows the plant target and ceiling in Settings.</p>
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
        <div className="mini-metric"><strong>{formatSimClock(simTime)}</strong><span>Campaign clock</span></div>
      </div>

      <div className="lane-grid">
        {Array.from({ length: AGENT_LANES }, (_, laneIndex) => {
          const laneCalls = safeCalls.filter((call) => call.lane === laneIndex);
          const active = laneCalls.find((call) => simTime >= callStart(call) && simTime < callEnd(call));
          const next = laneCalls.find((call) => simTime < callStart(call));
          const last = [...laneCalls].reverse().find((call) => simTime >= callEnd(call));
          const call = active ?? next ?? last;
          const status = call ? callStatusAt(call, simTime) : 'queued';
          const isLive = LIVE_STATUSES.includes(status);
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
                    {(call.stages ?? []).map((stage) => (
                      <span key={stage.id} className={`stage-chip ${simTime >= stage.atSim ? 'done' : ''}`}>{stage.label}</span>
                    ))}
                  </div>
                  <div className="lane-price">
                    <span>Ask {formatNaira(call.extraction?.priceAskedPerTonne)}</span>
                    <span>Counter {formatNaira(call.extraction?.priceCounterPerTonne)}</span>
                    <span>Agreed {formatNaira(call.extraction?.priceAgreedPerTonne ?? call.outcome?.priceAgreedPerTonne)}</span>
                  </div>
                  <button
                    className={isLive ? 'button primary' : 'peep-button'}
                    onClick={() => onPeep(call.id)}
                    aria-label={`Peep live conversation: ${call.farmerName}`}
                    title={peepHint(status)}
                  >
                    Peep
                  </button>
                </>
              ) : <p className="empty">No call assigned.</p>}
            </article>
          );
        })}
      </div>

      <div className="card table-card">
        <div className="card-head"><span>Due-week + gap-fill queue</span><span className="muted">{safeCalls.length} farmers</span></div>
        <div className="table-scroll">
          <table className="data-table">
            <thead>
              <tr><th>Farmer</th><th>Language</th><th>District</th><th>Start</th><th>Status</th><th>Outcome</th><th>Price agreed</th><th>Peep</th></tr>
            </thead>
            <tbody>
              {safeCalls.map((call) => {
                const status = callStatusAt(call, simTime);
                const isLive = LIVE_STATUSES.includes(status);
                const haggleAt = Number.isFinite(call.stages?.[3]?.atSim) ? call.stages[3].atSim : Number.POSITIVE_INFINITY;
                return (
                  <tr key={call.id}>
                    <td>
                      {call.farmerName}
                      {call.purpose === 'gap fill' && <> <span className="pill pill-live">gap fill</span></>}
                    </td>
                    <td>{call.language}</td>
                    <td>{call.district}</td>
                    <td>{formatSimClock(callStart(call))}</td>
                    <td><span className={`pill ${statusClass[status]}`}>{status}</span></td>
                    <td>{simTime >= callEnd(call) ? call.outcome?.detail ?? '—' : '—'}</td>
                    <td>{simTime >= haggleAt ? formatNaira(call.extraction?.priceAgreedPerTonne ?? call.outcome?.priceAgreedPerTonne) : '—'}</td>
                    <td>
                      <button
                        className={isLive ? 'button primary' : 'peep-button'}
                        onClick={() => onPeep(call.id)}
                        aria-label={`Peep live conversation: ${call.farmerName}`}
                        title={peepHint(status)}
                      >
                        Peep
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <div className="card-foot">Haggle rule: ask → counter toward ₦{settings.targetPricePerTonne.toLocaleString()} → agree only ≤ ₦{settings.maxHaggleCeilingPerTonne.toLocaleString()} → otherwise exception.</div>
      </div>
    </section>
  );
}
