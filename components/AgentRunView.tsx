'use client';

import type { AgentEvent, CampaignState } from '@/lib/types';

const kindLabels: Record<AgentEvent['kind'], string> = {
  reasoning: 'Reasoning',
  call: 'Call',
  outcome: 'Outcome',
  exception: 'Exception',
  system: 'System',
};

export default function AgentRunView({
  events,
  campaignState,
  onRunAgent,
}: {
  events: AgentEvent[];
  campaignState: CampaignState;
  onRunAgent: () => void;
}) {
  const secured = events.reduce((sum, event) => sum + (event.outcome?.status === 'confirmed' ? event.outcome.tonnes : 0), 0);
  const riskRecovered = events.reduce((sum, event) => sum + (event.outcome?.status === 'risk-intervention' ? event.outcome.tonnes : 0), 0);
  const exceptions = events.filter((event) => event.kind === 'exception').length;
  const visible = [...events].reverse();

  return (
    <section className="stack">
      <div className="run-header">
        <div>
          <div className="eyebrow">Autonomous campaign</div>
          <h2>Agent decides whom to call next</h2>
          <p>Ranking uses district gap, harvest-window urgency, truck completion, and side-selling risk. The run progresses by itself after one press.</p>
        </div>
        <button className="button primary" onClick={onRunAgent} disabled={campaignState === 'running'}>
          {campaignState === 'running' ? 'Running…' : campaignState === 'idle' ? 'Run agent' : 'Run again'}
        </button>
      </div>

      <div className="run-metrics">
        <div className="mini-metric"><strong>{secured.toFixed(2)}t</strong><span>confirmed today</span></div>
        <div className="mini-metric"><strong>{riskRecovered.toFixed(2)}t</strong><span>risk retained</span></div>
        <div className="mini-metric"><strong>{exceptions}</strong><span>human approvals</span></div>
        <div className="mini-metric"><strong>{events.length}</strong><span>feed events</span></div>
      </div>

      <ol className="feed" aria-live="polite">
        {visible.length === 0 && (
          <li className="feed-empty">Press <strong>Run agent</strong>. The campaign will choose farmers and stream calls, reasoning, and outcomes without presenter clicks.</li>
        )}
        {visible.map((event) => (
          <li key={event.id} className={`feed-item ${event.kind}`}>
            <div className="feed-marker">{kindLabels[event.kind]}</div>
            <div className="feed-body">
              <strong>{event.title}</strong>
              <p>{event.detail}</p>
              <div className="feed-meta">
                {event.district && <span>{event.district}</span>}
                {event.clusterName && <span>{event.clusterName}</span>}
                {event.outcome && (
                  <span className={`pill ${event.outcome.status === 'confirmed' ? 'pill-good' : event.outcome.status === 'unreachable' || event.outcome.status === 'conflict' ? 'pill-alert' : 'pill-live'}`}>
                    {event.outcome.status}
                    {event.outcome.tonnes > 0 ? ` · ${event.outcome.tonnes.toFixed(2)}t` : ''}
                  </span>
                )}
              </div>
            </div>
          </li>
        ))}
      </ol>
    </section>
  );
}
