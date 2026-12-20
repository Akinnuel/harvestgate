'use client';

import Image from 'next/image';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import CallCenterView from '@/components/CallCenterView';
import DashboardView from '@/components/DashboardView';
import ExceptionsView from '@/components/ExceptionsView';
import FarmerSheetView from '@/components/FarmerSheetView';
import LiveCallView from '@/components/LiveCallView';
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
  settingsDistrictRows,
  settingsVerdict,
} from '@/lib/sunday';
import {
  clearPersistedState,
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

type View = 'home' | 'calls' | 'farmers' | 'exceptions' | 'operations' | 'settings' | 'call';

const navigation: Array<{ id: View; label: string; short: string }> = [
  { id: 'home', label: 'Supply verdict', short: 'Home' },
  { id: 'calls', label: 'Call center', short: 'Calls' },
  { id: 'farmers', label: 'Farmer sheet', short: 'Farmers' },
  { id: 'exceptions', label: 'Exceptions', short: 'Exceptions' },
  { id: 'operations', label: 'Operations', short: 'Ops' },
  { id: 'settings', label: 'Settings', short: 'Settings' },
  { id: 'call', label: 'Mic call (secondary)', short: 'Mic' },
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
      issue: `Seed conflict: ${record.tonnes.toFixed(2)}t read-back needs clarification`,
      detail: 'Dummy seed row excluded from counted supply until a human decides.',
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
      if (state) {
        setSettings(normalizeSettings(state.settings));
        setFarmers(state.farmers);
        setRecords(state.records);
        setRewards(state.rewards);
        setExceptions(state.exceptions);
        setCalls(state.calls);
        setSimTime(state.simTime);
        simTimeRef.current = state.simTime;
        processedCallIdsRef.current = new Set(state.processedCallIds);
        setRunning(state.running);
        setPaused(state.paused);
        startedOnceRef.current = state.calls.length > 0;
        setLastSavedAt(state.savedAt);
        setStorageMessage('Restored saved sheet, settings, calls, and outcomes.');
      } else {
        setStorageMessage('No saved state yet; showing the deterministic dummy seed.');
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
    version: 3,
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
  }), [settings, farmers, records, rewards, exceptions, calls, simTime, running, paused]);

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
    setStorageMessage('Dummy farmer row added.');
  }, []);

  const issueTaskReward = useCallback((task: SundayException, resolvedAt: number) => {
    if (!task.rewardAmount) return;
    const receipt: RewardReceipt = {
      id: `MOMO-DUMMY-${task.id}`,
      farmerId: task.farmerId,
      farmerName: task.farmerName,
      amountNaira: task.rewardAmount,
      reason: `${task.type.replace('-', ' ')} approval (dummy)`,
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
          ? { ...record, countsTowardVerdict: false, notes: [...record.notes, 'Human dismissed the exception; no tonnes counted.'] }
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
        farmerName: farmer.dummyName,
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
        notes: [`Human approved ${task.type.replace('-', ' ')} exception; counted after approval.`],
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
        ? { ...record, status: 'callback', countsTowardVerdict: false, notes: [...record.notes, 'Human approved aggregator follow-up; still not counted.'] }
        : record));
    }

    setExceptions((current) => current.map((item) => item.id === id
      ? { ...item, status: 'approved', decision: `Human approved; ${task.type === 'unreachable' ? 'aggregator follow-up queued.' : `${task.tonnesAtStake.toFixed(2)}t counted.`}`, resolvedAt }
      : item));
  }, [exceptions, farmers, issueTaskReward, settings.maxHaggleCeilingPerTonne]);

  function handleRecord(record: SupplyRecord) {
    setRecords((current) => [record, ...current.filter((item) => item.farmerId !== record.farmerId)]);
  }

  const resetDemo = useCallback(async () => {
    setResetting(true);
    setStorageMessage('Resetting and restoring dummy defaults…');
    const status = await clearPersistedState();
    setStorageStatus(status);
    const nextSettings = DEFAULT_SETTINGS;
    const nextFarmers = seedFarmers;
    const nextRecords = initialSundayRecords();
    setSettings(nextSettings);
    setFarmers(nextFarmers);
    setRecords(nextRecords);
    setRewards([]);
    setExceptions(seedExceptions(nextRecords));
    startedOnceRef.current = false;
    startCampaign(nextFarmers, nextRecords, nextSettings);
    setResetting(false);
    setStorageMessage('Dummy seed restored; campaign auto-started again.');
  }, [startCampaign]);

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
        <span className="header-note">dummy data</span>
      </header>

      <div className="storage-bar" role="status" aria-live="polite">
        <div className="storage-info">
          <span className={`pill ${storageStatus.fallback ? 'pill-live' : 'pill-good'}`}>{storageStatus.label}</span>
          <span>{storageStatus.detail}</span>
          {lastSavedAt && <span className="storage-note">last saved {new Date(lastSavedAt).toLocaleTimeString()}</span>}
          {storageMessage && <span className="storage-note">{storageMessage}</span>}
        </div>
        <button className="reset-button" onClick={() => void resetDemo()} disabled={resetting}>
          {resetting ? 'Resetting…' : 'Reset dummy demo'}
        </button>
      </div>

      <main>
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
        {view === 'call' && <LiveCallView farmers={farmers} records={records} onRecord={handleRecord} />}
      </main>

      <nav className="mobile-nav" aria-label="HarvestGate views">
        {navigation.map((item) => (
          <button key={item.id} className={view === item.id ? 'active' : ''} onClick={() => setView(item.id)}>{item.short}</button>
        ))}
      </nav>

      <footer>
        <span>
          HarvestGate Sunday slice · dummy seed only · deterministic 1,000-farmer calendar · simulated accelerated calls ·
          provider audio starts only after Peep · no system-speech fallback in Peep.
        </span>
      </footer>
    </div>
  );
}
