'use client';

import { useState } from 'react';
import { SLOT_CAPACITY_TRUCKS, TRUCK_CAPACITY_TONNES } from '@/lib/data';
import { settingsGateHours } from '@/lib/sunday';
import type { PlantSettings, RewardReceipt, Truckload } from '@/lib/types';

export default function OperationsSundayView({
  truckloads,
  settings,
  rewards,
}: {
  truckloads: Truckload[];
  settings: PlantSettings;
  rewards: RewardReceipt[];
}) {
  const [day, setDay] = useState(1);
  const days = Array.from(new Set(truckloads.map((load) => load.day))).sort((a, b) => a - b);
  const activeDay = days.includes(day) ? day : days[0] ?? 1;
  const dayLoads = truckloads.filter((load) => load.day === activeDay);
  const tonnes = dayLoads.reduce((sum, load) => sum + load.tonnes, 0);
  const gateHours = settingsGateHours(settings);

  return (
    <section className="stack">
      <div className="ops-grid">
        <article className="card">
          <div className="card-head"><span>Truckloads from confirmed rows</span><span className="muted">{dayLoads.length} loads · {tonnes.toFixed(1)}t</span></div>
          {days.length > 0 && (
            <div className="day-picker">
              {days.map((option) => <button key={option} className={option === activeDay ? 'active' : ''} onClick={() => setDay(option)}>D+{option}</button>)}
            </div>
          )}
          {dayLoads.length === 0 ? <p className="empty">No confirmed truckloads yet.</p> : (
            <ul className="truck-list">
              {dayLoads.map((load) => (
                <li key={load.id}>
                  <div><strong>{load.id} · {load.clusterName}</strong><span>{load.farmerIds.length} farmers · {load.district}</span></div>
                  <span className="truck-tonnes">{load.tonnes.toFixed(2)}t</span>
                  <span className="pill">{String(load.slotHour).padStart(2, '0')}:00</span>
                </li>
              ))}
            </ul>
          )}
          <div className="card-foot">Loads pack up to {TRUCK_CAPACITY_TONNES}t from confirmed rows only.</div>
        </article>

        <article className="card">
          <div className="card-head"><span>Gate slots</span><span className="muted">{String(settings.gateStartHour).padStart(2, '0')}:00–{String(settings.gateEndHour).padStart(2, '0')}:00 · max {SLOT_CAPACITY_TRUCKS}</span></div>
          <div className="slot-board">
            {gateHours.map((hour) => {
              const count = dayLoads.filter((load) => load.slotHour === hour).length;
              return <div className={`slot ${count >= SLOT_CAPACITY_TRUCKS ? 'full' : ''}`} key={hour}><strong>{String(hour).padStart(2, '0')}:00</strong><span>{count}/{SLOT_CAPACITY_TRUCKS} trucks</span><span>{dayLoads.filter((load) => load.slotHour === hour).reduce((sum, load) => sum + load.tonnes, 0).toFixed(1)}t</span></div>;
            })}
          </div>
        </article>

        <article className="card wide">
          <div className="card-head"><span>Loyalty ledger</span><span className="muted">{rewards.length} receipts</span></div>
          {rewards.length === 0 ? <p className="empty">No rewards issued yet.</p> : (
            <ul className="reward-list">
              {rewards.map((receipt) => (
                <li key={receipt.id}>
                  <div><strong>₦{receipt.amountNaira.toLocaleString()}</strong><span>{receipt.farmerName}</span><span className="muted">{receipt.reason}</span></div>
                  <span className={`pill ${receipt.state === 'settled' ? 'pill-good' : 'pill-live'}`}>{receipt.state}</span>
                </li>
              ))}
            </ul>
          )}
          <div className="card-foot">Loyalty ledger only; no wallet, bank, or real money is touched.</div>
        </article>
      </div>
    </section>
  );
}
