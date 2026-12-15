'use client';

import { useState } from 'react';
import { GATE_HOURS, SLOT_CAPACITY_TRUCKS, TRUCK_CAPACITY_TONNES } from '@/lib/data';
import type { Truckload } from '@/lib/types';

export default function AggregationView({ truckloads }: { truckloads: Truckload[] }) {
  const [day, setDay] = useState(1);
  const dayLoads = truckloads.filter((load) => load.day === day);
  const tonnes = dayLoads.reduce((sum, load) => sum + load.tonnes, 0);
  const fullTrucks = dayLoads.filter((load) => load.tonnes >= TRUCK_CAPACITY_TONNES - 0.01).length;
  const partial = dayLoads.filter((load) => load.tonnes < TRUCK_CAPACITY_TONNES - 0.01).length;

  return (
    <section className="grid">
      <div className="panel header" style={{ gridColumn: '1 / -1' }}>
        <div className="panel-title">
          <span>Cluster-to-truck aggregation</span>
          <span className="tiny">10t target truckload · gate smoothing across hourly slots</span>
        </div>
        <div className="kpis">
          <div className="kpi"><div className="kpi-value">{dayLoads.length}</div><div className="kpi-label">Trucks D+{day}</div></div>
          <div className="kpi"><div className="kpi-value">{tonnes.toFixed(1)}t</div><div className="kpi-label">Confirmed tonnes</div></div>
          <div className="kpi"><div className="kpi-value">{fullTrucks}/{dayLoads.length}</div><div className="kpi-label">Full 10t loads</div></div>
          <div className="kpi"><div className="kpi-value red">{partial}</div><div className="kpi-label">Partial loads</div></div>
        </div>
        <div className="controls" style={{ marginTop: 10 }}>
          {Array.from({ length: 14 }, (_, i) => i + 1).map((option) => (
            <button key={option} className={`button small ${option === day ? '' : 'secondary'}`} onClick={() => setDay(option)}>D+{option}</button>
          ))}
        </div>
      </div>

      <div className="panel" style={{ gridColumn: 'span 5' }}>
        <div className="panel-title"><span>Slot board</span><span className="tiny">Max 8 trucks / hour</span></div>
        <div className="slot-board">
          {GATE_HOURS.map((hour) => {
            const count = dayLoads.filter((load) => load.slotHour === hour).length;
            const hourTonnes = dayLoads.filter((load) => load.slotHour === hour).reduce((sum, load) => sum + load.tonnes, 0);
            return (
              <div className={`slot ${count >= SLOT_CAPACITY_TRUCKS ? 'full' : ''}`} key={hour}>
                <div className="slot-hour">{String(hour).padStart(2, '0')}:00</div>
                <div className="slot-count">{count}/{SLOT_CAPACITY_TRUCKS}</div>
                <div className="slot-count mono">{hourTonnes.toFixed(1)}t</div>
              </div>
            );
          })}
        </div>
        <div className="small" style={{ marginTop: 10 }}>
          Just-in-time assignment keeps arrivals under the 60t/day plant capacity and prevents a 07:00 gate pile-up.
        </div>
      </div>

      <div className="panel" style={{ gridColumn: 'span 7' }}>
        <div className="panel-title"><span>Truck manifests</span><span className="tiny">Grouped by cluster and harvest day</span></div>
        {dayLoads.length === 0 ? (
          <div className="small">No confirmed supply for this day yet. Run calls or approve review records to create truckloads.</div>
        ) : (
          <div className="scroll">
            <table className="table">
              <thead>
                <tr>
                  <th style={{ width: 90 }}>Truck</th>
                  <th style={{ width: 120 }}>Cluster</th>
                  <th style={{ width: 100 }}>District</th>
                  <th style={{ width: 65 }}>Tonnes</th>
                  <th style={{ width: 55 }}>Slot</th>
                  <th>Farmers grouped</th>
                </tr>
              </thead>
              <tbody>
                {dayLoads.map((load) => (
                  <tr key={load.id}>
                    <td className="mono">{load.id}</td>
                    <td>{load.clusterName}</td>
                    <td>{load.district}</td>
                    <td className="mono">{load.tonnes.toFixed(2)}</td>
                    <td className="mono">{String(load.slotHour).padStart(2, '0')}:00</td>
                    <td className="tiny mono">{load.farmerIds.join(', ')}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </section>
  );
}
