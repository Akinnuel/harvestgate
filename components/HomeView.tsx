'use client';

import { useState } from 'react';
import { GATE_HOURS, SLOT_CAPACITY_TRUCKS } from '@/lib/data';
import { CAMPAIGN_ACCELERATION, formatSimClock } from '@/lib/sim';
import type { DistrictSummary, LiveVerdict } from '@/lib/data';
import type {
  CampaignCall,
  CampaignEvent,
  CampaignState,
  DemandDay,
  ExceptionTask,
  ExceptionType,
  Truckload,
} from '@/lib/types';

const exceptionTypeLabels: Record<ExceptionType, string> = {
  'price-reward': 'Price / reward',
  conflict: 'Conflict',
  'side-selling': 'Side-selling',
  transport: 'Transport',
  unreachable: 'Unreachable',
};

const stateLabels: Record<CampaignState, string> = {
  idle: 'idle',
  planning: 'planning',
  running: 'running',
  complete: 'complete',
  error: 'error',
};

export default function HomeView({
  verdict,
  districts,
  demandDays,
  campaignState,
  campaignError,
  events,
  exceptions,
  truckloads,
  seedMode,
  simTime,
  activeCalls,
  startedCalls,
  completedCalls,
  totalCalls,
  planSummary,
  onRunAgent,
  onApproveException,
  onDismissException,
}: {
  verdict: LiveVerdict;
  districts: DistrictSummary[];
  demandDays: DemandDay[];
  campaignState: CampaignState;
  campaignError: string | null;
  events: CampaignEvent[];
  exceptions: ExceptionTask[];
  truckloads: Truckload[];
  seedMode: boolean;
  simTime: number;
  activeCalls: CampaignCall[];
  startedCalls: number;
  completedCalls: number;
  totalCalls: number;
  planSummary: string | null;
  onRunAgent: () => void;
  onApproveException: (id: string) => void;
  onDismissException: (id: string) => void;
}) {
  const [chartDay, setChartDay] = useState<number | null>(null);
  const { totalDemand, committed, coverage, gap, securedToday, verdict: verdictLabel } = verdict;
  const outcomes = events.filter((event) => event.kind === 'outcome').length;
  const tomorrowLoads = truckloads.filter((load) => load.day === 1);
  const tomorrowTonnes = tomorrowLoads.reduce((sum, load) => sum + load.tonnes, 0);
  const pendingExceptions = exceptions.filter((item) => item.status === 'pending');
  const resolvedExceptions = exceptions.filter((item) => item.status !== 'pending');
  const peakGapDay = demandDays.reduce(
    (peak, day) => (day.demand - day.committed > peak.demand - peak.committed ? day : peak),
    demandDays[0],
  );
  const focusedDay = demandDays.find((day) => day.day === chartDay) ?? peakGapDay;
  const focusedGap = Math.max(0, focusedDay.demand - focusedDay.committed);
  const chartMax = Math.max(70, Math.ceil(Math.max(...demandDays.map((day) => Math.max(day.demand, day.committed))) / 10) * 10);
  const busy = campaignState === 'planning' || campaignState === 'running';

  return (
    <section className="stack">
      <div className="verdict-grid">
        <article className="card verdict-card">
          <div className="eyebrow">Supply verdict</div>
          <h1>Will we have supply?</h1>
          <div className="verdict-row" aria-live="polite">
            <div className="verdict-number">{Math.round(coverage * 100)}%</div>
            <span className={`pill ${coverage < 0.75 ? 'pill-alert' : 'pill-good'}`}>{verdictLabel}</span>
            {seedMode && <span className="pill calendar-pill">harvest calendar</span>}
          </div>
          <div className="supply-meter" aria-hidden="true">
            <span style={{ width: `${Math.min(100, coverage * 100)}%` }} />
          </div>
          <dl className="verdict-facts">
            <div><dt>14-day demand</dt><dd>{totalDemand.toFixed(0)}t</dd></div>
            <div><dt>Committed</dt><dd>{committed.toFixed(1)}t</dd></div>
            <div>
              <dt>{gap < 0 ? 'Surplus' : 'Gap'}</dt>
              <dd className={gap > 0 ? 'accent' : gap < 0 ? 'surplus' : ''}>{gap < 0 ? `+${Math.abs(gap).toFixed(1)}t` : `${gap.toFixed(1)}t`}</dd>
            </div>
          </dl>
          <p className="helper">
            Live verdict: confirmed campaign tonnes move coverage and gap immediately. Campaign calls run in parallel with staggered starts; confirmations are recorded only after the close stage. Basket conversions without a confirmed basket weight never enter this number.
          </p>
        </article>

        <article className="card agent-card">
          <div className="card-head">
            <span>Agent status</span>
            <span className={`pill ${campaignState === 'planning' || campaignState === 'running' ? 'pill-live' : campaignState === 'complete' ? 'pill-good' : campaignState === 'error' ? 'pill-alert' : ''}`}>
              {stateLabels[campaignState]}
            </span>
          </div>
          <div className="metric-grid">
            <div className="metric"><strong>{startedCalls}{totalCalls ? `/${totalCalls}` : ''}</strong><span>calls started</span></div>
            <div className="metric"><strong>{completedCalls}</strong><span>calls closed</span></div>
            <div className="metric"><strong>{securedToday.toFixed(1)}t</strong><span>secured today</span></div>
            <div className="metric"><strong>{pendingExceptions.length}</strong><span>approvals</span></div>
          </div>
          {(campaignState === 'planning' || campaignState === 'running' || campaignState === 'complete') && (
            <div className="sim-status" aria-live="polite">
              <span className="pill pill-live">Campaign clock {formatSimClock(simTime)}</span>
              <span>{activeCalls.length} live call{activeCalls.length === 1 ? '' : 's'} · {outcomes} outcomes · {CAMPAIGN_ACCELERATION}× accelerated timeline</span>
              {planSummary && <span className="muted">{planSummary}</span>}
            </div>
          )}

          {campaignState === 'planning' && (
            <div className="state-box state-loading" role="status">
              <span className="skeleton-line" />
              <span className="skeleton-line short" />
              <p>Agent is planning the campaign from the harvest calendar…</p>
            </div>
          )}

          {campaignState === 'error' && (
            <div className="state-box state-error" role="alert">
              <strong>Campaign failed to start</strong>
              <p>{campaignError ?? 'The campaign runner returned an error. No supply numbers were changed.'}</p>
            </div>
          )}

          <p className="helper">
            {campaignState === 'idle'
              ? 'The campaign is idle. One press starts the autonomous call sequence; no presenter clicks through farmers.'
              : campaignState === 'planning'
                ? 'Loading the campaign plan, district gaps, harvest windows, risk scores, and expected tonnes.'
                : campaignState === 'running'
                  ? 'The agent is running staggered parallel calls. Each call has ringing, greeting/respect, quantity, basket clarification, day/gate, and close stages; confirmed tonnes move the verdict only after close.'
                  : campaignState === 'error'
                    ? 'Retry starts a clean deterministic campaign; the previous records were reset.'
                    : 'This run is complete. Confirmed and partial tonnes are included in confirmed supply; price/reward, conflict, and side-selling approvals are waiting for a human. Unreachable, callback, and declined outcomes are shown with their follow-up calls.'}
          </p>
          <button className="button primary" onClick={onRunAgent} disabled={busy}>
            {campaignState === 'idle'
              ? 'Run agent'
              : campaignState === 'planning'
                ? 'Planning…'
                : campaignState === 'running'
                  ? 'Agent running…'
                  : campaignState === 'error'
                    ? 'Retry campaign'
                    : 'Run again'}
          </button>
        </article>

        <article className="card exception-card">
          <div className="card-head">
            <span>Exceptions needing approval</span>
            <span className="pill">{pendingExceptions.length} open</span>
          </div>
          <p className="helper exception-scope">
            Only true human approvals reach this queue: price/reward support, quantity conflicts, and side-selling interventions. Basket ambiguity stays with the aggregator.
          </p>
          {pendingExceptions.length === 0 ? (
            <p className="empty">No human tasks right now. The agent only escalates true approvals that change confirmed supply.</p>
          ) : (
            <ul className="exception-list">
              {pendingExceptions.map((item) => (
                <li key={item.id}>
                  <div className="exception-body">
                    <div className="exception-head">
                      <span className="pill exception-type">{exceptionTypeLabels[item.type]}</span>
                      <strong>{item.farmerName}</strong>
                    </div>
                    <span>{item.issue}</span>
                    {item.detail && <span>{item.detail}</span>}
                    <span>{item.district} · {item.clusterName} · {item.tonnesAtStake.toFixed(2)}t at stake{item.rewardAmount ? ` · ₦${item.rewardAmount.toLocaleString()} reward` : ''}</span>
                    <span className="exception-recommendation">Agent recommendation: {item.recommendation}</span>
                  </div>
                  <div className="exception-actions">
                    <button onClick={() => onApproveException(item.id)}>Approve</button>
                    <button className="ghost" onClick={() => onDismissException(item.id)}>Dismiss</button>
                  </div>
                </li>
              ))}
            </ul>
          )}
          {resolvedExceptions.length > 0 && (
            <div className="resolved-block">
              <div className="card-head"><span>Resolved this run</span><span className="muted">{resolvedExceptions.length}</span></div>
              <ul className="resolved-list">
                {resolvedExceptions.map((item) => (
                  <li key={item.id}>
                    <div>
                      <strong>{item.farmerName}</strong>
                      <span>{item.issue}</span>
                      {item.decision && <span>{item.decision}</span>}
                    </div>
                    <span className={`pill ${item.status === 'approved' ? 'pill-good' : ''}`}>{item.status}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </article>
      </div>

      <div className="home-secondary">
        <article className="card">
          <div className="card-head"><span>Daily demand vs committed</span><span className="muted">D+1 → D+14 · live</span></div>
          <div className="chart-wrap">
            <div className="chart-axis" aria-hidden="true"><span>{chartMax}t</span><span>0t</span></div>
            <div className="chart-plot">
              <div className="mini-chart" role="group" aria-label="Daily committed supply versus demand, tonnes">
                {demandDays.map((day) => (
                  <button
                    type="button"
                    key={day.day}
                    className="mini-column"
                    aria-label={`${day.label}: ${day.committed.toFixed(1)} tonnes committed, ${day.demand.toFixed(1)} tonnes demand`}
                    title={`${day.label} · ${day.committed.toFixed(1)}t committed · ${day.demand.toFixed(1)}t demand`}
                    onMouseEnter={() => setChartDay(day.day)}
                    onMouseLeave={() => setChartDay(null)}
                    onFocus={() => setChartDay(day.day)}
                    onBlur={() => setChartDay(null)}
                    onClick={() => setChartDay(day.day)}
                  >
                    <span className="mini-fill" style={{ height: `${(day.committed / chartMax) * 100}%` }} />
                    <span className="mini-outline" style={{ height: `${(day.demand / chartMax) * 100}%` }} />
                  </button>
                ))}
              </div>
              <div className="mini-days" aria-hidden="true">
                {demandDays.map((day) => <span key={day.day}>{day.day}</span>)}
              </div>
            </div>
          </div>
          <div className="chart-legend" aria-hidden="true">
            <span><i className="legend-fill" />Committed</span>
            <span><i className="legend-outline" />Demand</span>
          </div>
          <div className="chart-detail" aria-live="polite">
            <strong>{focusedDay.label}</strong>
            <span><i className="legend-fill" />{focusedDay.committed.toFixed(1)}t committed</span>
            <span><i className="legend-outline" />{focusedDay.demand.toFixed(1)}t demand</span>
            <span className={focusedGap > 0 ? 'accent' : ''}>{focusedGap > 0 ? `${focusedGap.toFixed(1)}t gap` : 'Covered'}</span>
          </div>
          <div className="card-foot">Hover or tap a bar to inspect a day. The peak gap day is shown by default.</div>
        </article>

        <article className="card">
          <div className="card-head"><span>Where the gap sits</span><span className="muted">live district coverage</span></div>
          <ul className="district-list">
            {districts.map((row) => {
              const roundedGap = Number(row.gap.toFixed(1));
              const gapText = roundedGap === 0 ? '0.0t' : roundedGap > 0 ? `-${roundedGap.toFixed(1)}t` : `+${Math.abs(roundedGap).toFixed(1)}t`;
              return (
                <li key={row.district}>
                  <span>{row.district}</span>
                  <span className="track" aria-hidden="true"><span style={{ width: `${Math.min(100, row.fill * 100)}%` }} /></span>
                  <strong>{Math.round(row.fill * 100)}%</strong>
                  <span className={row.gap > 0 ? 'accent' : row.gap < 0 ? 'surplus' : 'muted'}>{gapText}</span>
                </li>
              );
            })}
          </ul>
        </article>

        <article className="card">
          <div className="card-head"><span>Tomorrow’s gate arrivals</span><span className="muted">{tomorrowTonnes.toFixed(1)}t · max 8/slot</span></div>
          <div className="slot-board">
            {GATE_HOURS.map((hour) => {
              const count = tomorrowLoads.filter((load) => load.slotHour === hour).length;
              return (
                <div className={`slot ${count >= SLOT_CAPACITY_TRUCKS ? 'full' : ''}`} key={hour}>
                  <strong>{String(hour).padStart(2, '0')}</strong>
                  <span>{count}/{SLOT_CAPACITY_TRUCKS}</span>
                </div>
              );
            })}
          </div>
          <div className="card-foot">{tomorrowLoads.length} truckloads scheduled · 06:00–16:00 gate window</div>
        </article>
      </div>
    </section>
  );
}
