'use client';

import { formatNaira } from '@/lib/sunday';
import type { ExceptionType, SundayException } from '@/lib/types';

const labels: Record<ExceptionType, string> = {
  'price-reward': 'Price above ceiling',
  conflict: 'Conflict',
  'side-selling': 'Side-selling',
  transport: 'Transport',
  unreachable: 'Unreachable',
};

export default function ExceptionsView({
  exceptions,
  onApprove,
  onDismiss,
}: {
  exceptions: SundayException[];
  onApprove: (id: string) => void;
  onDismiss: (id: string) => void;
}) {
  const pending = exceptions.filter((item) => item.status === 'pending');
  const resolved = exceptions.filter((item) => item.status !== 'pending');

  return (
    <section className="stack">
      <div className="card">
        <div className="card-head"><span>Plant-manager exceptions</span><span className={`pill ${pending.length ? 'pill-alert' : 'pill-good'}`}>{pending.length} pending</span></div>
        <p className="helper">Only human decisions that affect confirmed supply or field follow-up appear here. Approve or dismiss changes the row verdict immediately.</p>
        {pending.length === 0 ? <p className="empty">No pending exceptions.</p> : (
          <ul className="exception-list">
            {pending.map((item) => (
              <li key={item.id}>
                <div className="exception-body">
                  <div className="exception-head"><span className="pill exception-type">{labels[item.type]}</span><strong>{item.farmerName}</strong></div>
                  <span>{item.issue}</span>
                  {item.detail && <span>{item.detail}</span>}
                  <span>{item.district} · {item.clusterName} · {item.tonnesAtStake.toFixed(2)}t at stake{item.rewardAmount ? ` · ${formatNaira(item.rewardAmount)} reward` : ''}</span>
                  {item.priceAskedPerTonne && <span>Ask {formatNaira(item.priceAskedPerTonne)} / ceiling {formatNaira(item.priceCeilingPerTonne)}</span>}
                  <span className="exception-recommendation">Recommendation: {item.recommendation}</span>
                </div>
                <div className="exception-actions">
                  <button className="button primary" onClick={() => onApprove(item.id)}>Approve</button>
                  <button className="ghost" onClick={() => onDismiss(item.id)}>Dismiss</button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>
      {resolved.length > 0 && (
        <div className="card">
          <div className="card-head"><span>Decision ledger</span><span className="muted">{resolved.length}</span></div>
          <ul className="resolved-list">
            {resolved.map((item) => (
              <li key={item.id}>
                <div><strong>{item.farmerName}</strong><span>{labels[item.type]} · {item.issue}</span>{item.decision && <span>{item.decision}</span>}</div>
                <span className={`pill ${item.status === 'approved' ? 'pill-good' : ''}`}>{item.status}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}
