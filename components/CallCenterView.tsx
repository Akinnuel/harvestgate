'use client';

import PeepPanel from '@/components/PeepPanel';
import {
  AGENT_LANES,
  BACKGROUND_ACCELERATION,
  SATIABLE_COVERAGE_THRESHOLD,
  SUNDAY_ACCELERATION,
  callStatusAt,
  campaignEndSim,
  formatNaira,
} from '@/lib/sunday';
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
  backgroundCalls = [],
  backgroundSimTime = 0,
  backgroundPrepared = false,
  backgroundRunning = false,
  campaignWeekOffset = 0,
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
  backgroundCalls?: OrchestratedCall[];
  backgroundSimTime?: number;
  backgroundPrepared?: boolean;
  backgroundRunning?: boolean;
  campaignWeekOffset?: number;
}) {
  const safeCalls = Array.isArray(calls) ? calls : [];
  const safeBackgroundCalls = Array.isArray(backgroundCalls) ? backgroundCalls : [];
  const currentEnd = campaignEndSim(safeCalls);
  const currentComplete = !running || simTime >= currentEnd;
  const backgroundActive = backgroundPrepared && currentComplete && safeBackgroundCalls.length > 0;
  const activeCalls = backgroundActive ? safeBackgroundCalls : safeCalls;
  const activeSim = backgroundActive ? backgroundSimTime : simTime;

  const peepBackgroundCall = safeBackgroundCalls.find((call) => call.id === peepCallId) ?? null;
  const peepCurrentCall = safeCalls.find((call) => call.id === peepCallId) ?? null;
  const peepCall = peepBackgroundCall ?? peepCurrentCall;
  const peepSimTime = peepBackgroundCall ? backgroundSimTime : simTime;

  const completed = activeCalls.filter((call) => activeSim >= callEnd(call));
  const live = activeCalls.filter((call) => activeSim >= callStart(call) && activeSim < callEnd(call));
  const queued = activeCalls.filter((call) => activeSim < callStart(call));
  const currentCompleted = safeCalls.filter((call) => simTime >= callEnd(call));
  const gapFillCalls = activeCalls.filter((call) => call.purpose === 'gap fill');
  const fallbackReplay =
    currentCompleted.find((call) => call.outcome.status === 'confirmed') ??
    currentCompleted.find((call) => call.outcome.status === 'partial') ??
    currentCompleted[0] ?? safeCalls[0] ?? null;
  const defaultPeepCall =
    live.find((call) => call.outcome.status === 'confirmed') ?? live[0] ??
    completed.find((call) => call.outcome.status === 'confirmed') ??
    completed.find((call) => call.outcome.status === 'partial') ??
    completed[0] ?? fallbackReplay ?? safeCalls[0] ?? null;
  const defaultIsBackground = defaultPeepCall
    ? safeBackgroundCalls.some((call) => call.id === defaultPeepCall.id)
    : false;
  const defaultSim = defaultIsBackground ? backgroundSimTime : simTime;
  const defaultStatus = defaultPeepCall ? callStatusAt(defaultPeepCall, defaultSim) : null;

  const queueRows: Array<{ call: OrchestratedCall; clock: number; scope: 'current' | 'next' }> = backgroundActive
    ? [
        ...safeBackgroundCalls.map((call) => ({ call, clock: backgroundSimTime, scope: 'next' as const })),
        ...safeCalls.map((call) => ({ call, clock: simTime, scope: 'current' as const })),
      ]
    : safeCalls.map((call) => ({ call, clock: simTime, scope: 'current' as const }));

  const activeStatus = paused && (running || backgroundActive)
    ? 'paused'
    : running
      ? 'auto-running'
      : backgroundRunning
        ? 'next week securing'
        : 'complete';

  return (
    <section className="stack">
      {peepCall ? (
        <PeepPanel key={peepCall.id} call={peepCall} simTime={peepSimTime} onClose={onClosePeep} />
      ) : (
        <div className="card peep-hero">
          <div>
            <div className="eyebrow">Eavesdrop</div>
            <h2>Peep live conversation</h2>
            <p>
              {defaultPeepCall
                ? `${defaultStatus && LIVE_STATUSES.includes(defaultStatus) ? 'Live now' : 'Replay'}: ${defaultPeepCall.agentName} → ${defaultPeepCall.farmerName} · ${defaultPeepCall.language} · ${defaultStatus}.${defaultIsBackground ? ' Background next-week queue.' : ''} Audio starts only when you peep; you only eavesdrop, no microphone or farmer role is needed.`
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
          <h2>{backgroundActive ? 'Next week background → four parallel agent lanes' : 'Due farmers → four parallel agent lanes'}</h2>
          <p>
            The board auto-started from the weekly gap trigger. Calls run 90–240 seconds on a {SUNDAY_ACCELERATION}× accelerated timeline; outcomes write back only at close.
            {backgroundActive ? ` Current week ${campaignWeekOffset + 1} stays locked while the next-week queue runs at ${BACKGROUND_ACCELERATION}× real time.` : ''}
            {' '}Haggling follows the plant target and ceiling in Settings.
          </p>
          {gapFillCalls.length > 0 && (
            <p className="helper">
              Gap-fill wave: after the due-week queue, {gapFillCalls.length} backup call{gapFillCalls.length === 1 ? '' : 's'} from the next harvest calendar pull early harvest forward to reach the {Math.round(SATIABLE_COVERAGE_THRESHOLD * 100)}% satiable target.
            </p>
          )}
        </div>
        <div className="call-center-controls">
          <span className={`pill ${(running && !paused) || backgroundRunning ? 'pill-live' : 'pill-good'}`}>{activeStatus}</span>
          <button className={paused ? 'button primary' : 'ghost'} onClick={onTogglePause} disabled={!running && !backgroundActive}>
            {paused ? 'Resume' : 'Pause'}
          </button>
        </div>
      </div>

      <div className="run-metrics" aria-live="polite">
        <div className="mini-metric"><strong>{queued.length}</strong><span>{backgroundActive ? 'queued next week' : 'queued due farmers'}</span></div>
        <div className="mini-metric"><strong>{live.length}</strong><span>{backgroundActive ? 'background lanes' : 'live lanes'}</span></div>
        <div className="mini-metric"><strong>{completed.length}</strong><span>{backgroundActive ? 'next-week calls closed' : 'closed calls'}</span></div>
        <div className="mini-metric"><strong>{formatSimClock(activeSim)}</strong><span>{backgroundActive ? 'Background clock' : 'Campaign clock'}</span></div>
      </div>

      <div className="lane-grid">
        {Array.from({ length: AGENT_LANES }, (_, laneIndex) => {
          const laneCalls = activeCalls.filter((call) => call.lane === laneIndex);
          const active = laneCalls.find((call) => activeSim >= callStart(call) && activeSim < callEnd(call));
          const next = laneCalls.find((call) => activeSim < callStart(call));
          const last = [...laneCalls].reverse().find((call) => activeSim >= callEnd(call));
          const call = active ?? next ?? last;
          const status = call ? callStatusAt(call, activeSim) : 'queued';
          const isLive = LIVE_STATUSES.includes(status);
          return (
            <article className="lane-card" key={laneIndex}>
              <div className="card-head compact">
                <span>Lane {laneIndex + 1}{backgroundActive ? ' · next week' : ''}</span>
                <span className={`pill ${statusClass[status]}`}>{status}</span>
              </div>
              {call ? (
                <>
                  <strong>{call.agentName}</strong>
                  <span>{call.farmerName}</span>
                  <span className="muted">{call.purpose === 'gap fill' ? 'Gap fill · ' : ''}{call.language} · {call.district} · {call.clusterName}</span>
                  <div className="stage-strip">
                    {(call.stages ?? []).map((stage) => (
                      <span key={stage.id} className={`stage-chip ${activeSim >= stage.atSim ? 'done' : ''}`}>{stage.label}</span>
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
        <div className="card-head"><span>{backgroundActive ? 'Next-week background + current replay queue' : 'Due-week + gap-fill queue'}</span><span className="muted">{queueRows.length} farmers</span></div>
        <div className="table-scroll">
          <table className="data-table">
            <thead>
              <tr><th>Farmer</th><th>Language</th><th>District</th><th>Start</th><th>Status</th><th>Outcome</th><th>Price agreed</th><th>Peep</th></tr>
            </thead>
            <tbody>
              {queueRows.map(({ call, clock, scope }) => {
                const status = callStatusAt(call, clock);
                const isLive = LIVE_STATUSES.includes(status);
                const haggleAt = Number.isFinite(call.stages?.[3]?.atSim) ? call.stages[3].atSim : Number.POSITIVE_INFINITY;
                return (
                  <tr key={`${scope}-${call.id}`}>
                    <td>
                      {call.farmerName}
                      {scope === 'next' && <> <span className="pill pill-live">next week</span></>}
                      {backgroundActive && scope === 'current' && <> <span className="pill">replay</span></>}
                      {call.purpose === 'gap fill' && <> <span className="pill pill-live">gap fill</span></>}
                    </td>
                    <td>{call.language}</td>
                    <td>{call.district}</td>
                    <td>{formatSimClock(callStart(call))}</td>
                    <td><span className={`pill ${statusClass[status]}`}>{status}</span></td>
                    <td>{clock >= callEnd(call) ? call.outcome?.detail ?? '—' : '—'}</td>
                    <td>{clock >= haggleAt ? formatNaira(call.extraction?.priceAgreedPerTonne ?? call.outcome?.priceAgreedPerTonne) : '—'}</td>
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
