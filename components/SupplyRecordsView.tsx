'use client';

import type { SupplyRecord } from '@/lib/types';

export default function SupplyRecordsView({
  records,
  onApprove,
  onReject,
}: {
  records: SupplyRecord[];
  onApprove: (id: string) => void;
  onReject: (id: string) => void;
}) {
  const confirmed = records.filter((r) => r.status === 'confirmed');
  const review = records.filter((r) => r.status === 'needs_review');
  const conflict = records.filter((r) => r.status === 'conflict');
  const countedTonnes = confirmed.reduce((sum, r) => sum + r.tonnes, 0);

  return (
    <section className="grid">
      <div className="panel header" style={{ gridColumn: '1 / -1' }}>
        <div className="panel-title">
          <span>Structured supply records</span>
          <span className="tiny">Only confirmed rows count toward trucks and gate slots</span>
        </div>
        <div className="kpis">
          <div className="kpi"><div className="kpi-value">{confirmed.length}</div><div className="kpi-label">Confirmed</div></div>
          <div className="kpi"><div className="kpi-value">{countedTonnes.toFixed(1)}t</div><div className="kpi-label">Counted call supply</div></div>
          <div className="kpi"><div className="kpi-value red">{review.length}</div><div className="kpi-label">Needs review</div></div>
          <div className="kpi"><div className="kpi-value red">{conflict.length}</div><div className="kpi-label">Quantity conflicts</div></div>
        </div>
      </div>

      <div className="panel" style={{ gridColumn: '1 / -1' }}>
        <div className="panel-title"><span>Human review queue</span><span className="tiny">Approve / reject without leaving the operational page</span></div>
        {review.length === 0 && conflict.length === 0 ? (
          <div className="small">No open reviews. Run a call, reject a basket conversion, or duplicate a farmer to generate one.</div>
        ) : (
          <div className="record-grid">
            {[...review, ...conflict].map((record) => (
              <div className="record-row" key={record.id}>
                <div style={{ display: 'flex', justifyItems: 'start', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap' }}>
                  <div>
                    <div className="white" style={{ fontWeight: 850 }}>{record.farmerName}</div>
                    <div className="tiny">{record.farmerId} · {record.clusterName} · {record.district} · {record.language}</div>
                  </div>
                  <span className={`badge ${record.status === 'conflict' ? 'conflict' : 'review'}`}>{record.status}</span>
                </div>
                <div className="small" style={{ marginTop: 7 }}>{record.crop} · {record.tonnes.toFixed(2)}t · {record.windowLabel} · confidence {(record.confidence * 100).toFixed(0)}%</div>
                {record.previousTonnes !== undefined && (
                  <div className="small red">Previous quantity: {record.previousTonnes.toFixed(2)}t. Approving this row supersedes the older call; rejecting keeps the older value.</div>
                )}
                <div className="small">{record.notes.join(' ')}</div>
                <div className="controls" style={{ marginTop: 9 }}>
                  <button className="button small" onClick={() => onApprove(record.id)}>Approve</button>
                  <button className="button secondary small" onClick={() => onReject(record.id)}>Reject</button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      <div className="panel" style={{ gridColumn: '1 / -1' }}>
        <div className="panel-title"><span>All call and seed records</span><span className="tiny">Dummy disclosure retained in names and sources</span></div>
        <div className="scroll">
          <table className="table">
            <thead>
              <tr>
                <th style={{ width: 100 }}>Farmer</th>
                <th style={{ width: 110 }}>Cluster / district</th>
                <th style={{ width: 80 }}>Crop</th>
                <th style={{ width: 70 }}>Tonnes</th>
                <th style={{ width: 70 }}>Window</th>
                <th style={{ width: 70 }}>Confidence</th>
                <th style={{ width: 90 }}>Status</th>
                <th style={{ width: 70 }}>Source</th>
              </tr>
            </thead>
            <tbody>
              {records.map((record) => (
                <tr key={record.id}>
                  <td className="mono">{record.farmerId}<div className="tiny">{record.farmerName}</div></td>
                  <td>{record.clusterName}<div className="tiny">{record.district}</div></td>
                  <td>{record.crop}</td>
                  <td className="mono">{record.tonnes.toFixed(2)}</td>
                  <td className="mono">{record.windowLabel}</td>
                  <td className="mono">{(record.confidence * 100).toFixed(0)}%</td>
                  <td><span className={`badge ${record.status === 'confirmed' ? 'confirmed' : record.status === 'conflict' ? 'conflict' : record.status === 'rejected' ? '' : 'review'}`}>{record.status}</span></td>
                  <td className="tiny">{record.source}{record.extractionMode === 'fireworks' ? ' · fireworks' : ' · fallback'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </section>
  );
}
