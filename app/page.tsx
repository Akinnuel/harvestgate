'use client';

import Image from 'next/image';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import AgentRunView from '@/components/AgentRunView';
import HomeView from '@/components/HomeView';
import LiveCallView from '@/components/LiveCallView';
import OperationsView from '@/components/OperationsView';
import { buildTruckloads, farmers, initialRecords, initialRewards, riskQueue } from '@/lib/data';
import { campaignScript, initialExceptions } from '@/lib/campaign';
import type { AgentEvent, CampaignState, ExceptionTask, Farmer, RewardReceipt, SupplyRecord } from '@/lib/types';

type View = 'home' | 'agent' | 'call' | 'operations';

const navigation: Array<{ id: View; label: string; short: string }> = [
  { id: 'home', label: 'Supply verdict', short: 'Home' },
  { id: 'agent', label: 'Agent run', short: 'Agent' },
  { id: 'call', label: 'Live call', short: 'Call' },
  { id: 'operations', label: 'Operations', short: 'Ops' },
];

export default function Page() {
  const [view, setView] = useState<View>('home');
  const [records, setRecords] = useState<SupplyRecord[]>(initialRecords);
  const [rewards, setRewards] = useState<RewardReceipt[]>(initialRewards);
  const [exceptions, setExceptions] = useState<ExceptionTask[]>(initialExceptions);
  const [events, setEvents] = useState<AgentEvent[]>([]);
  const [campaignState, setCampaignState] = useState<CampaignState>('idle');
  const timersRef = useRef<number[]>([]);
  const script = useMemo(() => campaignScript(farmers), []);

  useEffect(() => () => timersRef.current.forEach((timer) => window.clearTimeout(timer)), []);

  const truckloads = useMemo(() => buildTruckloads(records), [records]);
  const interventions = useMemo(() => riskQueue(records), [records]);
  const securedToday = useMemo(
    () => records.filter((record) => record.source === 'agent' && record.status === 'confirmed').reduce((sum, record) => sum + record.tonnes, 0),
    [records],
  );

  const addAgentRecord = useCallback((event: AgentEvent & { record?: { tonnes: number; harvestDay: number; status: SupplyRecord['status']; confidence: number; notes: string[] } }) => {
    if (!event.record || !event.farmerId) return;
    const farmer = farmers.find((item) => item.id === event.farmerId);
    if (!farmer) return;
    const record: SupplyRecord = {
      id: `SR-AGENT-${event.id}`,
      farmerId: farmer.id,
      farmerName: farmer.dummyName,
      clusterId: farmer.clusterId,
      clusterName: farmer.clusterName,
      district: farmer.district,
      crop: 'Tomato',
      tonnes: event.record.tonnes,
      harvestDay: event.record.harvestDay,
      windowLabel: `D+${event.record.harvestDay}`,
      language: farmer.language,
      confidence: event.record.confidence,
      status: event.record.status,
      source: 'agent',
      extractionMode: 'deterministic',
      notes: event.record.notes,
      createdAt: Date.now(),
    };
    setRecords((current) => [record, ...current]);
  }, []);

  const runAgent = useCallback(() => {
    if (campaignState === 'running') return;
    timersRef.current.forEach((timer) => window.clearTimeout(timer));
    timersRef.current = [];
    setEvents([]);
    setExceptions(initialExceptions());
    setRecords(initialRecords);
    setCampaignState('running');

    let elapsed = 0;
    script.forEach((event, index) => {
      elapsed += event.delayMs;
      const timer = window.setTimeout(() => {
        setEvents((current) => [...current, event]);
        if (event.kind === 'exception' && 'exception' in event && event.exception) {
          setExceptions((current) => [...current, { ...event.exception!, status: 'pending' }]);
        }
        if ('record' in event) addAgentRecord(event);
        if (index === script.length - 1) setCampaignState('complete');
      }, elapsed);
      timersRef.current.push(timer);
    });
  }, [addAgentRecord, campaignState, script]);

  function handleRecord(record: SupplyRecord) {
    setRecords((current) => {
      const existing = current.find((item) => item.farmerId === record.farmerId);
      let next = current;
      if (record.status === 'conflict' && existing) {
        next = next.map((item) =>
          item.id === existing.id
            ? { ...item, status: 'conflict' as const, notes: [...item.notes, 'A later call reported a different quantity; excluded until resolved.'] }
            : item,
        );
      }
      return [record, ...next.filter((item) => item.id !== record.id)];
    });
  }

  function approveException(id: string) {
    const task = exceptions.find((item) => item.id === id);
    if (!task) return;
    setExceptions((current) => current.map((item) => (item.id === id ? { ...item, status: 'approved', decision: 'Human approved this exception.' } : item)));
    if (task.id === 'EX-CONFLICT-001') {
      const farmer = farmers.find((item) => item.id === task.farmerId);
      if (!farmer) return;
      const record: SupplyRecord = {
        id: `SR-EX-${Date.now().toString(36).toUpperCase()}`,
        farmerId: farmer.id,
        farmerName: farmer.dummyName,
        clusterId: farmer.clusterId,
        clusterName: farmer.clusterName,
        district: farmer.district,
        crop: 'Tomato',
        tonnes: task.tonnesAtStake,
        harvestDay: farmer.harvestWindow.startDay,
        windowLabel: `D+${farmer.harvestWindow.startDay}`,
        language: farmer.language,
        confidence: 0.82,
        status: 'confirmed',
        source: 'agent',
        extractionMode: 'deterministic',
        notes: ['Human approved the newer conflicting quantity after read-back. The older value was excluded.'],
        createdAt: Date.now(),
      };
      setRecords((current) => [record, ...current.map((item) => (item.farmerId === task.farmerId ? { ...item, status: 'rejected' as const } : item))]);
    } else if (task.id === 'EX-SEED-001') {
      setRecords((current) => current.map((record) => (record.farmerId === task.farmerId && record.status === 'conflict' ? { ...record, status: 'confirmed' as const } : record)));
    }
  }

  function rejectException(id: string) {
    setExceptions((current) => current.map((item) => (item.id === id ? { ...item, status: 'rejected', decision: 'Human rejected this exception.' } : item)));
  }

  function issueReward(intervention: (typeof interventions)[number]) {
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
    <div className="app-shell">
      <header className="app-header">
        <div className="brand">
          <Image className="brand-mark" src="/brand/mark-green.png" alt="" width={36} height={37} priority />
          <div>
            <strong>harvestgate</strong>
            <span>Will we have supply?</span>
          </div>
        </div>
        <nav className="desktop-nav" aria-label="HarvestGate views">
          {navigation.map((item) => (
            <button key={item.id} className={view === item.id ? 'active' : ''} onClick={() => setView(item.id)}>{item.label}</button>
          ))}
        </nav>
        <span className="header-note">dummy data · no live calls</span>
      </header>

      <main>
        {view === 'home' && (
          <HomeView
            campaignState={campaignState}
            events={events}
            securedToday={securedToday}
            exceptions={exceptions}
            truckloads={truckloads}
            onRunAgent={runAgent}
            onApproveException={approveException}
            onRejectException={rejectException}
          />
        )}
        {view === 'agent' && <AgentRunView events={events} campaignState={campaignState} onRunAgent={runAgent} />}
        {view === 'call' && <LiveCallView farmers={farmers} records={records} onRecord={handleRecord} />}
        {view === 'operations' && <OperationsView truckloads={truckloads} interventions={interventions} rewards={rewards} onIssueReward={issueReward} />}
      </main>

      <nav className="mobile-nav" aria-label="HarvestGate views">
        {navigation.map((item) => (
          <button key={item.id} className={view === item.id ? 'active' : ''} onClick={() => setView(item.id)}>
            <span>{item.short}</span>
          </button>
        ))}
      </nav>

      <footer>
        <span>Every farmer, call, voice line, reward, and tonne is dummy data. Gemini Live and YarnGPT adapters are stubs until their env keys and TODO integrations are completed; offline Yoruba audio and typed replies are labelled honestly.</span>
      </footer>
    </div>
  );
}
