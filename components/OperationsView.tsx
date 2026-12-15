'use client';

import { useState } from 'react';
import { GATE_HOURS, SLOT_CAPACITY_TRUCKS, TRUCK_CAPACITY_TONNES } from '@/lib/data';
import type { Intervention } from '@/lib/data';
import type { RewardReceipt, Truckload } from '@/lib/types';

export default function OperationsView({
  truckloads,
  interventions,
  rewards,
  onIssueReward,
}: {
  truckloads: Truckload[];
  interventions: Intervention[];
  rewards: RewardReceipt[];
  onIssueReward: (intervention: Intervention) => void;
}) {
  const [day, setDay] = useState(1);
  const dayLoads = truckloads.filter((load) => load.day === day);
  const tonnes = dayLoads.reduce((sum, load) => sum + load.tonnes, 0);
  const fullLoads = dayLoads.filter((load) => load.tonnes >= TRUCK_CAPACITY_TONNES - 0.01).length;
  const expectedRecovery = interventions.slice(0, 15).reduce((sum, item) => sum + item.expectedRecovered, 0);
  const highRisk = interventions.filter((item) => item.score >= 0.65).length;

  return (
    <section className="stack">
      <div className="ops-grid">
        <article className="card">
          <div className="card-head"><span>Truckloads by cluster/day</span><span className="muted">{dayLoads.length} loads · {tonnes.toFixed(1)}t</span></div>
          <div className="day-picker" role="group" aria-label="Harvest day">
            {Array.from({ length: 14 }, (_, index) => index + 1).map((option) => (
              <button key={option} className={option === day ? 'active' : ''} onClick={() => setDay(option)}>D+{option}</button>
            ))}
          </div>
          <div className="metric-grid">
            <div className="metric"><strong>{dayLoads.length}</strong><span>trucks</span></div>
            <div className="metric"><strong>{fullLoads}</strong><span>full 10t</span></div>
            <div className="metric"><strong>{tonnes.toFixed(1)}t</strong><span>confirmed</span></div>
          </div>
          {dayLoads.length === 0 ? (
            <p className="empty">No confirmed supply for this day yet.</p>
          ) : (
            <ul className="truck-list">
              {dayLoads.map((load) => (
                <li key={load.id}>
                  <div>
                    <strong>{load.id} · {load.clusterName}</strong>
                    <span>{load.farmerIds.length} farmers · D+{load.day}</span>
                  </div>
                  <span className="truck-tonnes">{load.tonnes.toFixed(2)}t</span>
                  <span className="pill">{String(load.slotHour).padStart(2, '0')}:00</span>
                </li>
              ))}
            </ul>
          )}
        </article>

        <article className="card">
          <div className="card-head"><span>Gate slot board</span><span className="muted">06:00–16:00 · max 8</span></div>
          <div className="slot-board">
            {GATE_HOURS.map((hour) => {
              const count = dayLoads.filter((load) => load.slotHour === hour).length;
              const hourTonnes = dayLoads.filter((load) => load.slotHour === hour).reduce((sum, load) => sum + load.tonnes, 0);
              return (
                <div className={`slot ${count >= SLOT_CAPACITY_TRUCKS ? 'full' : ''}`} key={hour}>
                  <strong>{String(hour).padStart(2, '0')}:00</strong>
                  <span>{count}/{SLOT_CAPACITY_TRUCKS}</span>
                  <span>{hourTonnes.toFixed(1)}t</span>
                </div>
              );
            })}
          </div>
          <div className="card-foot">The agent spreads arrivals across the day and stops before the eight-truck ceiling.</div>
        </article>

        <article className="card wide">
          <div className="card-head"><span>Side-selling risk interventions</span><span className="muted">{highRisk} high risk · {expectedRecovery.toFixed(1)}t expected</span></div>
          <div className="risk-list">
            {interventions.slice(0, 12).map((item) => (
              <div className="risk-row" key={item.farmer.id}>
                <div className="risk-main">
                  <strong>{item.farmer.dummyName}</strong>
                  <span>{item.farmer.district} · {item.farmer.clusterName}</span>
                  <span className="muted">{item.flags.length ? item.flags.join(' · ') : 'stable confirmation pattern'}</span>
                </div>
                <div className="risk-actions">
                  <span className={`pill ${item.score >= 0.65 ? 'pill-alert' : ''}`}>{Math.round(item.score * 100)}%</span>
                  <span className="risk-recovery">{item.expectedRecovered.toFixed(2)}t</span>
                  <button onClick={() => onIssueReward(item)}>₦{item.rewardAmount}</button>
                </div>
              </div>
            ))}
          </div>
        </article>

        <article className="card">
          <div className="card-head"><span>Loyalty rewards</span><span className="muted">simulated issuance</span></div>
          <ul className="reward-list">
            {rewards.map((receipt) => (
              <li key={receipt.id}>
                <div>
                  <strong>₦{receipt.amountNaira.toLocaleString()}</strong>
                  <span>{receipt.farmerName}</span>
                  <span className="muted">{receipt.reason}</span>
                </div>
                <span className={`pill ${receipt.state === 'settled' ? 'pill-good' : 'pill-live'}`}>{receipt.state}</span>
              </li>
            ))}
          </ul>
          <div className="card-foot">Receipt states are a local simulation. No wallet, bank, phone number, or real money is touched.</div>
        </article>
      </div>
    </section>
  );
}
