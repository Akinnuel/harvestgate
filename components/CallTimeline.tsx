'use client';

import { CAMPAIGN_ACCELERATION, clampSimElapsed, formatSimClock } from '@/lib/sim';
import type { CallPurpose, CallStage, CampaignCall, OutcomeStatus } from '@/lib/types';

const purposeLabels: Record<CallPurpose, string> = {
  primary: 'Primary call',
  retry: 'Retry after escalation',
  'gap-fill': 'Gap-fill call',
  replacement: 'Replacement call',
  callback: 'Rescheduled callback',
};

const outcomeLabels: Record<OutcomeStatus, string> = {
  confirmed: 'confirmed',
  partial: 'partial quantity',
  declined: 'declined / side-sold',
  unreachable: 'unreachable',
  callback: 'callback later',
  conflict: 'conflict',
  'risk-intervention': 'side-selling intervention',
  'price-reward': 'price/reward request',
  'needs-review': 'needs review',
};

const outcomeClass: Record<OutcomeStatus, string> = {
  confirmed: 'pill-good',
  partial: 'pill-live',
  declined: 'pill-alert',
  unreachable: 'pill-alert',
  callback: 'pill-live',
  conflict: 'pill-alert',
  'risk-intervention': 'pill-live',
  'price-reward': 'pill-live',
  'needs-review': 'pill-alert',
};

type StageStatus = 'done' | 'active' | 'upcoming' | 'skipped';

function shortName(call: CampaignCall) {
  return call.farmerName.replace(' (dummy)', '');
}

function currentStageFor(call: CampaignCall, simTime: number): CallStage {
  const reached = call.stages.filter((stage) => stage.atSim <= simTime && !stage.skipped);
  return reached.length ? reached[reached.length - 1] : call.stages[0];
}

function stageStatus(call: CampaignCall, stage: CallStage, simTime: number, currentStage: CallStage): StageStatus {
  const completed = simTime >= call.outcome.recordedAtSim;
  if (stage.skipped) return completed ? 'skipped' : 'upcoming';
  if (completed) return 'done';
  if (stage.stage === currentStage.stage) return 'active';
  if (stage.atSim <= simTime) return 'done';
  return 'upcoming';
}

function ActiveCallCard({ call, simTime }: { call: CampaignCall; simTime: number }) {
  const elapsed = clampSimElapsed(simTime, call.startedAtSim, call.durationSim);
  const percent = Math.min(100, (elapsed / call.durationSim) * 100);
  const currentStage = currentStageFor(call, simTime);

  return (
    <div className="active-call">
      <div className="active-call-head">
        <div>
          <strong>{shortName(call)} · {call.language}</strong>
          <span>{purposeLabels[call.purpose]} · {call.district} · {call.clusterName}</span>
        </div>
        <div className="call-timer">
          <strong>{formatSimClock(elapsed)} / {formatSimClock(call.durationSim)}</strong>
          <span>simulated time · {Math.round(call.durationSim)}s call</span>
        </div>
      </div>
      <div className="call-progress" aria-hidden="true">
        <span style={{ width: `${percent}%` }} />
      </div>
      <ol className="stage-chips" aria-label={`Stages for call to ${shortName(call)}`}>
        {call.stages.map((stage) => {
          const status = stageStatus(call, stage, simTime, currentStage);
          return (
            <li key={stage.stage} className={`stage-chip ${status}`}>
              <span>{stage.label}</span>
            </li>
          );
        })}
      </ol>
      <div className="stage-current">
        <span className="pill pill-live">{currentStage.label}</span>
        <p>{currentStage.detail}</p>
        {currentStage.line && <p className="local">{currentStage.line}</p>}
        {currentStage.english && <p className="translation">{currentStage.english}</p>}
      </div>
      <p className="call-close-note">
        Confirmation is written only after the close stage; no outcome or tonnage is shown while the call is live.
      </p>
    </div>
  );
}

function CompletedCallRow({ call, simTime }: { call: CampaignCall; simTime: number }) {
  const currentStage = currentStageFor(call, simTime);
  return (
    <li>
      <details>
        <summary>
          <span className="call-summary-main">
            <strong>{shortName(call)}</strong>
            <span>{call.language} · {purposeLabels[call.purpose]} · {call.district}</span>
          </span>
          <span className="call-summary-meta">
            <span className="pill">{formatSimClock(call.durationSim)} simulated</span>
            <span className={`pill ${outcomeClass[call.outcome.status]}`}>
              {outcomeLabels[call.outcome.status]}
              {call.outcome.tonnes > 0 ? ` · ${call.outcome.tonnes.toFixed(2)}t` : ''}
            </span>
          </span>
        </summary>
        <div className="call-details">
          <p className="muted">
            Simulated duration {formatSimClock(call.durationSim)} ({Math.round(call.durationSim)}s). Recorded at close only.
          </p>
          <ol className="stage-list compact">
            {call.stages.map((stage) => {
              const status = stageStatus(call, stage, simTime, currentStage);
              return (
                <li key={stage.stage} className={`stage-row ${status}`}>
                  <div className="stage-row-head">
                    <strong>{stage.label}</strong>
                    <span className="stage-state">{status}</span>
                  </div>
                  <p>{stage.detail}</p>
                  {stage.skipped && stage.skipReason && <p className="muted">Skipped: {stage.skipReason}</p>}
                  {stage.line && !stage.skipped && <p className="local">{stage.line}</p>}
                  {stage.english && !stage.skipped && <p className="translation">{stage.english}</p>}
                </li>
              );
            })}
          </ol>
          <p className="feed-action">{call.outcome.detail}</p>
          {call.outcome.action && <p className="feed-action">Action: {call.outcome.action}</p>}
        </div>
      </details>
    </li>
  );
}

export default function CallTimeline({ calls, simTime }: { calls: CampaignCall[]; simTime: number }) {
  const revealed = calls.filter((call) => call.startedAtSim <= simTime);
  if (revealed.length === 0) return null;
  const active = revealed.filter((call) => simTime < call.outcome.recordedAtSim);
  const completed = revealed
    .filter((call) => simTime >= call.outcome.recordedAtSim)
    .sort((a, b) => b.outcome.recordedAtSim - a.outcome.recordedAtSim);

  return (
    <article className="card call-timeline-card">
      <div className="card-head">
        <span>Call timeline</span>
        <span className="muted">
          {active.length} live · {completed.length} closed · simulated time · {CAMPAIGN_ACCELERATION}× accelerated
        </span>
      </div>

      {active.length > 0 && (
        <div className="active-calls" aria-live="polite">
          {active.map((call) => (
            <ActiveCallCard key={call.id} call={call} simTime={simTime} />
          ))}
        </div>
      )}

      {completed.length > 0 && (
        <div className="completed-calls">
          <div className="card-head compact">
            <span>Closed calls</span>
            <span className="muted">{completed.length} · tap to inspect stages</span>
          </div>
          <ul className="completed-call-list">
            {completed.map((call) => (
              <CompletedCallRow key={call.id} call={call} simTime={simTime} />
            ))}
          </ul>
        </div>
      )}
    </article>
  );
}
