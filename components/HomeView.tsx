'use client';

import { useState } from 'react';
import { GATE_HOURS, SLOT_CAPACITY_TRUCKS, committedTotal, demand } from '@/lib/data';
import type { AgentEvent, CampaignState, ExceptionTask, Truckload } from '@/lib/types';

const districtShare: Record<string, number> = {
  'Ilorin West': 0.31,
  'Enugu East': 0.24,
  'Kano North': 0.26,
  'Warri South': 0.19,
};

const actualDemand = demand.reduce((sum, day) => sum + day.demand, 0);

export default function HomeView({
  campaignState,
  events,
  securedToday,
  exceptions,
  truckloads,
  onRunAgent,
  onApproveException,
  onRejectException,
}: {
  campaignState: CampaignState;
  events: AgentEvent[];
  securedToday: number;
  exceptions: ExceptionTask[];
  truckloads: Truckload[];
  onRunAgent: () => void;
  onApproveException: (id: string) => void;
  onRejectException: (id: string) => void;
}) {
  const [chartDay, setChartDay] = useState<number | null>(null);
  const committed = committedTotal + securedToday;
  const coverage = committed / actualDemand;
  const gap = Math.max(0, actualDemand - committed);
  const verdict = coverage >= 0.95 ? 'Supply secured' : coverage >= 0.85 ? 'Nearly there' : coverage >= 0.7 ? 'At risk' : 'Not enough';
  const completedCalls = events.filter((event) => event.kind === 'call').length;
  const outcomes = events.filter((event) => event.kind === 'outcome').length;
  const tomorrowLoads = truckloads.filter((load) => load.day === 1);
  const tomorrowTonnes = tomorrowLoads.reduce((sum, load) => sum + load.tonnes, 0);
  const pendingExceptions = exceptions.filter((item) => item.status === 'pending');
  const peakGapDay = demand.reduce((peak, day) => (day.demand - day.committed > peak.demand - peak.committed ? day : peak), demand[0]);
  const focusedDay = demand.find((day) => day.day === chartDay) ?? peakGapDay;
  const focusedGap = Math.max(0, focusedDay.demand - focusedDay.committed);
  const districtRows = Object.entries(districtShare)
    .map(([district, share]) => {
      const districtDemand = actualDemand * share;
      const committedForDistrict = demand.reduce((sum, day) => sum + day.byDistrict[district], 0);
      return {
        district,
        committed: committedForDistrict,
        demand: districtDemand,
        fill: Math.min(1, committedForDistrict / districtDemand),
        gap: Math.max(0, districtDemand - committedForDistrict),
      };
    })
    .sort((a, b) => b.gap - a.gap);

  return (
    <section className="stack">
      <div className="verdict-grid">
        <article className="card verdict-card">
          <div className="eyebrow">Supply verdict</div>
          <h1>Will we have supply?</h1>
          <div className="verdict-row">
            <div className="verdict-number">{Math.round(coverage * 100)}%</div>
            <span className={`pill ${coverage < 0.75 ? 'pill-alert' : 'pill-good'}`}>{verdict}</span>
          </div>
          <div className="supply-meter" aria-hidden="true">
            <span style={{ width: `${Math.min(100, coverage * 100)}%` }} />
          </div>
          <dl className="verdict-facts">
            <div><dt>14-day demand</dt><dd>{actualDemand.toFixed(0)}t</dd></div>
            <div><dt>Committed</dt><dd>{committed.toFixed(1)}t</dd></div>
            <div><dt>Gap</dt><dd className="accent">{gap.toFixed(1)}t</dd></div>
          </dl>
          <p className="helper">
            The verdict counts only confirmed records. Basket conversions without a confirmed basket weight never enter this number.
          </p>
        </article>

        <article className="card agent-card">
          <div className="card-head">
            <span>Agent status</span>
            <span className={`pill ${campaignState === 'running' ? 'pill-live' : campaignState === 'complete' ? 'pill-good' : ''}`}>
              {campaignState}
            </span>
          </div>
          <div className="metric-grid">
            <div className="metric"><strong>{completedCalls}</strong><span>calls made</span></div>
            <div className="metric"><strong>{outcomes}</strong><span>outcomes</span></div>
            <div className="metric"><strong>{securedToday.toFixed(1)}t</strong><span>secured today</span></div>
            <div className="metric"><strong>{pendingExceptions.length}</strong><span>approvals</span></div>
          </div>
          <p className="helper">
            {campaignState === 'idle'
              ? 'The campaign is idle. One press starts the autonomous call sequence; no presenter clicks through farmers.'
              : campaignState === 'running'
                ? 'The agent is choosing farmers by district gap, harvest window, and side-selling risk. Outcomes stream in on the Agent tab.'
                : 'This run is complete. The agent held quantity conflicts and basket ambiguity for human approval.'}
          </p>
          <button className="button primary" onClick={onRunAgent} disabled={campaignState === 'running'}>
            {campaignState === 'idle' ? 'Run agent' : campaignState === 'running' ? 'Agent running…' : 'Run again'}
          </button>
        </article>

        <article className="card exception-card">
          <div className="card-head">
            <span>Exceptions needing approval</span>
            <span className="pill">{pendingExceptions.length} open</span>
          </div>
          {pendingExceptions.length === 0 ? (
            <p className="empty">No human tasks. The agent only escalates ambiguity that changes counted supply.</p>
          ) : (
            <ul className="exception-list">
              {pendingExceptions.map((item) => (
                <li key={item.id}>
                  <div>
                    <strong>{item.farmerName}</strong>
                    <span>{item.issue}</span>
                    <span>{item.district} · {item.clusterName} · {item.tonnesAtStake.toFixed(2)}t at stake</span>
                  </div>
                  <div className="exception-actions">
                    <button onClick={() => onApproveException(item.id)}>Approve</button>
                    <button className="ghost" onClick={() => onRejectException(item.id)}>Reject</button>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </article>
      </div>

      <div className="home-secondary">
        <article className="card">
          <div className="card-head"><span>Daily demand vs committed</span><span className="muted">D+1 → D+14</span></div>
          <div className="chart-wrap">
            <div className="chart-axis" aria-hidden="true"><span>70t</span><span>0t</span></div>
            <div className="chart-plot">
              <div className="mini-chart" role="group" aria-label="Daily committed supply versus demand, tonnes">
                {demand.map((day) => (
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
                    <span className="mini-fill" style={{ height: `${(day.committed / 70) * 100}%` }} />
                    <span className="mini-outline" style={{ height: `${(day.demand / 70) * 100}%` }} />
                  </button>
                ))}
              </div>
              <div className="mini-days" aria-hidden="true">
                {demand.map((day) => <span key={day.day}>{day.day}</span>)}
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
          <div className="card-head"><span>Where the gap sits</span><span className="muted">district coverage</span></div>
          <ul className="district-list">
            {districtRows.map((row) => (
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
