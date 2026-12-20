'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import voiceLines from '@/lib/voice-lines.json';
import audioManifest from '@/public/audio/manifest.json';
import { providerStatus } from '@/lib/voice-providers';
import {
  AgentAudioPlayer,
  GeminiLiveSession,
  LIVE_LANGUAGES,
  MicrophoneCapture,
  SPITCH_ALTERNATE_VOICE,
  SPITCH_DEFAULT_VOICE,
  SPITCH_LANGUAGE,
  YARN_LANGUAGES,
  YARN_VOICES,
  type LiveLanguage,
  type VoiceTokenResponse,
} from '@/lib/voice-live-client';
import type { Farmer, SupplyRecord, VoiceProviderStatus } from '@/lib/types';

type Step = 'intro' | 'quantity' | 'basket' | 'confirm' | 'window' | 'gate' | 'close' | 'done';
type VoiceMode = 'idle' | 'gemini' | 'spitch' | 'yarn' | 'offline';
type SpitchVoice = 'sade' | 'segun';

interface VoiceConfig {
  geminiConfigured: boolean;
  yarnConfigured: boolean;
  spitchConfigured: boolean;
}
type Phase = 'idle' | 'connecting' | 'live' | 'fallback' | 'done';
type MicState = 'idle' | 'connecting' | 'listening' | 'denied' | 'unavailable';
type ConfigState = 'loading' | 'ready' | 'error';

interface TranscriptLine {
  id: string;
  speaker: 'agent' | 'farmer' | 'system';
  local?: string;
  english?: string;
  translation?: string;
}

interface ExtractAnswers {
  crop: string;
  quantityKind: '' | 'tonnes' | 'baskets';
  baskets: number;
  basketKg: number;
  tonnes: number;
  basketConfirmed: boolean;
  windowDay: number;
  gatePreference: string;
}

const DEFAULT_DRAFT = { baskets: 0, basketKg: 0, tonnes: 0, confirmed: false, windowDay: 1, gate: '06:00–09:00' };
const BASKET_DEFAULT_KG = 18;

function localLine(language: LiveLanguage, step: Step) {
  const lines = voiceLines[language] as Record<string, string>;
  if (step === 'intro') return lines.greeting ?? lines.intro;
  return lines[step];
}

function preGeneratedAudio(language: LiveLanguage, step: Step, text: string) {
  if (language !== 'Yoruba') return null;
  const entry = audioManifest.languages.Yoruba?.files.find((file) => file.step === step);
  if (!entry || entry.text !== text) return null;
  return `/audio/yoruba/${entry.file}`;
}

function lineId() {
  if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) return crypto.randomUUID();
  return `line-${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

function hasConfirm(text: string) {
  return /yes|yeah|confirm|approve|agree|correct|bẹẹni|iyo|toh|eya|true/i.test(text);
}

function parseTranscriptLines(lines: TranscriptLine[], farmer: Farmer | null): ExtractAnswers {
  const text = lines
    .filter((line) => line.speaker === 'agent' || line.speaker === 'farmer')
    .map((line) => [line.local, line.english, line.translation].filter(Boolean).join(' '))
    .join('\n');

  const basketMatch = text.match(/(\d+(?:\.\d+)?)\s*(?:basket|baskets|kwanti|nkata|àpò|apò)/i);
  const kgMatch = text.match(/(\d+(?:\.\d+)?)\s*(?:kg|kgs|kilo|kilos|kilogram|kilograms)/i);
  const tonneMatch = text.match(/(\d+(?:\.\d+)?)\s*(?:tonne|tonnes|ton|tons)\b/i);
  const dayMatch = text.match(/(?:day|d\+|ranar|ụbọchị|ọjọ́)\s*([1-9]|1[0-4])|([1-9]|1[0-4])\s*(?:day|days)/i);
  const gateMatch = text.match(/\b(0[6-9]|1[0-6])(?::?[0-5]\d)?(?:\s*(?:am|pm))?\b/i);
  const basketConfirmed = basketMatch !== null && hasConfirm(text);

  const baskets = basketMatch ? Number(basketMatch[1]) : 0;
  const basketKg = basketMatch ? (kgMatch ? Number(kgMatch[1]) : BASKET_DEFAULT_KG) : 0;
  const tonnes = !basketMatch && tonneMatch ? Number(tonneMatch[1]) : 0;
  const fallbackDay = Number.isFinite(farmer?.harvestWindow?.startDay) ? farmer!.harvestWindow.startDay : 1;
  const day = dayMatch ? Number(dayMatch[1] ?? dayMatch[2]) : fallbackDay;

  return {
    crop: 'Tomato',
    quantityKind: basketMatch ? 'baskets' : tonneMatch ? 'tonnes' : '',
    baskets,
    basketKg,
    tonnes,
    basketConfirmed,
    windowDay: day,
    gatePreference: gateMatch ? gateMatch[0] : '06:00–09:00',
  };
}

export default function LiveCallView({
  farmers,
  records,
  onRecord,
}: {
  farmers: Farmer[];
  records: SupplyRecord[];
  onRecord: (record: SupplyRecord) => void;
}) {
  const initialFarmer = farmers.find((farmer) => farmer?.district === 'Kano North') ?? farmers[0];
  const [farmerId, setFarmerId] = useState(initialFarmer?.id ?? '');
  const [spitchVoice, setSpitchVoice] = useState<SpitchVoice>('sade');
  const [language, setLanguage] = useState<LiveLanguage>(() => (initialFarmer?.language as LiveLanguage) ?? 'Yoruba');
  const [step, setStep] = useState<Step>('intro');
  const [phase, setPhase] = useState<Phase>('idle');
  const [voiceMode, setVoiceMode] = useState<VoiceMode>('idle');
  const [transcript, setTranscript] = useState<TranscriptLine[]>([]);
  const [statuses, setStatuses] = useState<VoiceProviderStatus[]>([]);
  const [configState, setConfigState] = useState<ConfigState>('loading');
  const [configError, setConfigError] = useState<string | null>(null);
  const [providerError, setProviderError] = useState<string | null>(null);
  const [micState, setMicState] = useState<MicState>('idle');
  const [micLevel, setMicLevel] = useState(0);
  const [typedReply, setTypedReply] = useState('');
  const [draft, setDraft] = useState(DEFAULT_DRAFT);
  const [extracted, setExtracted] = useState<SupplyRecord | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [extracting, setExtracting] = useState(false);
  const [callLoading, setCallLoading] = useState(false);
  const [extractError, setExtractError] = useState<string | null>(null);
  const [latencyMs, setLatencyMs] = useState<number | null>(null);
  const [latencyMeasurements, setLatencyMeasurements] = useState<number[]>([]);
  const [latencyPending, setLatencyPending] = useState(false);

  const sessionRef = useRef<GeminiLiveSession | null>(null);
  const micRef = useRef<MicrophoneCapture | null>(null);
  const playbackRef = useRef<AgentAudioPlayer | null>(null);
  const transcriptRef = useRef<TranscriptLine[]>([]);
  const lastTranscriptRef = useRef<{ role: 'agent' | 'farmer'; id: string; text: string; at: number } | null>(null);
  const hasFarmerTurnRef = useRef(false);
  const translationTimersRef = useRef(new Map<string, number>());
  const extractionTimerRef = useRef<number | null>(null);
  const lastSpeechEndRef = useRef<number | null>(null);
  const latencyPendingRef = useRef(false);
  const manualDisconnectRef = useRef(false);
  const failureActiveRef = useRef(false);
  const modeRef = useRef<VoiceMode>('idle');
  const geminiFailureRef = useRef<(message: string) => void>(() => undefined);

  const farmer = useMemo(() => farmers.find((item) => item.id === farmerId) ?? farmers[0] ?? null, [farmers, farmerId]);
  const existing = useMemo(() => records.find((record) => record.farmerId === farmerId), [records, farmerId]);
  const selectedFarmer = useMemo(() => (farmer ? { ...farmer, language } : null), [farmer, language]);

  useEffect(() => {
    let cancelled = false;
    setConfigState('loading');
    fetch('/api/voice/config')
      .then(async (response) => {
        if (!response.ok) throw new Error(`config ${response.status}`);
        return (await response.json()) as VoiceConfig;
      })
      .then((config) => {
        if (cancelled) return;
        setStatuses(providerStatus(config));
        setConfigState('ready');
      })
      .catch(() => {
        if (cancelled) return;
        setStatuses(providerStatus({ geminiConfigured: false, yarnConfigured: false, spitchConfigured: false }));
        setConfigState('error');
        setConfigError('Could not load provider configuration. Gemini, Spitch, and YarnGPT are shown as unavailable; offline voice and typed replies still work.');
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (farmer?.language) setLanguage(farmer.language as LiveLanguage);
  }, [farmer]);

  useEffect(() => {
    modeRef.current = voiceMode;
  }, [voiceMode]);

  useEffect(() => () => {
    manualDisconnectRef.current = true;
    sessionRef.current?.disconnect();
    micRef.current?.stop();
    playbackRef.current?.stop();
    translationTimersRef.current.forEach((timer) => window.clearTimeout(timer));
    if (extractionTimerRef.current) window.clearTimeout(extractionTimerRef.current);
  }, []);

  function setTranscriptLines(next: TranscriptLine[]) {
    transcriptRef.current = next;
    setTranscript(next);
  }

  function addTranscript(line: Omit<TranscriptLine, 'id'>) {
    const next: TranscriptLine = { ...line, id: lineId() };
    setTranscriptLines([...transcriptRef.current, next]);
    return next.id;
  }

  function updateTranscript(id: string, patch: Partial<TranscriptLine>) {
    setTranscriptLines(transcriptRef.current.map((line) => (line.id === id ? { ...line, ...patch } : line)));
  }

  function scheduleTranslation(id: string, text: string) {
    const timers = translationTimersRef.current;
    const existingTimer = timers.get(id);
    if (existingTimer) window.clearTimeout(existingTimer);
    const timer = window.setTimeout(() => {
      timers.delete(id);
      void fetch('/api/voice/translate', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ text, language }),
      })
        .then(async (response) => {
          if (!response.ok) throw new Error(`HTTP ${response.status}`);
          const payload = (await response.json()) as { english: string };
          updateTranscript(id, { english: payload.english, translation: `English: ${payload.english}` });
        })
        .catch(() => {
          updateTranscript(id, { english: text, translation: 'English translation unavailable.' });
        });
    }, 600);
    timers.set(id, timer);
  }

  function updateDraftFromAnswers(answers: ExtractAnswers) {
    setDraft({
      baskets: answers.baskets,
      basketKg: answers.basketKg,
      tonnes: answers.quantityKind === 'tonnes' ? answers.tonnes : Number(((answers.baskets * answers.basketKg) / 1000).toFixed(3)),
      confirmed: answers.basketConfirmed,
      windowDay: answers.windowDay,
      gate: answers.gatePreference,
    });
  }

  function markSpeechEnd() {
    if (!lastSpeechEndRef.current) return;
    latencyPendingRef.current = true;
    setLatencyPending(true);
  }

  function markAgentAudio() {
    const speechEnd = lastSpeechEndRef.current;
    if (speechEnd === null) {
      latencyPendingRef.current = false;
      setLatencyPending(false);
      return;
    }
    const elapsed = Math.max(0, Math.round(performance.now() - speechEnd));
    lastSpeechEndRef.current = null;
    latencyPendingRef.current = false;
    setLatencyPending(false);
    setLatencyMs(elapsed);
    setLatencyMeasurements((current) => [...current.slice(-4), elapsed]);
  }

  function handleLiveTranscript(role: 'agent' | 'farmer', text: string) {
    if (!text.trim()) return;
    const now = Date.now();
    const current = lastTranscriptRef.current;
    if (current && current.role === role && now - current.at < 2500) {
      const nextText = text === current.text
        ? text
        : text.startsWith(current.text)
          ? text
          : `${current.text} ${text}`.trim();
      lastTranscriptRef.current = { ...current, text: nextText, at: now };
      updateTranscript(current.id, { local: nextText, translation: 'English: translating…' });
      scheduleTranslation(current.id, nextText);
    } else {
      const id = addTranscript({ speaker: role, local: text.trim(), translation: 'English: translating…' });
      lastTranscriptRef.current = { role, id, text: text.trim(), at: now };
      scheduleTranslation(id, text.trim());
    }
    if (role === 'farmer') {
      hasFarmerTurnRef.current = true;
      const answers = parseTranscriptLines(transcriptRef.current, selectedFarmer);
      updateDraftFromAnswers(answers);
      if (extractionTimerRef.current) window.clearTimeout(extractionTimerRef.current);
      extractionTimerRef.current = window.setTimeout(() => void runExtraction(false), 700);
    }
  }

  async function runExtraction(write: boolean) {
    const lines = transcriptRef.current;
    if (lines.length === 0 || !selectedFarmer) return;
    const answers = parseTranscriptLines(lines, selectedFarmer);
    updateDraftFromAnswers(answers);
    setExtracting(true);
    setExtractError(null);
    try {
      const response = await fetch('/api/extract', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          farmer: selectedFarmer,
          answers,
          existingTonnes: existing?.tonnes,
          existingRecordId: existing?.id,
          transcript: lines
            .filter((line) => line.speaker !== 'system')
            .map((line) => ({ speaker: line.speaker, english: line.english ?? line.local, local: line.local })),
        }),
      });
      if (!response.ok) throw new Error(`API ${response.status}`);
      const record = (await response.json()) as SupplyRecord;
      setExtracted(record);
      if (write && (record.tonnes > 0 || record.status === 'conflict')) onRecord(record);
    } catch (error) {
      const message = error instanceof Error ? error.message : 'unknown error';
      setExtractError(`Extraction failed (${message}). The draft remains local; retry or restart the call.`);
      addTranscript({ speaker: 'system', english: 'Extraction failed. No farmer record was changed.' });
    } finally {
      setExtracting(false);
    }
  }

  function scheduleFinalExtraction() {
    if (!hasFarmerTurnRef.current) return;
    hasFarmerTurnRef.current = false;
    if (extractionTimerRef.current) window.clearTimeout(extractionTimerRef.current);
    extractionTimerRef.current = window.setTimeout(() => void runExtraction(true), 250);
  }

  function providerIsConfigured(id: VoiceProviderStatus['id']) {
    return statuses.some((status) => status.id === id && status.configured);
  }

  function preferredFallbackMode(): VoiceMode {
    if (language === 'Yoruba' && providerIsConfigured('spitch')) return 'spitch';
    if (providerIsConfigured('yarngpt')) return 'yarn';
    return 'offline';
  }

  async function fetchProviderSpeech(provider: 'spitch' | 'yarngpt', text: string) {
    const endpoint = provider === 'spitch' ? '/api/voice/spitch' : '/api/voice/yarn';
    const body = provider === 'spitch'
      ? { text, voice: spitchVoice, language: SPITCH_LANGUAGE, format: 'mp3' }
      : { text, target_language: YARN_LANGUAGES[language], voice: YARN_VOICES[language] };
    const response = await fetch(endpoint, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
    if (!response.ok || !response.body) {
      // Release the small JSON error body without printing provider diagnostics.
      await response.arrayBuffer().catch(() => undefined);
      throw new Error(`HTTP ${response.status}`);
    }
    return response;
  }

  function reportProviderIssue(message: string) {
    setProviderError((current) => {
      if (current?.includes(message)) return current;
      return current ? `${current} ${message}` : message;
    });
  }

  async function speakNetwork(text: string, englishText?: string): Promise<'spitch' | 'yarn' | 'offline'> {
    const attempts: Array<'spitch' | 'yarngpt'> = [];
    if (language === 'Yoruba' && providerIsConfigured('spitch')) attempts.push('spitch');
    if (providerIsConfigured('yarngpt')) attempts.push('yarngpt');
    const failed: string[] = [];

    for (const provider of attempts) {
      try {
        const response = await fetchProviderSpeech(provider, provider === 'yarngpt' ? (englishText ?? text) : text);
        await playbackRef.current?.playResponse(response, markAgentAudio);
        const mode: VoiceMode = provider === 'spitch' ? 'spitch' : 'yarn';
        if (failed.length > 0) {
          const used = provider === 'spitch' ? 'Spitch Yoruba' : 'YarnGPT';
          reportProviderIssue(`${failed.join(' and ')} MP3 failed; ${used} is used instead. No unavailable provider is claimed.`);
        }
        setVoiceMode(mode);
        modeRef.current = mode;
        return mode;
      } catch {
        failed.push(provider === 'spitch' ? 'Spitch Yoruba' : 'YarnGPT');
      }
    }

    if (failed.length > 0) {
      reportProviderIssue(`${failed.join(' and ')} MP3 failed; offline browser voice is used instead. No unavailable provider is claimed.`);
    }
    return 'offline';
  }

  async function playOfflineAudio(url: string) {
    const audio = new Audio(url);
    await audio.play();
    markAgentAudio();
    await new Promise<void>((resolve) => {
      audio.addEventListener('ended', () => resolve(), { once: true });
      audio.addEventListener('error', () => resolve(), { once: true });
    });
  }

  async function speakOffline(text: string, speakingStep: Step) {
    const audioUrl = preGeneratedAudio(language, speakingStep, text);
    if (audioUrl) {
      await playOfflineAudio(audioUrl);
      return;
    }
    throw new Error('No recorded agent voice is available for this line.');
  }

  async function speakAgentStep(speakingStep: Step, englishOverride?: string, useNetwork = false) {
    const local = localLine(language, speakingStep);
    const english = englishOverride ?? local;
    addTranscript({ speaker: 'agent', local, english, translation: `English: ${english}` });
    if (useNetwork || voiceMode !== 'idle') {
      const spokenWith = await speakNetwork(local, english);
      if (spokenWith !== 'offline') return;
    }
    await speakOffline(local, speakingStep);
  }

  async function playBackchannel() {
    const backchannel = (voiceLines[language] as Record<string, string>).backchannel;
    addTranscript({ speaker: 'agent', local: backchannel, english: 'Okay, I am listening.', translation: 'English: Okay, I am listening.' });
    const spokenWith = await speakNetwork(backchannel, 'Okay, I am listening.');
    if (spokenWith !== 'offline') return;
    await speakOffline(backchannel, 'done');
  }

  function stopMic() {
    micRef.current?.stop();
    micRef.current = null;
    setMicState('idle');
  }

  function resetCall() {
    manualDisconnectRef.current = true;
    sessionRef.current?.disconnect();
    sessionRef.current = null;
    stopMic();
    playbackRef.current?.stop();
    playbackRef.current = null;
    failureActiveRef.current = false;
    hasFarmerTurnRef.current = false;
    lastTranscriptRef.current = null;
    lastSpeechEndRef.current = null;
    latencyPendingRef.current = false;
    translationTimersRef.current.forEach((timer) => window.clearTimeout(timer));
    translationTimersRef.current.clear();
    if (extractionTimerRef.current) window.clearTimeout(extractionTimerRef.current);
    setPhase('idle');
    setVoiceMode('idle');
    setStep('intro');
    setTranscriptLines([]);
    setDraft({ ...DEFAULT_DRAFT, windowDay: farmer?.harvestWindow?.startDay ?? 1 });
    setExtracted(null);
    setProviderError(null);
    setExtractError(null);
    setLatencyMs(null);
    setLatencyMeasurements([]);
    setLatencyPending(false);
    setSubmitting(false);
    setExtracting(false);
    setCallLoading(false);
  }

  async function connectGemini() {
    if (!farmer) throw new Error('No farmer selected.');
    setMicState('connecting');
    setProviderError(null);
    const tokenResponse = await fetch('/api/voice/token', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ farmerName: farmer.name, language, clusterName: farmer.clusterName }),
    });
    if (!tokenResponse.ok) {
      const payload = await tokenResponse.json().catch(() => ({ error: `HTTP ${tokenResponse.status}` }));
      throw new Error(typeof payload.error === 'string' ? payload.error : `Gemini token request failed (HTTP ${tokenResponse.status}).`);
    }
    const token = (await tokenResponse.json()) as VoiceTokenResponse;

    const session = new GeminiLiveSession({
      onOpen: () => addTranscript({ speaker: 'system', english: 'Gemini Live WebSocket opened with a one-use server-minted token.' }),
      onSetupComplete: () => addTranscript({ speaker: 'system', english: `Gemini Live ready · ${language} · 16kHz in / 24kHz out.` }),
      onAgentAudio: (chunk) => playbackRef.current?.playPcm24k(chunk, markAgentAudio),
      onTranscript: (role, text) => handleLiveTranscript(role, text),
      onInterrupted: () => playbackRef.current?.interrupt(),
      onTurnComplete: scheduleFinalExtraction,
      onError: (message) => geminiFailureRef.current(message),
      onClose: () => {
        if (!manualDisconnectRef.current && modeRef.current === 'gemini') {
          geminiFailureRef.current('Gemini Live closed unexpectedly.');
        }
      },
    });
    sessionRef.current = session;
    await session.connect(token);

    const mic = new MicrophoneCapture();
    try {
      await mic.start(
        (chunk, rms) => { sessionRef.current?.sendAudio(chunk); setMicLevel(Math.min(100, Math.round(rms * 400))); if (rms > 0.008) { lastSpeechEndRef.current = performance.now(); latencyPendingRef.current = true; setLatencyPending(true); } },
        markSpeechEnd,
      );
      micRef.current = mic;
      setMicState('listening');
    } catch (error) {
      mic.stop();
      const denied = error instanceof DOMException && (error.name === 'NotAllowedError' || error.name === 'SecurityError');
      setMicState(denied ? 'denied' : 'unavailable');
      throw new Error(denied ? 'Microphone permission was denied. Typed farmer replies remain available.' : 'Microphone capture is unavailable in this browser. Typed replies remain available.');
    }

    setVoiceMode('gemini');
    modeRef.current = 'gemini';
    setPhase('live');
  }

  async function startFallbackConversation(reason: string) {
    if (failureActiveRef.current) return;
    failureActiveRef.current = true;
    manualDisconnectRef.current = true;
    sessionRef.current?.disconnect();
    sessionRef.current = null;
    stopMic();
    setProviderError(reason);
    const fallbackMode = preferredFallbackMode();
    setVoiceMode(fallbackMode);
    modeRef.current = fallbackMode;
    setPhase('fallback');
    setStep('quantity');
    addTranscript({ speaker: 'system', english: reason });
    await playBackchannel();
    await speakAgentStep('quantity');
  }

  useEffect(() => {
    geminiFailureRef.current = (message: string) => {
      void startFallbackConversation(message);
    };
  });

  async function startCall() {
    if (!farmer) return;
    resetCall();
    setPhase('connecting');
    setCallLoading(true);
    setDraft({ ...DEFAULT_DRAFT, windowDay: farmer?.harvestWindow?.startDay ?? 1 });
    playbackRef.current = new AgentAudioPlayer();
    playbackRef.current.start();
    setMicState('connecting');
    try {
      const permissionStream = await navigator.mediaDevices.getUserMedia({ audio: true });
      permissionStream.getTracks().forEach((track) => track.stop());
    } catch {
      setMicState('denied');
    }
    addTranscript({ speaker: 'system', english: 'Warming a live voice session. Farmer data and provider keys stay server-side; only an ephemeral token reaches the browser.' });

    const greeting = speakAgentStep(
      'intro',
      `Hello ${farmer.name}. Can we talk about your tomato harvest for the paste plant?`,
      true,
    )
      .catch(() => setProviderError('The warm greeting could not play. The transcript and typed replies remain available.'));

    const gemini = connectGemini().then(() => 'ready' as const).catch((error: unknown) => {
      const message = error instanceof Error ? error.message : 'Gemini Live failed before setup completed.';
      return { error: message } as const;
    });

    await greeting;
    const result = await gemini;
    if (result === 'ready') {
      sessionRef.current?.beginAgentTurn();
    } else {
      await startFallbackConversation(result.error);
    }
    setCallLoading(false);
  }

  async function sendTypedReply(text: string) {
    const trimmed = text.trim();
    if (!trimmed) return;
    setTypedReply('');
    markSpeechEnd();
    const id = addTranscript({
      speaker: 'farmer',
      local: trimmed,
      english: trimmed,
      translation: language === 'Pidgin' ? 'English: same Pidgin reply' : `English: ${trimmed}`,
    });
    void id;
    hasFarmerTurnRef.current = true;
    const lines = transcriptRef.current;
    const answers = parseTranscriptLines(lines, selectedFarmer);
    updateDraftFromAnswers(answers);

    if (voiceMode === 'gemini') {
      sessionRef.current?.sendText(trimmed);
      return;
    }

    const number = Number(trimmed.replace(/[^0-9.]/g, ''));
    if (step === 'intro' || step === 'quantity') {
      if (/basket|kwanti|nkata|àpò|apò/i.test(trimmed)) {
        setStep('basket');
        await speakAgentStep('basket');
      } else if (Number.isFinite(number) && number > 0) {
        setStep('window');
        await speakAgentStep('window');
      } else {
        setStep('quantity');
        await speakAgentStep('quantity');
      }
    } else if (step === 'basket') {
      setStep('confirm');
      await speakAgentStep('confirm', `That converts to ${((answers.baskets || 0) * (answers.basketKg || BASKET_DEFAULT_KG) / 1000).toFixed(3)} tonnes. Do you confirm this quantity?`);
    } else if (step === 'confirm') {
      if (hasConfirm(trimmed)) {
        setDraft((current) => ({ ...current, confirmed: true }));
        setStep('window');
        await speakAgentStep('window');
      } else {
        setStep('quantity');
        await speakAgentStep('quantity');
      }
    } else if (step === 'window') {
      setStep('gate');
      await speakAgentStep('gate');
    } else if (step === 'gate') {
      await speakAgentStep('close', 'Thank you for your time. I will record the read-back after this call closes.');
      setStep('done');
      setPhase('done');
      await runExtraction(true);
    }
  }

  const quickReplies = voiceMode === 'gemini'
    ? ['24 baskets', 'One basket is 18kg', '2.4 tonnes', 'Day 2', 'Yes, confirm']
    : step === 'intro'
      ? ['Yes, go ahead']
      : step === 'quantity'
        ? ['24 baskets', '2.4 tonnes']
        : step === 'basket'
          ? ['18 kg', '12 kg']
          : step === 'confirm'
            ? ['Yes, confirm', 'No, let me give tonnes']
            : step === 'window'
              ? ['Day 1', 'Day 2']
              : step === 'gate'
                ? ['06:00–09:00', '12:00–16:00']
                : [];

  const modeLabel = phase === 'idle'
    ? 'not connected'
    : phase === 'connecting'
      ? 'warming live session'
      : voiceMode === 'gemini'
        ? 'Gemini Live'
        : voiceMode === 'spitch'
          ? 'Spitch + typed reply'
          : voiceMode === 'yarn'
            ? 'YarnGPT + typed reply'
            : 'offline + typed reply';

  const fallbackNotice = configState === 'loading'
    ? 'Checking voice provider status…'
    : configState === 'error'
      ? configError ?? 'Provider configuration could not be loaded. Offline/typed fallback remains available.'
      : voiceMode === 'gemini'
        ? 'Gemini Live is primary: 16kHz mic PCM streams up continuously, agent audio plays at 24kHz, and transcripts/translations update live. Typed replies remain available.'
        : voiceMode === 'spitch'
          ? 'Gemini Live is unavailable, so Spitch speaks respectful Yoruba agent lines with Sade or Segun. Farmer input is typed in this fallback; if Spitch fails, YarnGPT then offline voice are used.'
          : voiceMode === 'yarn'
            ? 'Gemini Live is unavailable, so YarnGPT speaks the agent in the selected Nigerian language. Farmer input is typed in this fallback; this is disclosed rather than claimed as live STT.'
            : 'Offline/browser speech speaks the agent and farmer replies are typed. No live provider connection is claimed.';

  if (!farmer) {
    return (
      <section className="stack">
        <div className="card">
          <div className="card-head"><span>Live call window</span><span className="pill">No farmer selected</span></div>
          <p className="empty">No farmer rows are available. Add or restore a row in the Farmer sheet, then return here.</p>
        </div>
      </section>
    );
  }

  return (
    <section className="stack">
      <div className="call-grid">
        <article className="card call-window">
          <div className="card-head">
            <span>Live call window</span>
            <span className={`pill ${phase === 'live' ? 'pill-good' : phase === 'connecting' ? 'pill-live' : phase === 'idle' ? '' : 'pill-alert'}`}>
              {modeLabel}
            </span>
          </div>

          <div className="call-fields">
            <label className="field">
              <span>Farmer</span>
              <select value={farmerId} onChange={(event) => { setFarmerId(event.target.value); resetCall(); }}>
                {farmers.map((item) => (
                  <option key={item.id} value={item.id}>{item.id} · {item.name} · {item.language}</option>
                ))}
              </select>
            </label>
            <label className="field">
              <span>Call language</span>
              <select value={language} onChange={(event) => { setLanguage(event.target.value as LiveLanguage); resetCall(); }}>
                {LIVE_LANGUAGES.map((item) => <option key={item} value={item}>{item}</option>)}
              </select>
            </label>
            {language === 'Yoruba' && (
              <label className="field">
                <span>Spitch Yoruba voice</span>
                <select value={spitchVoice} onChange={(event) => setSpitchVoice(event.target.value as SpitchVoice)}>
                  <option value={SPITCH_DEFAULT_VOICE}>Sade (default)</option>
                  <option value={SPITCH_ALTERNATE_VOICE}>Segun (alternate)</option>
                </select>
              </label>
            )}
          </div>

          <div className="call-controls">
            <span className={`mic-state ${micState === 'listening' ? 'active' : micState === 'denied' ? 'denied' : ''}`}>
              {micState === 'listening' ? 'Mic live · 16kHz' : micState === 'connecting' ? 'Mic connecting' : micState === 'denied' ? 'Mic denied' : micState === 'unavailable' ? 'Mic unavailable' : 'Mic off'}
            </span>
            <button className="button primary" onClick={() => void startCall()} disabled={callLoading || submitting}>
              {callLoading ? 'Connecting…' : phase === 'idle' ? 'Start live call' : 'Restart call'}
            </button>
          </div>

          {micState === 'listening' ? (
            <div aria-label="Microphone level" style={{ height: 8, borderRadius: 999, background: '#e3ead9', overflow: 'hidden' }}>
              <div style={{ height: '100%', width: `${micLevel}%`, background: '#1d6b3c', transition: 'width 100ms' }} />
            </div>
          ) : null}

          {providerError ? (
            <div className="state-box state-error" role="alert">
              <strong>Voice state</strong>
              <p>{providerError}</p>
            </div>
          ) : (
            <p className="mic-note">
              {micState === 'denied'
                ? 'Microphone permission is denied. The call can continue with typed farmer replies; no live STT is claimed.'
                : micState === 'listening'
                  ? 'Microphone PCM is streaming continuously. Gemini’s automatic activity detection and a 500ms local silence check mark speech end.'
                  : 'Start the call to open the microphone. Typed replies are always available and are never labelled as spoken farmer audio.'}
            </p>
          )}

          <div className="latency-card" aria-live="polite">
            <div>
              <span>Turn latency</span>
              <strong>{latencyPending ? 'measuring…' : latencyMs === null ? 'not measured' : `${latencyMs}ms`}</strong>
            </div>
            <p>
              Measured from local farmer-speech end (about 500ms silence) to the first scheduled agent audio sample.
              {latencyMeasurements.length > 1 ? ` Recent turns: ${latencyMeasurements.join(', ')}ms.` : ' No averages are invented before a complete turn.'}
            </p>
          </div>

          <div className="transcript" aria-live="polite">
            {transcript.length === 0 && callLoading && (
              <div className="state-box state-loading" role="status">
                <span className="skeleton-line" />
                <span className="skeleton-line short" />
                <p>Warming Gemini and playing the greeting…</p>
              </div>
            )}
            {transcript.length === 0 && !callLoading && (
              <p className="empty">No transcript yet. Start the call; local speech and English translation appear on both sides.</p>
            )}
            {transcript.map((line) => (
              <div key={line.id} className={`bubble ${line.speaker}`}>
                <span className="speaker">{line.speaker === 'agent' ? 'Agent' : line.speaker === 'farmer' ? 'Farmer' : 'System'}</span>
                {line.local && <p className="local">{line.local}</p>}
                <p>{line.english ?? line.local}</p>
                {line.translation && <p className="translation">{line.translation}</p>}
              </div>
            ))}
          </div>

          {quickReplies.length > 0 && phase !== 'done' && (
            <div className="quick-replies">
              {quickReplies.map((reply) => (
                <button key={reply} onClick={() => void sendTypedReply(reply)}>{reply}</button>
              ))}
            </div>
          )}
          {phase !== 'idle' && phase !== 'done' && (
            <form className="reply-form" onSubmit={(event) => { event.preventDefault(); void sendTypedReply(typedReply); }}>
              <input value={typedReply} onChange={(event) => setTypedReply(event.target.value)} placeholder="Typed farmer reply (always available)" />
              <button className="button primary" type="submit">Send</button>
            </form>
          )}
        </article>

        <div className="call-side">
          <article className="card">
            <div className="card-head">
              <span>Extraction forming</span>
              <span className="muted">{extracting ? 'extracting…' : submitting ? 'writing…' : extracted ? 'record available' : 'live draft'}</span>
            </div>

            {extracting && (
              <div className="state-box state-loading" role="status">
                <span className="skeleton-line" />
                <span className="skeleton-line short" />
                <p>Transcript is being structured through /api/extract…</p>
              </div>
            )}
            {extractError && (
              <div className="state-box state-error" role="alert">
                <strong>Extraction error</strong>
                <p>{extractError}</p>
                <button onClick={() => void runExtraction(true)}>Retry extraction</button>
              </div>
            )}
            {phase === 'idle' && !extracted && !extracting && (
              <p className="empty">No extraction yet. Quantity, basket weight, confirmation, day, cluster, and gate preference form as the transcript updates.</p>
            )}

            <dl className="extraction">
              <div><dt>Farmer</dt><dd>{farmer.id}</dd></div>
              <div><dt>Language</dt><dd>{language}</dd></div>
              <div><dt>Crop</dt><dd>Tomato</dd></div>
              <div><dt>Quantity</dt><dd>{draft.baskets > 0 ? `${draft.baskets} baskets` : draft.tonnes > 0 ? `${draft.tonnes.toFixed(2)}t` : 'pending'}</dd></div>
              <div><dt>Basket weight</dt><dd>{draft.baskets > 0 ? (draft.basketKg ? `${draft.basketKg}kg` : 'clarifying') : 'n/a'}</dd></div>
              <div><dt>Confirmed</dt><dd>{draft.confirmed ? 'yes' : draft.baskets > 0 ? 'pending' : 'n/a'}</dd></div>
              <div><dt>Window</dt><dd>D+{draft.windowDay}</dd></div>
              <div><dt>Gate</dt><dd>{draft.gate}</dd></div>
              <div><dt>Cluster</dt><dd>{farmer.clusterName}</dd></div>
            </dl>
            {extracted && (
              <div className="extraction-result">
                <span className={`pill ${extracted.status === 'confirmed' ? 'pill-good' : 'pill-alert'}`}>{extracted.status}</span>
                <strong>{extracted.tonnes.toFixed(2)}t</strong>
                <span>confidence {(extracted.confidence * 100).toFixed(0)}% · {extracted.extractionMode}</span>
              </div>
            )}
          </article>

          <article className="card provider-card">
            <div className="card-head">
              <span>Voice provider</span>
              <span className="muted">{configState === 'loading' ? 'checking…' : configState === 'error' ? 'config error' : 'live-capable'}</span>
            </div>
            {configState === 'loading' && (
              <div className="state-box state-loading" role="status">
                <span className="skeleton-line" />
                <span className="skeleton-line short" />
                <p>Checking server-side provider configuration…</p>
              </div>
            )}
            {configState === 'error' && (
              <div className="state-box state-error" role="alert">
                <strong>Provider config unavailable</strong>
                <p>{configError}</p>
              </div>
            )}
            <ul className="providers">
              {statuses.map((status) => (
                <li key={status.id}>
                  <div>
                    <strong>{status.label}</strong>
                    <span>{status.detail}</span>
                  </div>
                  <span className={`pill ${status.configured && status.integrated ? 'pill-good' : status.configured ? 'pill-alert' : ''}`}>
                    {status.configured ? (status.integrated ? 'ready' : 'stub') : 'no key'}
                  </span>
                </li>
              ))}
            </ul>
            <div className="provider-notice" aria-live="polite">
              <span className={`pill ${voiceMode === 'gemini' ? 'pill-good' : 'pill-alert'}`}>{voiceMode === 'gemini' ? 'live primary' : 'fallback'}</span>
              <p>{fallbackNotice}</p>
            </div>
            <p className="helper">
              Keys are read only in server routes. Gemini returns a one-use token to the browser; Spitch and YarnGPT audio are proxied server-side. Keys are never printed, stored in the bundle, or committed.
            </p>
          </article>
        </div>
      </div>
    </section>
  );
}
