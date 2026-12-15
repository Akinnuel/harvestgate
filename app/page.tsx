'use client';

import { useMemo, useState } from 'react';
import AggregationView from '@/components/AggregationView';
import CallSimulator from '@/components/CallSimulator';
import FactoryView from '@/components/FactoryView';
import RiskView from '@/components/RiskView';
import SupplyRecordsView from '@/components/SupplyRecordsView';
import { buildTruckloads, farmers, initialRecords, initialRewards, riskQueue } from '@/lib/data';
import type { Farmer, RewardReceipt, SupplyRecord } from '@/lib/types';

type View = 'factory' | 'call' | 'supply' | 'aggregation' | 'risk';

const tabs: Array<{ id: View; label: string }> = [
  { id: 'factory', label: 'Factory' },
  { id: 'call', label: 'Farmer call' },
  { id: 'supply', label: 'Supply records' },
  { id: 'aggregation', label: 'Aggregation' },
  { id: 'risk', label: 'Side-selling' },
];

export default function Home() {
  const [view, setView] = useState<View>('factory');
  const [records, setRecords] = useState<SupplyRecord[]>(initialRecords);
  const [rewards, setRewards] = useState<RewardReceipt[]>(initialRewards);

  const truckloads = useMemo(() => buildTruckloads(records), [records]);
  const interventions = useMemo(() => riskQueue(records), [records]);

  function handleRecord(record: SupplyRecord) {
    setRecords((current) => {
      const existing = current.find((item) => item.farmerId === record.farmerId);
      let next = current;
      if (record.status === 'conflict' && existing) {
        next = next.map((item) =>
          item.id === existing.id
            ? {
                ...item,
                status: 'conflict',
                notes: [...item.notes, 'A later call reported a different quantity; excluded from counted supply until resolved.'],
              }
            : item,
        );
      }
      return [record, ...next.filter((item) => item.id !== record.id)];
    });
  }

  function handleEscalate(farmer: Farmer) {
    const record: SupplyRecord = {
      id: `SR-ESC-${Date.now().toString(36).toUpperCase()}`,
      farmerId: farmer.id,
      farmerName: farmer.dummyName,
      clusterId: farmer.clusterId,
      clusterName: farmer.clusterName,
      district: farmer.district,
      crop: 'Tomato',
      tonnes: 0,
      harvestDay: farmer.harvestWindow.startDay,
      windowLabel: `D+${farmer.harvestWindow.startDay}`,
      language: farmer.language,
      confidence: 0,
      status: 'needs_review',
      source: 'escalation',
      extractionMode: 'deterministic',
      notes: ['Two simulated attempts were unreachable. Escalated to the cluster aggregator; no tonnage is counted.'],
      createdAt: Date.now(),
    };
    setRecords((current) => [record, ...current]);
  }

  function handleApprove(id: string) {
    setRecords((current) => {
      const target = current.find((record) => record.id === id);
      if (!target) return current;
      let next = current.map((record) => {
        if (record.id !== id) return record;
        if (record.duplicateOf && record.previousTonnes === undefined) {
          return { ...record, status: 'rejected' as const, notes: [...record.notes, 'Rejected as an exact duplicate; the original record remains the counted source.'] };
        }
        return { ...record, status: 'confirmed' as const, notes: [...record.notes, 'Human reviewer approved this extraction.'] };
      });
      if (target.duplicateOf && target.previousTonnes !== undefined) {
        next = next.map((record) =>
          record.id === target.duplicateOf
            ? { ...record, status: 'rejected' as const, notes: [...record.notes, 'Superseded by the reviewed newer quantity. Excluded to prevent double-counting.'] }
            : record,
        );
      }
      return next;
    });
  }

  function handleReject(id: string) {
    setRecords((current) => {
      const target = current.find((record) => record.id === id);
      if (!target) return current;
      let next = current.map((record) =>
        record.id === id
          ? { ...record, status: 'rejected' as const, notes: [...record.notes, 'Human reviewer rejected this extraction.'] }
          : record,
      );
      if (target.duplicateOf && target.previousTonnes !== undefined) {
        next = next.map((record) =>
          record.id === target.duplicateOf
            ? { ...record, status: 'confirmed' as const, notes: [...record.notes, 'Reviewer kept the earlier quantity; conflicting later call rejected.'] }
            : record,
        );
      }
      return next;
    });
  }

  function handleReward(intervention: (typeof interventions)[number]) {
    const receipt: RewardReceipt = {
      id: `MOMO-SIM-${Date.now().toString(36).toUpperCase()}`,
      farmerId: intervention.farmer.id,
      farmerName: intervention.farmer.dummyName,
      amountNaira: intervention.rewardAmount,
      reason: `Loyalty reward for ${intervention.recommended.toLowerCase()}`,
      issuedAt: Date.now(),
      state: 'sent',
    };
    setRewards((current) => [receipt, ...current]);
    window.setTimeout(() => {
      setRewards((current) => current.map((item) => (item.id === receipt.id ? { ...item, state: 'settled' } : item)));
    }, 1200);
  }

  return (
    <div className="app">
      <header className="topbar">
        <div className="brand-row">
          <div className="brand">
            <div className="mark" aria-hidden="true">HG</div>
            <div>
              <div className="title">HarvestGate</div>
              <div className="subtitle">Agentic harvest coordination · dummy demo</div>
            </div>
          </div>
          <div className="tiny">Fireworks Ultra-fast Buildathon · Indie · Emmanuel</div>
        </div>
        <nav className="tabs" role="tablist" aria-label="HarvestGate views">
          {tabs.map((tab) => (
            <button
              key={tab.id}
              role="tab"
              aria-selected={view === tab.id}
              className="tab"
              onClick={() => setView(tab.id)}
            >
              {tab.label}
            </button>
          ))}
        </nav>
      </header>

      <main>
        {view === 'factory' && <FactoryView truckloads={truckloads} />}
        {view === 'call' && (
          <CallSimulator
            farmers={farmers}
            records={records}
            onRecord={handleRecord}
            onEscalate={handleEscalate}
          />
        )}
        {view === 'supply' && (
          <SupplyRecordsView records={records} onApprove={handleApprove} onReject={handleReject} />
        )}
        {view === 'aggregation' && <AggregationView truckloads={truckloads} />}
        {view === 'risk' && (
          <RiskView interventions={interventions} rewards={rewards} onIssueReward={handleReward} />
        )}
      </main>

      <footer>
        Dummy-data disclosure: every farmer, call, voice line, wallet receipt, and tonnage is synthetic. No real telephony, payments, personally identifying data, or paid service is used. Optional Fireworks extraction activates only when FIREWORKS_API_KEY is set.
      </footer>
    </div>
  );
}
