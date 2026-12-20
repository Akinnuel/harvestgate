'use client';

import CallTimeline from '@/components/CallTimeline';
import type { LiveVerdict } from '@/lib/data';
import { formatSimClock } from '@/lib/sim';
import type {
  CampaignCall,
  CampaignEvent,
  CampaignState,
  ExceptionTask,
  ExceptionType,
  OutcomeStatus,
} from '@/lib/types';

const kindLabels: Record<CampaignEvent['kind'], string> = {
  reasoning: 'Reasoning',
  call: 'Call',
  outcome: 'Outcome',
  exception: 'Exception',
  system: 'System',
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

const exceptionLabels: Record<ExceptionType, string> = {
  'price-reward': 'Price / reward approval',
  conflict: 'Conflict clarification',
  'side-selling': 'Side-selling approval',
  transport: 'Transport approval',
  unreachable: 'Unreachable escalation',
};

const followUpLabels: Record<NonNullable<CampaignEvent['followUp']>, string> = {
  retry: 'Follow-up retry',
  clarification: 'Clarification task',
  escalation: 'Aggregator escalation',
  'gap-fill': 'Gap-fill call',
  replacement: 'Replacement call',
  callback: 'Callback rescheduled',
};

export default function AgentRunView({
  events,
  calls,
  simTime,
  acceleration,
  planSummary,
  campaignState,
  campaignError,
  progress,
  verdict,
  exceptions,
  demoMode,
  onRunAgent,
}: {
  events: CampaignEvent[];
  calls: CampaignCall[];
  simTime: number;
  acceleration: number;
  planSummary: string | null;
  campaignState: CampaignState;
  campaignError: string | null;
  progress: { done: number; total: number };
  verdict: LiveVerdict;
  exceptions: ExceptionTask[];
  demoMode: boolean;
  onRunAgent: () => void;
}) {
  const pendingExceptions = exceptions.filter((item) => item.status === 'pending');
  const awaitingTonnes = pendingExceptions.reduce((sum, item) => sum + item.tonnesAtStake, 0);
  const retainedTonnes = exceptions
    .filter((item) => item.status === 'approved' && (item.type === 'side-selling' || item.type === 'price-reward'))
    .reduce((sum, item) => sum + item.tonnesAtStake, 0);
  const completedCalls = calls.filter((call) => call.outcome.recordedAtSim <= simTime);
  const outcomeCounts = completedCalls.reduce<Record<string, number>>((counts, call) => {
    const key = call.outcome.status;
    counts[key] = (counts[key] ?? 0) + 1;
    return counts;
  }, {});
  const visible = [...events].reverse();
  const busy = campaignState === 'planning' || campaignState === 'running';
  const percent = progress.total > 0 ? Math.min(100, Math.round((progress.done / progress.total) * 100)) : 0;

  return (
    <section className="stack">
      <div className="run-header">
        <div>
          <div className="eyebrow">Autonomous campaign</div>
          <h2>Agent decides whom to call next</h2>
          <p>Every call decision shows the gap district, harvest window, side-selling risk, and expected tonnes. Calls run in parallel with staggered starts; each simulated call lasts 60–150 seconds and moves through ringing, greeting/respect, quantity, baskets clarification, day/gate, and close. Confirmation is never instant: it is written only after the close stage. Partial quantities trigger a gap search, declines trigger a risk intervention plus a replacement call, unreachable farmers are escalated and retried, callbacks are rescheduled, and conflicts go to a clarification task.</p>
        </div>
        <button className="button primary" onClick={onRunAgent} disabled={busy}>
          {campaignState === 'planning'
            ? 'Planning…'
            : campaignState === 'running'
              ? 'Running…'
              : campaignState === 'idle'
                ? 'Run agent'
                : campaignState === 'error'
                  ? 'Retry campaign'
                  : 'Run again'}
        </button>
      </div>

      <div className="run-metrics" aria-live="polite">
        <div className="mini-metric"><strong>{Math.round(verdict.coverage * 100)}%</strong><span>live coverage</span></div>
        <div className="mini-metric"><strong>{verdict.gap.toFixed(1)}t</strong><span>live gap</span></div>
        <div className="mini-metric"><strong>{verdict.securedToday.toFixed(2)}t</strong><span>secured today</span></div>
        <div className="mini-metric"><strong>{pendingExceptions.length}</strong><span>approvals pending</span></div>
      </div>

      <div className="run-status card">
        <div className="run-status-head">
          <span>
            <strong>{demoMode ? 'Deterministic demo seed' : 'Campaign progress'}</strong>
            <span className="muted">
              {campaignState === 'planning'
                ? 'Planning the sequence from the seed dataset…'
                : campaignState === 'error'
                  ? 'Campaign error'
                  : progress.total > 0
                    ? `${progress.done} of ${progress.total} feed events · ${percent}% · sim clock ${formatSimClock(simTime)} · ${acceleration}× accelerated`
                    : 'Waiting for the first run'}
            </span>
          </span>
          <span className={`pill ${busy ? 'pill-live' : campaignState === 'complete' ? 'pill-good' : campaignState === 'error' ? 'pill-alert' : ''}`}>
            {campaignState}
          </span>
        </div>
        <div className="progress" aria-hidden="true">
          <span style={{ width: `${campaignState === 'complete' ? 100 : percent}%` }} />
        </div>
        <div className="run-status-foot">
          <span>Simulated clock {formatSimClock(simTime)} · {acceleration}× accelerated playback</span>
          <span>Awaiting approval: {awaitingTonnes.toFixed(2)}t</span>
          <span>Risk/price retained: {retainedTonnes.toFixed(2)}t</span>
          <span>{events.length} feed events</span>
          {planSummary && <span>{planSummary}</span>}
        </div>
      </div>

      {calls.length > 0 && <CallTimeline calls={calls} simTime={simTime} />}

      {completedCalls.length > 0 && (
        <div className="outcome-mix card" aria-label="Outcome distribution">
          <div className="card-head compact">
            <span>Outcome distribution</span>
            <span className="muted">{completedCalls.length} closed calls</span>
          </div>
          <div className="outcome-pills">
            {(Object.keys(outcomeCounts) as OutcomeStatus[]).map((status) => (
              <span key={status} className={`pill ${outcomeClass[status]}`}>
                {outcomeLabels[status]} · {outcomeCounts[status]}
              </span>
            ))}
          </div>
        </div>
      )}

      {campaignState === 'error' && (
        <div className="state-box state-error" role="alert">
          <strong>Campaign failed</strong>
          <p>{campaignError ?? 'The campaign runner returned an error. No supply numbers were changed.'}</p>
          <button className="button primary" onClick={onRunAgent}>Retry campaign</button>
        </div>
      )}

      <ol className="feed" aria-live="polite">
        {campaignState === 'planning' && (
          <li className="feed-item state-loading" role="status">
            <div className="feed-marker">Planning</div>
            <div className="feed-body">
              <span className="skeleton-line" />
              <span className="skeleton-line short" />
              <p>Agent is ranking gap districts, harvest windows, risk flags, and expected tonnes…</p>
            </div>
          </li>
        )}

        {campaignState === 'running' && visible.length === 0 && (
          <li className="feed-item state-loading" role="status">
            <div className="feed-marker">Running</div>
            <div className="feed-body">
              <span className="skeleton-line" />
              <span className="skeleton-line short" />
              <p>Agent is selecting the first farmer by gap district, harvest window, risk, and expected tonnes…</p>
            </div>
          </li>
        )}

        {campaignState === 'idle' && visible.length === 0 && (
          <li className="feed-empty">
            Press <strong>Run agent</strong>. The campaign will choose farmers by gap district, harvest window, risk, and expected tonnes, then stream calls, reasoning, follow-ups, and outcomes without presenter clicks.
          </li>
        )}

        {visible.map((event) => (
          <li key={event.id} className={`feed-item ${event.kind}`}>
            <div className="feed-marker">{kindLabels[event.kind]}</div>
            <div className="feed-body">
              <strong>{event.title}</strong>
              <p>{event.detail}</p>
              {event.decision && event.kind === 'reasoning' && (
                <dl className="decision-grid">
                  <div>
                    <dt>Gap district</dt>
                    <dd>{event.decision.gapDistrict} · {Math.round(event.decision.districtCoverage * 100)}% · {event.decision.districtGapTonnes.toFixed(1)}t gap</dd>
                  </div>
                  <div>
                    <dt>Harvest window</dt>
                    <dd>{event.decision.harvestWindow} · closes D+{event.decision.windowClosesInDays}</dd>
                  </div>
                  <div>
                    <dt>Risk</dt>
                    <dd>{event.decision.riskLabel} · {Math.round(event.decision.riskScore * 100)}%</dd>
                  </div>
                  <div>
                    <dt>Expected tonnes</dt>
                    <dd>{event.decision.expectedTonnes.toFixed(2)}t</dd>
                  </div>
                </dl>
              )}
              <div className="feed-meta">
                {event.district && <span>{event.district}</span>}
                {event.clusterName && <span>{event.clusterName}</span>}
                {event.followUp && <span className="pill follow-up-pill">{followUpLabels[event.followUp]}</span>}
                {event.exception && <span className="pill exception-type">{exceptionLabels[event.exception.type]}</span>}
                {event.outcome && (
                  <span className={`pill ${outcomeClass[event.outcome.status]}`}>
                    {outcomeLabels[event.outcome.status]}
                    {event.outcome.tonnes > 0 ? ` · ${event.outcome.tonnes.toFixed(2)}t` : ''}
                    {event.outcome.status === 'partial' && event.outcome.expectedTonnes
                      ? ` of ${event.outcome.expectedTonnes.toFixed(2)}t expected`
                      : ''}
                  </span>
                )}
              </div>
              {event.outcome?.action && <p className="feed-action">Action: {event.outcome.action}</p>}
              {event.exception && <p className="feed-action">Recommendation: {event.exception.recommendation}</p>}
            </div>
          </li>
        ))}
      </ol>
    </section>
  );
}
