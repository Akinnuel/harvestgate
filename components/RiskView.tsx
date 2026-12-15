'use client';

import type { Intervention } from '@/lib/data';
import type { RewardReceipt } from '@/lib/types';

export default function RiskView({
  interventions,
  rewards,
  onIssueReward,
}: {
  interventions: Intervention[];
  rewards: RewardReceipt[];
  onIssueReward: (intervention: Intervention) => void;
}) {
  const highRisk = interventions.filter((item) => item.score >= 0.65);
  const expectedRecovery = interventions.slice(0, 15).reduce((sum, item) => sum + item.expectedRecovered, 0);

  return (
    <section className="grid">
      <div className="panel header" style={{ gridColumn: '1 / -1' }}>
        <div className="panel-title">
          <span>Side-selling risk and interventions</span>
          <span className="tiny">Payment delay · missed confirmations · price-gap exposure</span>
        </div>
        <div className="kpis">
          <div className="kpi"><div className="kpi-value red">{highRisk.length}</div><div className="kpi-label">High-risk farmers</div></div>
          <div className="kpi"><div className="kpi-value">{expectedRecovery.toFixed(1)}t</div><div className="kpi-label">Expected recovery (top 15)</div></div>
          <div className="kpi"><div className="kpi-value">{rewards.length}</div><div className="kpi-label">Dummy receipts</div></div>
          <div className="kpi"><div className="kpi-value">₦0</div><div className="kpi-label">Real money moved</div></div>
        </div>
      </div>

      <div className="panel" style={{ gridColumn: 'span 8' }}>
        <div className="panel-title"><span>Ranked intervention queue</span><span className="tiny">Highest expected recoverable tonnes first</span></div>
        <div className="scroll">
          <table className="table">
            <thead>
              <tr>
                <th style={{ width: 95 }}>Farmer</th>
                <th style={{ width: 50 }}>Risk</th>
                <th style={{ width: 65 }}>Expected</th>
                <th style={{ width: 105 }}>District / cluster</th>
                <th>Risk flags</th>
                <th style={{ width: 145 }}>Recommended intervention</th>
                <th style={{ width: 75 }}>Reward</th>
              </tr>
            </thead>
            <tbody>
              {interventions.slice(0, 20).map((item) => (
                <tr key={item.farmer.id}>
                  <td className="mono">{item.farmer.id}<div className="tiny">{item.farmer.dummyName}</div></td>
                  <td className="mono red">{(item.score * 100).toFixed(0)}%</td>
                  <td className="mono">{item.expectedRecovered.toFixed(2)}t</td>
                  <td>{item.farmer.district}<div className="tiny">{item.farmer.clusterName}</div></td>
                  <td className="tiny">{item.flags.length ? item.flags.join(' · ') : 'stable confirmation pattern'}</td>
                  <td className="small">{item.recommended}</td>
                  <td><button className="button danger small" onClick={() => onIssueReward(item)}>₦{item.rewardAmount}</button></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      <div className="panel" style={{ gridColumn: 'span 4' }}>
        <div className="panel-title"><span>Instant mobile-money receipts</span><span className="tiny">Simulation only</span></div>
        <div className="record-grid">
          {rewards.length === 0 && <div className="small">No reward issued yet.</div>}
          {rewards.map((receipt) => (
            <div className="record-row" key={receipt.id}>
              <div className="white" style={{ fontWeight: 850 }}>₦{receipt.amountNaira.toLocaleString()} {receipt.state === 'settled' ? 'settled' : 'sent'}</div>
              <div className="small">{receipt.farmerName}</div>
              <div className="tiny mono">{receipt.id} · {receipt.reason}</div>
              <div className={`badge ${receipt.state === 'settled' ? 'confirmed' : 'review'}`}>{receipt.state}</div>
            </div>
          ))}
        </div>
        <div className="alert" style={{ marginTop: 12 }}>
          Reward issuance is a mocked state transition. No payment provider, bank, phone number, or real wallet is touched.
        </div>
      </div>
    </section>
  );
}
