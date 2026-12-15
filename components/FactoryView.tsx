'use client';

import { GATE_HOURS, SLOT_CAPACITY_TRUCKS, TOTAL_DEMAND_TONNES, committedTotal, demand } from '@/lib/data';
import type { Truckload } from '@/lib/types';

const districtDemandShare: Record<string, number> = {
  'Ilorin West': 0.31,
  'Enugu East': 0.24,
  'Kano North': 0.26,
  'Warri South': 0.19,
};

const chartWidth = 760;
const chartHeight = 250;
const chartTop = 20;
const chartBottom = 210;
const chartMax = 80;

function scaleY(value: number) {
  return chartBottom - ((Math.min(value, chartMax) / chartMax) * (chartBottom - chartTop));
}

export default function FactoryView({ truckloads }: { truckloads: Truckload[] }) {
  const districtRows = Object.keys(districtDemandShare).map((district) => {
    const districtDemand = TOTAL_DEMAND_TONNES * districtDemandShare[district];
    const committed = demand.reduce((sum, day) => sum + day.byDistrict[district], 0);
    const gap = districtDemand - committed;
    return { district, districtDemand, committed, gap, fill: Math.min(1, committed / districtDemand) };
  }).sort((a, b) => b.gap - a.gap);

  const tomorrowLoads = truckloads.filter((t) => t.day === 1);
  const worstDays = [...demand].sort((a, b) => b.demand - b.committed - (a.demand - a.committed)).slice(0, 3);
  const overallGap = TOTAL_DEMAND_TONNES - committedTotal;

  return (
    <section className="grid">
      <div className="panel header" style={{ gridColumn: '1 / -1' }}>
        <div className="panel-title">
          <span>Plant 001 — tomato paste intake control</span>
          <span className="tiny">All figures are dummy seed data</span>
        </div>
        <div className="kpis">
          <div className="kpi"><div className="kpi-value">{TOTAL_DEMAND_TONNES.toFixed(0)}t</div><div className="kpi-label">14-day demand</div></div>
          <div className="kpi"><div className="kpi-value">{committedTotal.toFixed(0)}t</div><div className="kpi-label">Committed supply</div></div>
          <div className="kpi"><div className="kpi-value red">{overallGap.toFixed(0)}t</div><div className="kpi-label">Forecast gap</div></div>
          <div className="kpi"><div className="kpi-value">{((committedTotal / TOTAL_DEMAND_TONNES) * 100).toFixed(0)}%</div><div className="kpi-label">Demand coverage</div></div>
        </div>
      </div>

      <div className="panel" style={{ gridColumn: 'span 8' }}>
        <div className="panel-title"><span>14-day demand vs committed supply</span><span className="tiny">t/day · D+1 to D+14</span></div>
        <svg className="chart" viewBox={`0 0 ${chartWidth} ${chartHeight}`} role="img" aria-label="Bar chart of daily tomato demand versus committed supply">
          <line x1="42" y1={chartBottom} x2={chartWidth - 10} y2={chartBottom} stroke="#333a3f" />
          <line x1="42" y1={chartTop} x2="42" y2={chartBottom} stroke="#333a3f" />
          {[0, 20, 40, 60, 80].map((tick) => (
            <g key={tick}>
              <text x="36" y={scaleY(tick) + 3} textAnchor="end" className="bar-label">{tick}</text>
              <line x1="42" y1={scaleY(tick)} x2={chartWidth - 10} y2={scaleY(tick)} stroke="#22282b" />
            </g>
          ))}
          {demand.map((day, index) => {
            const x = 54 + index * ((chartWidth - 74) / 14);
            const demandHeight = chartBottom - scaleY(day.demand);
            const committedHeight = chartBottom - scaleY(day.committed);
            return (
              <g key={day.day}>
                <rect x={x} y={scaleY(day.demand)} width="28" height={demandHeight} fill="none" stroke="#e51023" strokeWidth="1.5" />
                <rect x={x + 3} y={scaleY(day.committed)} width="22" height={committedHeight} fill="#f5f6f7" />
                <text x={x + 14} y="228" textAnchor="middle" className="bar-label">{day.day}</text>
              </g>
            );
          })}
        </svg>
        <div className="small">Red outline = demand · white fill = committed supply. Peak gaps trigger calls, not factory panic.</div>
      </div>

      <div className="panel" style={{ gridColumn: 'span 4' }}>
        <div className="panel-title"><span>Gap by district</span><span className="tiny">14-day total</span></div>
        <div className="district-list">
          {districtRows.map((row) => (
            <div className="district-row" key={row.district}>
              <div className="small white">{row.district}</div>
              <div className="track"><div className={`fill ${row.fill < 0.65 ? 'red' : ''}`} style={{ width: `${row.fill * 100}%` }} /></div>
              <div className="small mono red">-{row.gap.toFixed(0)}t</div>
            </div>
          ))}
        </div>
        <div style={{ marginTop: 12, display: 'grid', gap: 7 }}>
          {districtRows.slice(0, 2).map((row) => (
            <div className="alert" key={row.district}>
              <strong>{row.district}:</strong> only {(row.committed / row.districtDemand * 100).toFixed(0)}% covered. Route agentic calls and aggregator backup here.
            </div>
          ))}
          {worstDays.slice(0, 1).map((day) => (
            <div className="alert" key={day.day}>
              <strong>{day.label} intake alert:</strong> {(day.demand - day.committed).toFixed(1)}t short. Freeze external buying until call outcomes are reviewed.
            </div>
          ))}
        </div>
      </div>

      <div className="panel" style={{ gridColumn: '1 / -1' }}>
        <div className="panel-title"><span>Tomorrow’s gate arrivals</span><span className="tiny">06:00–16:00 hourly · max 8 trucks/slot</span></div>
        <div className="slot-board">
          {GATE_HOURS.map((hour) => {
            const count = tomorrowLoads.filter((load) => load.slotHour === hour).length;
            const tonnes = tomorrowLoads.filter((load) => load.slotHour === hour).reduce((sum, load) => sum + load.tonnes, 0);
            return (
              <div className={`slot ${count >= SLOT_CAPACITY_TRUCKS ? 'full' : ''}`} key={hour}>
                <div className="slot-hour">{String(hour).padStart(2, '0')}:00</div>
                <div className="slot-count">{count}/{SLOT_CAPACITY_TRUCKS} trucks</div>
                <div className="slot-count mono">{tonnes.toFixed(1)}t</div>
              </div>
            );
          })}
        </div>
      </div>
    </section>
  );
}
