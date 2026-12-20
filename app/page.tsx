'use client';

import Image from 'next/image';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import CallCenterView from '@/components/CallCenterView';
import DashboardView from '@/components/DashboardView';
import ErrorBoundary from '@/components/ErrorBoundary';
import ExceptionsView from '@/components/ExceptionsView';
import FarmerSheetView from '@/components/FarmerSheetView';
import OperationsSundayView from '@/components/OperationsSundayView';
import SettingsView from '@/components/SettingsView';
import { farmers as seedFarmers } from '@/lib/data';
import {
  DEFAULT_SETTINGS,
  SUNDAY_ACCELERATION,
  buildOperations,
  callOutcomeRecord,
  initialSundayRecords,
  normalizeSettings,
  planCampaign,
  rotateFarmersToNextWeek,
  settingsDistrictRows,
  settingsVerdict,
} from '@/lib/sunday';
import {
  clearPersistedState,
  getVisitorId,
  configuredStorageStatus,
  loadPersistedState,
  savePersistedState,
  type StorageStatus,
} from '@/lib/storage';
import type {
  OrchestratedCall,
  PersistedState,
  PlantSettings,
  RewardReceipt,
  SheetFarmer,
  SundayException,
  SupplyRecord,
} from '@/lib/types';

type View = 'home' | 'calls' | 'farmers' | 'exceptions' | 'operations' | 'settings';

const navigation: Array<{ id: View; label: string; short: string }> = [
  { id: 'home', label: 'Supply verdict', short: 'Home' },
  { id: 'calls', label: 'Call center', short: 'Calls' },
  { id: 'farmers', label: 'Farmer sheet', short: 'Farmers' },
  { id: 'exceptions', label: 'Exceptions', short: 'Except' },
  { id: 'operations', label: 'Operations', short: 'Ops' },
  { id: 'settings', label: 'Settings', short: 'Settings' },
];

function seedExceptions(records: SupplyRecord[]): SundayException[] {
  return records
    .filter((record) => record.status === 'conflict')
    .map((record) => ({
      id: `EX-SEED-${record.id}`,
      type: 'conflict',
      farmerId: record.farmerId,
      farmerName: record.farmerName,
      district: record.district,
      clusterName: record.clusterName,
      issue: `Conflicting quantity: sheet expected ${(seedFarmers.find((farmer) => farmer.id === record.farmerId)?.expectedYieldTonnes ?? record.tonnes / 0.85).toFixed(2)}t versus call read-back ${record.tonnes.toFixed(2)}t`,
      detail: 'Row excluded from confirmed supply until a human decides.',
      tonnesAtStake: record.tonnes,
      recommendation: 'Approve the conservative read-back or dismiss until reweighed.',
      status: 'pending',
      harvestDay: record.harvestDay,
    }));
}

export default function Page() {
  const [view, setView] = useState<View>('home');
  const [settings, setSettings] = useState<PlantSettings>(DEFAULT_SETTINGS);
  const [farmers, setFarmers] = useState<SheetFarmer[]>(seedFarmers);
  const [records, setRecords] = useState<SupplyRecord[]>(initialSundayRecords);
  const [rewards, setRewards] = useState<RewardReceipt[]>([]);
  const [exceptions, setExceptions] = useState<SundayException[]>(() => seedExceptions(initialSundayRecords()));
  const [calls, setCalls] = useState<OrchestratedCall[]>([]);
  const [simTime, setSimTime] = useState(0);
  const [running, setRunning] = useState(false);
  const [paused, setPaused] = useState(false);
  const [peepCallId, setPeepCallId] = useState<string | null>(null);
  const [hydrated, setHydrated] = useState(false);
  const [storageStatus, setStorageStatus] = useState<StorageStatus>(() => configuredStorageStatus());
  const [storageMessage, setStorageMessage] = useState<string | null>(null);
  const [lastSavedAt, setLastSavedAt] = useState<number | null>(null);
  const [resetting, setResetting] = useState(false);
  const [campaignWeekOffset, setCampaignWeekOffset] = useState(0);
  const [visitorId, setVisitorId] = useState('');

  const simTimeRef = useRef(0);
  const processedCallIdsRef = useRef<Set<string>>(new Set());
  const startedOnceRef = useRef(false);
  const latestSnapshotRef = useRef<PersistedState | null>(null);
  const saveTimerRef = useRef<number | null>(null);
  const saveAbortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    let cancelled = false;
    void loadPersistedState().then(({ state, status }) => {
      if (cancelled) return;
      setStorageStatus(status);
      setVisitorId(getVisitorId());
      if (state) {
        const campaignEnd = state.calls.length
          ? Math.max(...state.calls.map((call) => call.outcome.recordedAtSim)) + 2
          : 0;
        const elapsedSim = state.running && !state.paused
          ? Math.max(0, (Date.now() - state.savedAt) / 1000) * SUNDAY_ACCELERATION
          : 0;
        const resumedSim = Math.min(campaignEnd || state.simTime, state.simTime + elapsedSim);
        setSettings(normalizeSettings(state.settings));
        setFarmers(state.farmers);
        setRecords(state.records);
        setRewards(state.rewards);
        setExceptions(state.exceptions);
        setCalls(state.calls);
        setSimTime(resumedSim);
        simTimeRef.current = resumedSim;
        processedCallIdsRef.current = new Set(state.processedCallIds);
        // Agents keep working: resume a live campaign, or loop a completed one to next due week.
        setRunning(state.calls.length > 0 && resumedSim < campaignEnd);
        setPaused(state.paused);
        setCampaignWeekOffset(state.campaignWeekOffset ?? 0);
        startedOnceRef.current = state.calls.length > 0 && resumedSim < campaignEnd;
        setLastSavedAt(state.savedAt);
        setStorageMessage('Your workspace restored; agents kept working while you were away.');
      } else {
        setStorageMessage('Welcome. Your seeded plant workspace is ready and agents are starting.');
      }
      setHydrated(true);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => () => {
    if (saveTimerRef.current) window.clearTimeout(saveTimerRef.current);
    saveAbortRef.current?.abort();
  }, []);

  const verdict = useMemo(() => settingsVerdict(records, settings), [records, settings]);
  const districts = useMemo(() => settingsDistrictRows(records, settings), [records, settings]);
  const truckloads = useMemo(() => buildOperations(records, settings), [records, settings]);

  const startCampaign = useCallback((
    sourceFarmers: SheetFarmer[],
    sourceRecords: SupplyRecord[],
    sourceSettings: PlantSettings,
  ) => {
    const planned = planCampaign(sourceFarmers, sourceRecords, sourceSettings);
    processedCallIdsRef.current = new Set();
    simTimeRef.current = 0;
    setSimTime(0);
    setCalls(planned.calls);
    setExceptions(seedExceptions(sourceRecords));
    setRecords(sourceRecords);
    setRunning(true);
    setPaused(false);
    startedOnceRef.current = true;
    setPeepCallId(null);
    setStorageMessage(
      planned.backupCalls.length > 0
        ? `Auto-started from the weekly coverage gap trigger; ${planned.backupCalls.length} gap-fill backup call(s) queued to reach 95%.`
        : 'Auto-started from the weekly coverage gap trigger.',
    );
  }, []);

  // AUTO-START: no manual Run ignition exists. This runs once after hydration or reset.
  useEffect(() => {
    if (!hydrated || startedOnceRef.current || running) return;
    if (!verdict.autoTrigger) return;
    startCampaign(farmers, records, settings);
  }, [hydrated, running, verdict.autoTrigger, farmers, records, settings, startCampaign]);

  // LOOP: completed campaign rolls to next due week so agents are always working.
  useEffect(() => {
    if (!hydrated || running || paused || calls.length === 0) return;
    const campaignEnd = Math.max(...calls.map((call) => call.outcome.recordedAtSim)) + 2;
    if (simTime < campaignEnd) return;
    const timer = window.setTimeout(() => {
      const nextFarmers = rotateFarmersToNextWeek(farmers);
      const nextRecords = initialSundayRecords(nextFarmers);
      setFarmers(nextFarmers);
      setCampaignWeekOffset((current) => current + 1);
      startedOnceRef.current = false;
      startCampaign(nextFarmers, nextRecords, settings);
      setStorageMessage('Next due week: agents rolled forward and are calling again.');
    }, 12000);
    return () => window.clearTimeout(timer);
  }, [hydrated, running, paused, calls, simTime, farmers, settings, startCampaign]);

  const processCallsUpTo = useCallback((nextSim: number) => {
    calls.forEach((call) => {
      if (call.outcome.recordedAtSim > nextSim || processedCallIdsRef.current.has(call.id)) return;
      const farmer = farmers.find((item) => item.id === call.farmerId);
      if (!farmer) return;
      processedCallIdsRef.current.add(call.id);
      const record = callOutcomeRecord(
        call,
        farmer,
        Date.UTC(2026, 0, 5) + Math.round(call.outcome.recordedAtSim * 1000),
      );
      setRecords((currentRecords) => [
        record,
        ...currentRecords.filter((item) => item.farmerId !== record.farmerId),
      ]);
      if (call.exception) {
        setExceptions((currentExceptions) => [
          call.exception!,
          ...currentExceptions.filter((item) => item.id !== call.exception!.id),
        ]);
      }
    });
  }, [calls, farmers]);

  useEffect(() => {
    if (!running || paused || calls.length === 0) return;
    const totalSimSeconds = Math.max(...calls.map((call) => call.outcome.recordedAtSim)) + 2;
    const baseSim = simTimeRef.current;
    const startedReal = performance.now();
    let cancelled = false;

    const tick = () => {
      if (cancelled) return;
      const elapsedRealSeconds = (performance.now() - startedReal) / 1000;
      const nextSim = Math.min(totalSimSeconds, baseSim + elapsedRealSeconds * SUNDAY_ACCELERATION);
      simTimeRef.current = nextSim;
      setSimTime(nextSim);
      processCallsUpTo(nextSim);
      if (nextSim >= totalSimSeconds) setRunning(false);
    };
    tick();
    const interval = window.setInterval(tick, 100);
    return () => {
      cancelled = true;
      window.clearInterval(interval);
    };
  }, [running, paused, calls, processCallsUpTo]);

  const snapshot = useMemo<PersistedState>(() => ({
    version: 4,
    settings,
    farmers,
    records,
    rewards,
    exceptions,
    calls,
    simTime: Math.round(simTime * 10) / 10,
    processedCallIds: Array.from(processedCallIdsRef.current),
    running,
    paused,
    savedAt: Date.now(),
    visitorId: visitorId || undefined,
    campaignWeekOffset,
  }), [settings, farmers, records, rewards, exceptions, calls, simTime, running, paused, visitorId, campaignWeekOffset]);

  useEffect(() => {
    latestSnapshotRef.current = snapshot;
  }, [snapshot]);

  useEffect(() => {
    if (!hydrated || saveTimerRef.current !== null) return;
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
          previous.mode === status.mode && previous.detail === status.detail && previous.fallback === status.fallback
            ? previous
            : status,
        );
        setLastSavedAt(current.savedAt);
      });
    }, 700);
  }, [hydrated, snapshot]);

  const saveSettings = useCallback((next: PlantSettings) => {
    const normalized = normalizeSettings(next);
    setSettings(normalized);
    setStorageMessage('Settings saved.');
  }, []);

  const saveFarmer = useCallback((next: SheetFarmer) => {
    setFarmers((current) => current.map((farmer) => (farmer.id === next.id ? next : farmer)));
    setStorageMessage('Farmer row saved.');
  }, []);

  const addFarmer = useCallback((next: SheetFarmer) => {
    setFarmers((current) => [next, ...current]);
    setStorageMessage('Farmer row added.');
  }, []);

  const issueTaskReward = useCallback((task: SundayException, resolvedAt: number) => {
    if (!task.rewardAmount) return;
    const receipt: RewardReceipt = {
      id: `MOMO-${task.id}`,
      farmerId: task.farmerId,
      farmerName: task.farmerName,
      amountNaira: task.rewardAmount,
      reason: `${task.type.replace('-', ' ')} approval`,
      issuedAt: resolvedAt,
      state: 'settled',
    };
    setRewards((current) => [receipt, ...current.filter((item) => item.id !== receipt.id)]);
  }, []);

  const resolveException = useCallback((id: string, decision: 'approved' | 'dismissed') => {
    const task = exceptions.find((item) => item.id === id);
    if (!task || task.status !== 'pending') return;
    const resolvedAt = Date.now();
    const farmer = farmers.find((item) => item.id === task.farmerId);
    const harvestDay = task.harvestDay ?? farmer?.harvestWindow.startDay ?? 1;

    if (decision === 'dismissed') {
      setRecords((current) => current.map((record) =>
        record.farmerId === task.farmerId && !['confirmed', 'partial'].includes(record.status)
          ? { ...record, countsTowardVerdict: false, notes: [...record.notes, 'Human dismissed the exception; no tonnes confirmed.'] }
          : record,
      ));
      setExceptions((current) => current.map((item) => item.id === id
        ? { ...item, status: 'dismissed', decision: 'Human dismissed; tonnes stay out of the verdict.', resolvedAt }
        : item));
      return;
    }

    if (farmer && task.type !== 'unreachable') {
      const approved: SupplyRecord = {
        id: `SR-APPROVED-${task.id}`,
        farmerId: farmer.id,
        farmerName: farmer.name,
        clusterId: farmer.clusterId,
        clusterName: farmer.clusterName,
        district: farmer.district,
        crop: farmer.crop,
        tonnes: task.tonnesAtStake,
        harvestDay,
        windowLabel: `D+${harvestDay}`,
        language: farmer.language,
        confidence: 0.88,
        status: 'confirmed',
        source: 'escalation',
        extractionMode: 'deterministic',
        notes: [`Human approved ${task.type.replace('-', ' ')} exception; confirmed after approval.`],
        countsTowardVerdict: true,
        expectedBaskets: farmer.expectedBaskets,
        basketKg: farmer.basketKg,
        harvestDate: farmer.harvestDate,
        priceAskedPerTonne: task.priceAskedPerTonne,
        priceAgreedPerTonne: task.priceAskedPerTonne ?? settings.maxHaggleCeilingPerTonne,
        createdAt: resolvedAt,
      };
      setRecords((current) => [approved, ...current.filter((record) => record.farmerId !== farmer.id)]);
      if (task.type === 'price-reward' || task.type === 'side-selling') issueTaskReward(task, resolvedAt);
    } else {
      setRecords((current) => current.map((record) => record.farmerId === task.farmerId
        ? { ...record, status: 'callback', countsTowardVerdict: false, notes: [...record.notes, 'Human approved aggregator follow-up; still not confirmed.'] }
        : record));
    }

    setExceptions((current) => current.map((item) => item.id === id
      ? { ...item, status: 'approved', decision: `Human approved; ${task.type === 'unreachable' ? 'aggregator follow-up queued.' : `${task.tonnesAtStake.toFixed(2)}t confirmed.`}`, resolvedAt }
      : item));
  }, [exceptions, farmers, issueTaskReward, settings.maxHaggleCeilingPerTonne]);

  const resetWorkspace = useCallback(async () => {
    setResetting(true);
    setStorageMessage('Resetting workspace…');
    const status = await clearPersistedState();
    setStorageStatus(status);
    const nextSettings = DEFAULT_SETTINGS;
    const nextFarmers = seedFarmers;
    const nextRecords = initialSundayRecords();
    setSettings(nextSettings);
    setFarmers(nextFarmers);
    setRecords(nextRecords);
    setRewards([]);
    setCampaignWeekOffset(0);
    setExceptions(seedExceptions(nextRecords));
    startedOnceRef.current = false;
    startCampaign(nextFarmers, nextRecords, nextSettings);
    setResetting(false);
    setStorageMessage('Workspace reset; campaign auto-started again.');
  }, [startCampaign]);

  const recoverWorkspace = useCallback(async () => {
    try {
      await clearPersistedState();
    } catch {
      // Clearing failures still fall through to a fresh reload.
    }
    try {
      window.location.reload();
    } catch {
      // Ignore reload failures outside a browser context.
    }
  }, []);

  const busy = running;

  return (
    <div className="app-shell">
      <header className="app-header">
        <div className="brand">
          <Image className="brand-mark" src="/brand/mark-green.png" alt="" width={36} height={37} priority />
          <div><strong>harvestgate</strong><span>Will we have supply?</span></div>
        </div>
        <nav className="desktop-nav" aria-label="HarvestGate views">
          {navigation.map((item) => (
            <button key={item.id} className={view === item.id ? 'active' : ''} onClick={() => setView(item.id)}>{item.label}</button>
          ))}
        </nav>
        <span className="header-note">harvest workspace</span>
      </header>

      <div className="storage-bar" role="status" aria-live="polite">
        <div className="storage-info">
          <span className={`pill ${storageStatus.fallback ? 'pill-live' : 'pill-good'}`}>{storageStatus.label}</span>
          <span>{storageStatus.detail}</span>
          {lastSavedAt && <span className="storage-note">last saved {new Date(lastSavedAt).toLocaleTimeString()}</span>}
          {storageMessage && <span className="storage-note">{storageMessage}</span>}
        </div>
        <button className="reset-button" onClick={() => void resetWorkspace()} disabled={resetting}>
          {resetting ? 'Resetting…' : 'Reset workspace'}
        </button>
      </div>

      <main>
        <ErrorBoundary
          resetKey={view}
          onGoHome={() => setView('home')}
          onResetWorkspace={recoverWorkspace}
        >
          {view === 'home' && (
            <DashboardView
              verdict={verdict}
              districts={districts}
              calls={calls}
              simTime={simTime}
              running={running}
              paused={paused}
              exceptions={exceptions}
              settings={settings}
              truckloads={truckloads}
            />
          )}
          {view === 'calls' && (
            <CallCenterView
              calls={calls}
              simTime={simTime}
              running={running}
              paused={paused}
              settings={settings}
              peepCallId={peepCallId}
              onTogglePause={() => setPaused((current) => !current)}
              onPeep={setPeepCallId}
              onClosePeep={() => setPeepCallId(null)}
            />
          )}
          {view === 'farmers' && (
            <FarmerSheetView farmers={farmers} records={records} onSaveFarmer={saveFarmer} onAddFarmer={addFarmer} />
          )}
          {view === 'exceptions' && (
            <ExceptionsView
              exceptions={exceptions}
              onApprove={(id) => resolveException(id, 'approved')}
              onDismiss={(id) => resolveException(id, 'dismissed')}
            />
          )}
          {view === 'operations' && (
            <OperationsSundayView truckloads={truckloads} settings={settings} rewards={rewards} />
          )}
          {view === 'settings' && <SettingsView settings={settings} records={records} onChange={saveSettings} />}
        </ErrorBoundary>
      </main>

      <nav className="mobile-nav" aria-label="HarvestGate views">
        {navigation.map((item) => (
          <button key={item.id} className={view === item.id ? 'active' : ''} onClick={() => setView(item.id)}>{item.short}</button>
        ))}
      </nav>

      <footer>
        <span>
          HarvestGate · 1,000-farmer harvest calendar · accelerated campaign timeline ·
          provider audio starts only after Peep · no system-speech fallback in Peep.
        </span>
      </footer>
    </div>
  );
}
