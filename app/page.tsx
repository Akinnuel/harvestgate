'use client';

import Image from 'next/image';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import AgentRunView from '@/components/AgentRunView';
import HomeView from '@/components/HomeView';
import LiveCallView from '@/components/LiveCallView';
import OperationsView from '@/components/OperationsView';
import {
  buildTruckloads,
  districtSummaryRows,
  farmers,
  initialRecords,
  initialRewards,
  liveDemandDays,
  liveVerdict,
  riskQueue,
} from '@/lib/data';
import { DEMO_EPOCH, campaignPlan, initialExceptions } from '@/lib/campaign';
import { CAMPAIGN_ACCELERATION } from '@/lib/sim';
import {
  clearPersistedState,
  configuredStorageStatus,
  loadPersistedState,
  savePersistedState,
  type StorageStatus,
} from '@/lib/storage';
import type {
  CampaignCall,
  CampaignEvent,
  CampaignPlan,
  CampaignState,
  ExceptionTask,
  PersistedState,
  RewardReceipt,
  SupplyRecord,
} from '@/lib/types';

type View = 'home' | 'agent' | 'call' | 'operations';

const navigation: Array<{ id: View; label: string; short: string }> = [
  { id: 'home', label: 'Supply verdict', short: 'Home' },
  { id: 'agent', label: 'Agent run', short: 'Agent' },
  { id: 'call', label: 'Live call', short: 'Call' },
  { id: 'operations', label: 'Operations', short: 'Ops' },
];

export default function Page() {
  const [view, setView] = useState<View>('home');
  const [demoMode, setDemoMode] = useState(false);
  const [records, setRecords] = useState<SupplyRecord[]>(initialRecords);
  const [rewards, setRewards] = useState<RewardReceipt[]>(initialRewards);
  const [exceptions, setExceptions] = useState<ExceptionTask[]>(() => initialExceptions(initialRecords));
  const [plan, setPlan] = useState<CampaignPlan | null>(null);
  const [campaignState, setCampaignState] = useState<CampaignState>('idle');
  const [campaignError, setCampaignError] = useState<string | null>(null);
  const [simTime, setSimTime] = useState(0);
  const [hydrated, setHydrated] = useState(false);
  const [persistenceUnlocked, setPersistenceUnlocked] = useState(false);
  const [storageStatus, setStorageStatus] = useState<StorageStatus>(() => configuredStorageStatus());
  const [lastSavedAt, setLastSavedAt] = useState<number | null>(null);
  const [storageMessage, setStorageMessage] = useState<string | null>(null);
  const [resetting, setResetting] = useState(false);

  const planningTimerRef = useRef<number | null>(null);
  const saveTimerRef = useRef<number | null>(null);
  const saveAbortRef = useRef<AbortController | null>(null);
  const simTimeRef = useRef(0);
  const processedEventIdsRef = useRef<Set<string>>(new Set());
  const latestSnapshotRef = useRef<PersistedState | null>(null);
  const idCounterRef = useRef(0);

  // Hydrate: demo mode starts from the deterministic seed and leaves saved state
  // untouched until the campaign is run. Normal mode restores persisted state.
  useEffect(() => {
    let cancelled = false;
    const params = new URLSearchParams(window.location.search);
    const isDemo = params.get('demo') === '1';
    setDemoMode(isDemo);

    if (isDemo) {
      setStorageStatus(configuredStorageStatus());
      setHydrated(true);
      return () => {
        cancelled = true;
      };
    }

    void loadPersistedState().then(({ state, status }) => {
      if (cancelled) return;
      setStorageStatus(status);
      if (state) {
        setRecords(state.records);
        setRewards(state.rewards);
        setExceptions(state.exceptions);
        setPlan(state.plan);
        setSimTime(state.simTime);
        simTimeRef.current = state.simTime;
        processedEventIdsRef.current = new Set(state.processedEventIds);
        setCampaignState(state.campaignState);
        setLastSavedAt(state.savedAt);
        setPersistenceUnlocked(true);
        setStorageMessage('Restored saved state.');
      } else {
        setPersistenceUnlocked(true);
        setStorageMessage('No saved state yet; showing the seed.');
      }
      setHydrated(true);
    });

    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(
    () => () => {
      if (planningTimerRef.current) window.clearTimeout(planningTimerRef.current);
      if (saveTimerRef.current) window.clearTimeout(saveTimerRef.current);
      saveAbortRef.current?.abort();
    },
    [],
  );

  const verdict = useMemo(() => liveVerdict(records), [records]);
  const districts = useMemo(() => districtSummaryRows(records), [records]);
  const demandDays = useMemo(() => liveDemandDays(records), [records]);
  const truckloads = useMemo(() => buildTruckloads(records), [records]);
  const interventions = useMemo(() => riskQueue(records), [records]);

  const calls = useMemo<CampaignCall[]>(() => plan?.calls ?? [], [plan]);
  const visibleEvents = useMemo<CampaignEvent[]>(
    () => (plan ? plan.events.filter((event) => event.atSim <= simTime) : []),
    [plan, simTime],
  );
  const activeCalls = useMemo(
    () => calls.filter((call) => call.startedAtSim <= simTime && simTime < call.outcome.recordedAtSim),
    [calls, simTime],
  );
  const completedCalls = useMemo(
    () => calls.filter((call) => call.outcome.recordedAtSim <= simTime),
    [calls, simTime],
  );
  const startedCalls = useMemo(
    () => calls.filter((call) => call.startedAtSim <= simTime),
    [calls, simTime],
  );

  const nextId = useCallback(
    (prefix: string) => {
      idCounterRef.current += 1;
      return demoMode
        ? `${prefix}-DEMO-${String(idCounterRef.current).padStart(3, '0')}`
        : `${prefix}-${Date.now().toString(36).toUpperCase()}`;
    },
    [demoMode],
  );

  const unlockPersistence = useCallback(() => {
    // In ?demo=1 mode, persisted state is only overwritten once a campaign run starts.
    if (!demoMode) setPersistenceUnlocked(true);
  }, [demoMode]);

  const applyEvent = useCallback(
    (event: CampaignEvent) => {
      if (event.record && event.farmerId) {
        const farmer = farmers.find((item) => item.id === event.farmerId);
        if (farmer) {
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
            basketConfirmed: event.record.basketConfirmed,
            countsTowardVerdict: event.record.countsTowardVerdict ?? event.record.status === 'confirmed',
            createdAt: demoMode ? DEMO_EPOCH + Math.round(event.atSim * 1000) : Date.now(),
          };
          setRecords((current) => [record, ...current.filter((item) => item.id !== record.id)]);
        }
      }
      if (event.kind === 'exception' && event.exception) {
        setExceptions((current) => [
          ...current.filter((item) => item.id !== event.exception!.id),
          { ...event.exception!, status: 'pending' },
        ]);
      }
    },
    [demoMode],
  );

  const processEventsUpTo = useCallback(
    (nextSim: number) => {
      if (!plan) return;
      const newlyReached = plan.events.filter(
        (event) => event.atSim <= nextSim && !processedEventIdsRef.current.has(event.id),
      );
      newlyReached.forEach((event) => {
        processedEventIdsRef.current.add(event.id);
        applyEvent(event);
      });
    },
    [plan, applyEvent],
  );

  // Accelerated simulated campaign clock. Each call's duration is 60–150 simulated
  // seconds; outcomes are applied only when the close stage is reached.
  useEffect(() => {
    if (campaignState !== 'running' || !plan) return;
    const baseSim = simTimeRef.current;
    const startedReal = performance.now();
    let cancelled = false;

    const tick = () => {
      if (cancelled) return;
      const elapsedRealSeconds = (performance.now() - startedReal) / 1000;
      const nextSim = Math.min(plan.totalSimSeconds, baseSim + elapsedRealSeconds * CAMPAIGN_ACCELERATION);
      simTimeRef.current = nextSim;
      setSimTime(nextSim);
      processEventsUpTo(nextSim);
      if (nextSim >= plan.totalSimSeconds) setCampaignState('complete');
    };

    tick();
    const interval = window.setInterval(tick, 100);
    return () => {
      cancelled = true;
      window.clearInterval(interval);
    };
  }, [campaignState, plan, processEventsUpTo]);

  const snapshot = useMemo<PersistedState>(
    () => ({
      version: 1,
      records,
      rewards,
      exceptions,
      campaignState,
      simTime: Math.round(simTime * 10) / 10,
      plan,
      processedEventIds: Array.from(processedEventIdsRef.current),
      savedAt: Date.now(),
    }),
    [records, rewards, exceptions, campaignState, simTime, plan],
  );

  useEffect(() => {
    latestSnapshotRef.current = snapshot;
  }, [snapshot]);

  // Throttled persistence: one save in flight at a time, always writing the latest snapshot.
  useEffect(() => {
    if (!hydrated || !persistenceUnlocked) return;
    if (campaignState === 'planning' && !plan) return;
    if (saveTimerRef.current !== null) return;
    saveTimerRef.current = window.setTimeout(() => {
      saveTimerRef.current = null;
      const current = latestSnapshotRef.current;
      if (!current) return;
      saveAbortRef.current?.abort();
      const controller = new AbortController();
      saveAbortRef.current = controller;
      void savePersistedState(current, controller.signal).then((status) => {
        if (controller.signal.aborted) return;
        saveAbortRef.current = null;
        setStorageStatus((previous) =>
          previous.mode === status.mode &&
          previous.detail === status.detail &&
          previous.fallback === status.fallback
            ? previous
            : status,
        );
        setLastSavedAt(current.savedAt);
      });
    }, 700);
  }, [hydrated, persistenceUnlocked, snapshot, campaignState, plan]);

  const runAgent = useCallback(() => {
    if (campaignState === 'planning' || campaignState === 'running') return;
    if (planningTimerRef.current) {
      window.clearTimeout(planningTimerRef.current);
      planningTimerRef.current = null;
    }
    if (saveTimerRef.current) {
      window.clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
    }
    saveAbortRef.current?.abort();
    saveAbortRef.current = null;
    idCounterRef.current = 0;
    processedEventIdsRef.current = new Set();
    simTimeRef.current = 0;
    setSimTime(0);
    setPlan(null);
    setCampaignError(null);
    setExceptions(initialExceptions(initialRecords));
    setRecords(initialRecords);
    setRewards(initialRewards);
    setCampaignState('planning');
    setPersistenceUnlocked(true);
    setStorageMessage(demoMode ? 'Deterministic demo run started; state is now saved.' : 'Campaign started; state is now saved.');

    planningTimerRef.current = window.setTimeout(() => {
      planningTimerRef.current = null;
      try {
        const nextPlan = campaignPlan(farmers, initialRecords);
        if (nextPlan.events.length === 0) throw new Error('Campaign plan is empty.');
        simTimeRef.current = 0;
        setSimTime(0);
        setPlan(nextPlan);
        setCampaignState('running');
      } catch (error) {
        setCampaignState('error');
        setCampaignError(error instanceof Error ? error.message : 'Campaign failed to start.');
      }
    }, 450);
  }, [campaignState, demoMode]);

  const issueTaskReward = useCallback(
    (task: ExceptionTask, resolvedAt: number) => {
      if (!task.rewardAmount) return;
      const receipt: RewardReceipt = {
        id: demoMode ? `MOMO-SIM-${task.id}` : nextId('MOMO-SIM'),
        farmerId: task.farmerId,
        farmerName: task.farmerName,
        amountNaira: task.rewardAmount,
        reason:
          task.type === 'side-selling'
            ? 'Side-selling intervention: early collection + loyalty reward (dummy)'
            : 'Price/reward support approved to hold supply (dummy)',
        issuedAt: resolvedAt,
        state: 'settled',
      };
      setRewards((current) => [receipt, ...current.filter((item) => item.id !== receipt.id)]);
    },
    [demoMode, nextId],
  );

  function handleRecord(record: SupplyRecord) {
    unlockPersistence();
    const normalized: SupplyRecord = {
      ...record,
      countsTowardVerdict: record.status === 'confirmed',
    };
    setRecords((current) => {
      const existing = current.find((item) => item.farmerId === normalized.farmerId);
      let next = current;
      if (normalized.status === 'conflict' && existing) {
        next = next.map((item) =>
          item.id === existing.id
            ? {
                ...item,
                status: 'conflict' as const,
                countsTowardVerdict: false,
                notes: [...item.notes, 'A later call reported a different quantity; excluded until resolved.'],
              }
            : item,
        );
      }
      return [normalized, ...next.filter((item) => item.id !== normalized.id && item.farmerId !== normalized.farmerId)];
    });

    if (normalized.status === 'conflict') {
      const task: ExceptionTask = {
        id: `EX-CALL-${normalized.id}`,
        type: 'conflict',
        farmerId: normalized.farmerId,
        farmerName: normalized.farmerName,
        district: normalized.district,
        clusterName: normalized.clusterName,
        issue: `Conflicting quantities on duplicate call: ${normalized.previousTonnes?.toFixed(2) ?? '?'}t versus ${normalized.tonnes.toFixed(2)}t`,
        detail: 'The call disagreed with an existing record. Both values stay out of counted supply until a human clarifies.',
        tonnesAtStake: Number((normalized.previousTonnes ?? normalized.tonnes).toFixed(2)),
        recommendation: 'Approve the conservative read-back or dismiss the duplicate until the aggregator reweighs.',
        status: 'pending',
        recordId: normalized.id,
        harvestDay: normalized.harvestDay,
      };
      setExceptions((current) => {
        const exists = current.some(
          (item) => item.farmerId === normalized.farmerId && item.type === 'conflict' && item.status === 'pending',
        );
        return exists ? current : [...current, task];
      });
    }
  }

  function resolveException(id: string, decision: 'approved' | 'dismissed') {
    const task = exceptions.find((item) => item.id === id);
    if (!task || task.status !== 'pending') return;
    unlockPersistence();
    const resolvedAt = demoMode ? DEMO_EPOCH + exceptions.length * 1000 : Date.now();
    const farmer = farmers.find((item) => item.id === task.farmerId);
    const harvestDay = task.harvestDay ?? farmer?.harvestWindow.startDay ?? 1;

    if (decision === 'dismissed') {
      setExceptions((current) =>
        current.map((item) =>
          item.id === id
            ? {
                ...item,
                status: 'dismissed',
                decision: `Human dismissed this ${item.type.replace('-', '/')} request; ${item.tonnesAtStake.toFixed(2)}t stays out of the verdict.`,
                resolvedAt,
              }
            : item,
        ),
      );
      return;
    }

    if (!farmer) return;
    const approvedRecord: SupplyRecord = {
      id: demoMode ? `SR-EX-${task.id}` : nextId('SR-EX'),
      farmerId: farmer.id,
      farmerName: farmer.dummyName,
      clusterId: farmer.clusterId,
      clusterName: farmer.clusterName,
      district: farmer.district,
      crop: 'Tomato',
      tonnes: task.tonnesAtStake,
      harvestDay,
      windowLabel: `D+${harvestDay}`,
      language: farmer.language,
      confidence: 0.86,
      status: 'confirmed',
      source: 'agent',
      extractionMode: 'deterministic',
      notes: [
        task.type === 'conflict'
          ? `Human approved the clarified ${task.tonnesAtStake.toFixed(2)}t read-back; conflicting value excluded.`
          : task.type === 'side-selling'
            ? 'Human approved early collection + simulated loyalty reward to retain supply for the plant.'
            : 'Human approved simulated price/reward support to hold supply for the plant.',
      ],
      countsTowardVerdict: true,
      createdAt: resolvedAt,
    };

    setRecords((current) => {
      const withoutOldConflicts = current.map((record) =>
        record.farmerId === farmer.id && record.status === 'conflict'
          ? { ...record, status: 'rejected' as const, countsTowardVerdict: false }
          : record,
      );
      return [approvedRecord, ...withoutOldConflicts.filter((record) => record.id !== approvedRecord.id)];
    });

    if (task.type === 'side-selling' || task.type === 'price-reward') {
      issueTaskReward(task, resolvedAt);
    }

    setExceptions((current) =>
      current.map((item) =>
        item.id === id
          ? {
              ...item,
              status: 'approved',
              decision:
                task.type === 'conflict'
                  ? `Human approved ${task.tonnesAtStake.toFixed(2)}t after clarification; conflicting value excluded.`
                  : task.type === 'side-selling'
                    ? `Human approved early collection + ₦${(task.rewardAmount ?? 0).toLocaleString()} reward; ${task.tonnesAtStake.toFixed(2)}t retained.`
                    : `Human approved ₦${(task.rewardAmount ?? 0).toLocaleString()} price/reward support; ${task.tonnesAtStake.toFixed(2)}t retained.`,
              resolvedAt,
            }
          : item,
      ),
    );
  }

  function issueReward(intervention: (typeof interventions)[number]) {
    unlockPersistence();
    const issuedAt = demoMode ? DEMO_EPOCH + rewards.length * 1000 : Date.now();
    const receipt: RewardReceipt = {
      id: nextId('MOMO-SIM'),
      farmerId: intervention.farmer.id,
      farmerName: intervention.farmer.dummyName,
      amountNaira: intervention.rewardAmount,
      reason: `Loyalty reward for ${intervention.recommended.toLowerCase()} (dummy)`,
      issuedAt,
      state: 'sent',
    };
    setRewards((current) => [receipt, ...current]);
    window.setTimeout(() => {
      setRewards((current) => current.map((item) => (item.id === receipt.id ? { ...item, state: 'settled' } : item)));
    }, 1200);
  }

  const resetDemo = useCallback(async () => {
    if (planningTimerRef.current) {
      window.clearTimeout(planningTimerRef.current);
      planningTimerRef.current = null;
    }
    if (saveTimerRef.current) {
      window.clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
    }
    saveAbortRef.current?.abort();
    saveAbortRef.current = null;
    idCounterRef.current = 0;
    processedEventIdsRef.current = new Set();
    simTimeRef.current = 0;
    setSimTime(0);
    setPlan(null);
    setCampaignState('idle');
    setCampaignError(null);
    setRecords(initialRecords);
    setRewards(initialRewards);
    setExceptions(initialExceptions(initialRecords));
    setPersistenceUnlocked(false);
    setLastSavedAt(null);
    setResetting(true);
    setStorageMessage('Clearing saved state…');
    const status = await clearPersistedState();
    setStorageStatus(status);
    setStorageMessage('Saved state cleared; demo seed restored.');
    setResetting(false);
  }, []);

  const busy = campaignState === 'planning' || campaignState === 'running';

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
            <button key={item.id} className={view === item.id ? 'active' : ''} onClick={() => setView(item.id)}>
              {item.label}
            </button>
          ))}
        </nav>
        <span className="header-note">
          {demoMode ? 'demo seed · ?demo=1 · dummy data' : 'dummy farmers · live voice when keys are configured'}
        </span>
      </header>

      <div className="storage-bar" role="status" aria-live="polite">
        <div className="storage-info">
          <span className={`pill ${storageStatus.fallback ? 'pill-live' : 'pill-good'}`}>{storageStatus.label}</span>
          <span>{storageStatus.detail}</span>
          {demoMode && !persistenceUnlocked && <span className="storage-note">demo preview · saved state untouched until run</span>}
          {lastSavedAt && <span className="storage-note">last saved {new Date(lastSavedAt).toLocaleTimeString()}</span>}
          {storageMessage && <span className="storage-note">{storageMessage}</span>}
        </div>
        <button className="reset-button" onClick={() => void resetDemo()} disabled={resetting}>
          {resetting ? 'Resetting…' : 'Reset demo'}
        </button>
      </div>

      <main>
        {view === 'home' && (
          <HomeView
            verdict={verdict}
            districts={districts}
            demandDays={demandDays}
            campaignState={campaignState}
            campaignError={campaignError}
            events={visibleEvents}
            exceptions={exceptions}
            truckloads={truckloads}
            demoMode={demoMode}
            simTime={simTime}
            activeCalls={activeCalls}
            startedCalls={startedCalls.length}
            completedCalls={completedCalls.length}
            totalCalls={calls.length}
            planSummary={plan?.summary ?? null}
            onRunAgent={runAgent}
            onApproveException={(id) => resolveException(id, 'approved')}
            onDismissException={(id) => resolveException(id, 'dismissed')}
          />
        )}
        {view === 'agent' && (
          <AgentRunView
            events={visibleEvents}
            calls={calls}
            simTime={simTime}
            acceleration={CAMPAIGN_ACCELERATION}
            planSummary={plan?.summary ?? null}
            campaignState={campaignState}
            campaignError={campaignError}
            progress={{ done: visibleEvents.length, total: plan?.events.length ?? 0 }}
            verdict={verdict}
            exceptions={exceptions}
            demoMode={demoMode}
            onRunAgent={runAgent}
          />
        )}
        {view === 'call' && <LiveCallView farmers={farmers} records={records} onRecord={handleRecord} />}
        {view === 'operations' && (
          <OperationsView
            truckloads={truckloads}
            interventions={interventions}
            rewards={rewards}
            onIssueReward={issueReward}
          />
        )}
      </main>

      <nav className="mobile-nav" aria-label="HarvestGate views">
        {navigation.map((item) => (
          <button key={item.id} className={view === item.id ? 'active' : ''} onClick={() => setView(item.id)}>
            <span>{item.short}</span>
          </button>
        ))}
      </nav>

      <footer>
        <span>
          Every farmer, call, voice line, reward, and tonne is dummy data. Campaign calls are a simulated, accelerated
          sequence with ringing, greeting, quantity, basket clarification, day/gate, and close stages; confirmations are
          recorded only after the close stage. Persistence uses Supabase (harvestgate_state, id=demo) when
          NEXT_PUBLIC_SUPABASE_URL and NEXT_PUBLIC_SUPABASE_ANON_KEY are set at build time, otherwise browser
          localStorage — labelled above. ?demo=1 runs the deterministic sequence and leaves saved state untouched until
          you run the campaign. {busy ? 'Campaign running.' : ''}
        </span>
      </footer>
    </div>
  );
}
