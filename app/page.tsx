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
import {
  WEEK_DURATION_MS,
  advanceContinuousState,
  buildOperations,
  campaignEndSim,
  createFreshState,
  normalizeSettings,
  planCampaign,
  seedExceptions,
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
  PersistedState,
  PlantSettings,
  RewardReceipt,
  SheetFarmer,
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

export default function Page() {
  const [view, setView] = useState<View>('home');
  const [workspace, setWorkspace] = useState<PersistedState>(() => createFreshState());
  const [peepCallId, setPeepCallId] = useState<string | null>(null);
  const [hydrated, setHydrated] = useState(false);
  const [storageStatus, setStorageStatus] = useState<StorageStatus>(() => configuredStorageStatus());
  const [storageMessage, setStorageMessage] = useState<string | null>(null);
  const [lastSavedAt, setLastSavedAt] = useState<number | null>(null);
  const [resetting, setResetting] = useState(false);
  const [visitorId, setVisitorId] = useState('');

  const latestSnapshotRef = useRef<PersistedState | null>(null);
  const saveTimerRef = useRef<number | null>(null);
  const saveAbortRef = useRef<AbortController | null>(null);
  const autoStartRef = useRef(false);

  const settings = workspace.settings;
  const farmers = workspace.farmers;
  const records = workspace.records;
  const rewards = workspace.rewards;
  const exceptions = workspace.exceptions;
  const calls = workspace.calls;
  const simTime = workspace.simTime;
  const running = workspace.running;
  const paused = workspace.paused;
  const campaignWeekOffset = workspace.campaignWeekOffset ?? 0;
  const weekStartedAt = workspace.weekStartedAt ?? workspace.savedAt;
  const backgroundCalls = workspace.backgroundCalls ?? [];
  const backgroundRecords = workspace.backgroundRecords ?? [];
  const backgroundExceptions = workspace.backgroundExceptions ?? [];
  const backgroundSimTime = workspace.backgroundSimTime ?? 0;
  const backgroundPrepared = workspace.backgroundPrepared ?? false;
  const history = workspace.history ?? [];

  useEffect(() => {
    let cancelled = false;
    void loadPersistedState().then(({ state, status }) => {
      if (cancelled) return;
      setStorageStatus(status);
      setVisitorId(getVisitorId());
      const now = Date.now();
      if (state) {
        const resumed = advanceContinuousState(state, now);
        setWorkspace(resumed);
        setLastSavedAt(state.savedAt);
        setStorageMessage(
          resumed.running
            ? 'Your workspace restored; the current campaign resumed mid-work.'
            : 'Your workspace restored; the current verdict stayed locked and the next-week queue resumed.',
        );
      } else {
        setWorkspace(createFreshState(now));
        setStorageMessage('Welcome. Your seeded plant workspace is ready; agents are mid-campaign.');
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
  const backgroundVerdict = useMemo(() => settingsVerdict(backgroundRecords, settings), [backgroundRecords, settings]);
  const districts = useMemo(() => settingsDistrictRows(records, settings), [records, settings]);
  const truckloads = useMemo(() => buildOperations(records, settings), [records, settings]);

  const currentEnd = campaignEndSim(calls);
  const currentRunning = !paused && running && simTime < currentEnd;
  const backgroundEnd = campaignEndSim(backgroundCalls);
  const backgroundRunning = !paused && !currentRunning && backgroundPrepared && backgroundSimTime < backgroundEnd;
  const needsBackground = !paused && !currentRunning && !backgroundPrepared;
  const active = currentRunning || backgroundRunning || needsBackground;
  const nextBoundaryAt = weekStartedAt + WEEK_DURATION_MS;

  // Fallback auto-start for a restored workspace that has no campaign calls yet.
  useEffect(() => {
    if (!hydrated || paused || calls.length > 0 || !verdict.autoTrigger || autoStartRef.current) return;
    autoStartRef.current = true;
    setWorkspace((prev) => {
      if (prev.calls.length > 0) return prev;
      const planned = planCampaign(prev.farmers, prev.records, prev.settings);
      if (planned.calls.length === 0) return prev;
      return {
        ...prev,
        calls: planned.calls,
        simTime: 0,
        running: true,
        processedCallIds: prev.processedCallIds,
        exceptions: seedExceptions(prev.records, prev.farmers),
        savedAt: Date.now(),
      };
    });
  }, [hydrated, paused, calls.length, verdict.autoTrigger]);

  // Fast clock for the current campaign (5x) and the next-week background queue (1x).
  useEffect(() => {
    if (!hydrated || !active) return;
    const tick = () => {
      setWorkspace((prev) => advanceContinuousState(prev, Date.now()));
    };
    tick();
    const interval = window.setInterval(tick, 100);
    return () => window.clearInterval(interval);
  }, [hydrated, active]);

  // Slow boundary timer: even when both queues are idle, transition exactly at the 7-day boundary.
  useEffect(() => {
    if (!hydrated || paused) return;
    const delay = nextBoundaryAt - Date.now();
    if (delay > 2_147_000_000) return;
    const timer = window.setTimeout(() => {
      setWorkspace((prev) => advanceContinuousState(prev, Date.now()));
    }, Math.max(0, delay) + 250);
    return () => window.clearTimeout(timer);
  }, [hydrated, paused, nextBoundaryAt]);

  useEffect(() => {
    latestSnapshotRef.current = { ...workspace, visitorId: visitorId || workspace.visitorId };
  }, [workspace, visitorId]);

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
  }, [hydrated, workspace]);

  const saveSettings = useCallback((next: PlantSettings) => {
    const normalized = normalizeSettings(next);
    setWorkspace((prev) => ({ ...prev, settings: normalized, savedAt: Date.now() }));
    setStorageMessage('Settings saved.');
  }, []);

  const saveFarmer = useCallback((next: SheetFarmer) => {
    setWorkspace((prev) => ({
      ...prev,
      farmers: prev.farmers.map((farmer) => (farmer.id === next.id ? next : farmer)),
      savedAt: Date.now(),
    }));
    setStorageMessage('Farmer row saved.');
  }, []);

  const addFarmer = useCallback((next: SheetFarmer) => {
    setWorkspace((prev) => ({ ...prev, farmers: [next, ...prev.farmers], savedAt: Date.now() }));
    setStorageMessage('Farmer row added.');
  }, []);

  const resolveException = useCallback((id: string, decision: 'approved' | 'dismissed') => {
    setWorkspace((prev) => {
      const task = prev.exceptions.find((item) => item.id === id);
      if (!task || task.status !== 'pending') return prev;
      const resolvedAt = Date.now();
      const farmer = prev.farmers.find((item) => item.id === task.farmerId);
      const harvestDay = task.harvestDay ?? farmer?.harvestWindow.startDay ?? 1;
      let nextRecords = prev.records;
      let nextRewards = prev.rewards;
      let decisionText: string;

      if (decision === 'dismissed') {
        nextRecords = prev.records.map((record) =>
          record.farmerId === task.farmerId && !['confirmed', 'partial'].includes(record.status)
            ? { ...record, countsTowardVerdict: false, notes: [...record.notes, 'Human dismissed the exception; no tonnes confirmed.'] }
            : record,
        );
        decisionText = 'Human dismissed; tonnes stay out of the verdict.';
      } else if (farmer && task.type !== 'unreachable') {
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
          priceAgreedPerTonne: task.priceAskedPerTonne ?? prev.settings.maxHaggleCeilingPerTonne,
          createdAt: resolvedAt,
        };
        nextRecords = [approved, ...prev.records.filter((record) => record.farmerId !== farmer.id)];
        if ((task.type === 'price-reward' || task.type === 'side-selling') && task.rewardAmount) {
          const receipt: RewardReceipt = {
            id: `MOMO-${task.id}`,
            farmerId: task.farmerId,
            farmerName: task.farmerName,
            amountNaira: task.rewardAmount,
            reason: `${task.type.replace('-', ' ')} approval`,
            issuedAt: resolvedAt,
            state: 'settled',
          };
          nextRewards = [receipt, ...prev.rewards.filter((item) => item.id !== receipt.id)];
        }
        decisionText = `Human approved; ${task.tonnesAtStake.toFixed(2)}t confirmed.`;
      } else {
        nextRecords = prev.records.map((record) =>
          record.farmerId === task.farmerId
            ? { ...record, status: 'callback', countsTowardVerdict: false, notes: [...record.notes, 'Human approved aggregator follow-up; still not confirmed.'] }
            : record,
        );
        decisionText = 'Human approved; aggregator follow-up queued.';
      }

      return {
        ...prev,
        records: nextRecords,
        rewards: nextRewards,
        exceptions: prev.exceptions.map((item) => item.id === id
          ? { ...item, status: decision, decision: decisionText, resolvedAt }
          : item),
        savedAt: resolvedAt,
      };
    });
  }, []);

  const togglePause = useCallback(() => {
    setWorkspace((prev) => ({ ...prev, paused: !prev.paused, savedAt: Date.now() }));
  }, []);

  const resetWorkspace = useCallback(async () => {
    setResetting(true);
    setStorageMessage('Resetting workspace…');
    const status = await clearPersistedState();
    setStorageStatus(status);
    autoStartRef.current = false;
    setWorkspace(createFreshState(Date.now()));
    setPeepCallId(null);
    setLastSavedAt(null);
    setResetting(false);
    setStorageMessage('Workspace reset; campaign resumed mid-work.');
  }, []);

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

  const daysUntilBoundary = hydrated
    ? Math.max(0, Math.ceil((nextBoundaryAt - Date.now()) / 86_400_000))
    : null;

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
              backgroundVerdict={backgroundVerdict}
              backgroundCalls={backgroundCalls}
              backgroundSimTime={backgroundSimTime}
              backgroundExceptions={backgroundExceptions}
              backgroundPrepared={backgroundPrepared}
              backgroundRunning={backgroundRunning}
              history={history}
              daysUntilBoundary={daysUntilBoundary}
              weekStartedAt={weekStartedAt}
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
              onTogglePause={togglePause}
              onPeep={setPeepCallId}
              onClosePeep={() => setPeepCallId(null)}
              backgroundCalls={backgroundCalls}
              backgroundSimTime={backgroundSimTime}
              backgroundPrepared={backgroundPrepared}
              backgroundRunning={backgroundRunning}
              campaignWeekOffset={campaignWeekOffset}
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
          HarvestGate · 1,000-farmer harvest calendar · continuous campaign timeline ·
          provider audio starts only after Peep · no system-speech fallback in Peep.
        </span>
      </footer>
    </div>
  );
}
