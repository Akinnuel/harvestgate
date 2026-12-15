'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import voiceLines from '@/lib/voice-lines.json';
import { OfflineVoiceAdapter, providerStatus, type VoiceSession } from '@/lib/voice-providers';
import type { Farmer, SupplyRecord, VoiceProviderStatus } from '@/lib/types';

type Step = 'idle' | 'intro' | 'quantity' | 'basket' | 'confirm' | 'window' | 'gate' | 'done';
type MicState = 'idle' | 'connecting' | 'listening' | 'unavailable';

interface TranscriptLine {
  speaker: 'agent' | 'farmer' | 'system';
  english: string;
  local?: string;
  translation?: string;
}

interface BrowserSpeechRecognition {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  start(): void;
  stop(): void;
  onresult: ((event: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
  onerror: (() => void) | null;
}

function localLine(language: Farmer['language'], step: Exclude<Step, 'idle' | 'done'>) {
  return voiceLines[language][step === 'intro' ? 'intro' : step === 'quantity' ? 'quantity' : step === 'basket' ? 'basket' : step === 'confirm' ? 'confirm' : step === 'window' ? 'window' : 'gate'];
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
  const [farmerId, setFarmerId] = useState(farmers.find((farmer) => farmer.district === 'Kano North')?.id ?? farmers[0].id);
  const [step, setStep] = useState<Step>('idle');
  const [transcript, setTranscript] = useState<TranscriptLine[]>([]);
  const [statuses, setStatuses] = useState<VoiceProviderStatus[]>([]);
  const [micState, setMicState] = useState<MicState>('idle');
  const [typedReply, setTypedReply] = useState('');
  const [draft, setDraft] = useState({ baskets: 0, basketKg: 0, tonnes: 0, confirmed: false, windowDay: 1, gate: '06:00–09:00' });
  const [extracted, setExtracted] = useState<SupplyRecord | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const sessionRef = useRef<VoiceSession | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const recognitionRef = useRef<BrowserSpeechRecognition | null>(null);
  const farmer = useMemo(() => farmers.find((item) => item.id === farmerId)!, [farmers, farmerId]);
  const existing = useMemo(() => records.find((record) => record.farmerId === farmerId), [records, farmerId]);

  useEffect(() => {
    fetch('/api/voice/config')
      .then((response) => response.json())
      .then((config: { geminiConfigured: boolean; yarnConfigured: boolean }) => setStatuses(providerStatus(config)))
      .catch(() => setStatuses(providerStatus({ geminiConfigured: false, yarnConfigured: false })));
  }, []);

  useEffect(() => {
    sessionRef.current = new OfflineVoiceAdapter();
    return () => {
      sessionRef.current?.disconnect();
      streamRef.current?.getTracks().forEach((track) => track.stop());
      recognitionRef.current?.stop();
    };
  }, []);

  async function speakAgent(english: string, local: string, nextStep: Exclude<Step, 'idle' | 'done'>) {
    setTranscript((current) => [...current, { speaker: 'agent', english, local, translation: `English: ${english}` }]);
    await sessionRef.current?.speak(local, nextStep, farmer.language);
  }

  function resetCall() {
    sessionRef.current?.disconnect();
    setStep('idle');
    setTranscript([]);
    setExtracted(null);
    setDraft({ baskets: 0, basketKg: 0, tonnes: 0, confirmed: false, windowDay: farmer.harvestWindow.startDay, gate: '06:00–09:00' });
  }

  async function startCall() {
    resetCall();
    setStep('intro');
    await speakAgent(
      `Hello ${farmer.dummyName.replace(' (dummy)', '')}. Can we talk about your tomato harvest for the paste plant?`,
      localLine(farmer.language, 'intro'),
      'intro',
    );
  }

  async function toggleMic() {
    if (micState === 'listening') {
      recognitionRef.current?.stop();
      streamRef.current?.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
      setMicState('idle');
      return;
    }
    setMicState('connecting');
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      streamRef.current = stream;
      const Recognition = (window as unknown as { SpeechRecognition?: new () => BrowserSpeechRecognition; webkitSpeechRecognition?: new () => BrowserSpeechRecognition }).SpeechRecognition
        ?? (window as unknown as { webkitSpeechRecognition?: new () => BrowserSpeechRecognition }).webkitSpeechRecognition;
      if (Recognition) {
        const recognition = new Recognition();
        recognition.lang = farmer.language === 'Yoruba' ? 'yo-NG' : farmer.language === 'Hausa' ? 'ha-NG' : farmer.language === 'Igbo' ? 'ig-NG' : 'pcm-NG';
        recognition.continuous = true;
        recognition.interimResults = true;
        recognition.onresult = (event) => {
          const last = event.results[event.results.length - 1];
          const text = last?.[0]?.transcript?.trim();
          if (text) setTypedReply(text);
        };
        recognition.onerror = () => setMicState('unavailable');
        recognition.start();
        recognitionRef.current = recognition;
        setMicState('listening');
      } else {
        setMicState('unavailable');
      }
    } catch {
      setMicState('unavailable');
    }
  }

  function farmerReply(text: string) {
    setTranscript((current) => [...current, { speaker: 'farmer', english: text }]);
  }

  async function sendReply(text: string) {
    if (!text.trim()) return;
    farmerReply(text.trim());
    setTypedReply('');
    const value = Number(text.replace(/[^0-9.]/g, ''));

    if (step === 'intro') {
      setStep('quantity');
      await speakAgent('How much tomato do you expect? Please answer in tonnes or baskets.', localLine(farmer.language, 'quantity'), 'quantity');
    } else if (step === 'quantity') {
      if (/basket/i.test(text)) {
        setDraft((current) => ({ ...current, baskets: value }));
        setStep('basket');
        await speakAgent('Before I convert, about how many kilograms is one filled basket?', localLine(farmer.language, 'basket'), 'basket');
      } else if (Number.isFinite(value) && value > 0) {
        setDraft((current) => ({ ...current, tonnes: value }));
        setStep('window');
        await speakAgent('Which day can the truck collect from your cluster?', localLine(farmer.language, 'window'), 'window');
      } else {
        setStep('window');
        await speakAgent('I could not confidently parse that. Which day can the truck collect?', localLine(farmer.language, 'window'), 'window');
      }
    } else if (step === 'basket') {
      setDraft((current) => ({ ...current, basketKg: value }));
      const converted = (value * draft.baskets) / 1000;
      setStep('confirm');
      await speakAgent(`That converts to ${converted.toFixed(3)} tonnes. Do you confirm this quantity for the factory record?`, localLine(farmer.language, 'confirm'), 'confirm');
    } else if (step === 'confirm') {
      if (/yes|confirm|approve/i.test(text)) {
        const tonnes = Number(((draft.baskets * draft.basketKg) / 1000).toFixed(3));
        setDraft((current) => ({ ...current, tonnes, confirmed: true }));
        setStep('window');
        await speakAgent('Thank you. Which day can the truck collect from your cluster?', localLine(farmer.language, 'window'), 'window');
      } else {
        setStep('quantity');
        await speakAgent('Please say the quantity directly in tonnes.', localLine(farmer.language, 'quantity'), 'quantity');
      }
    } else if (step === 'window') {
      const day = Number.isFinite(value) && value >= 1 && value <= 14 ? value : farmer.harvestWindow.startDay;
      setDraft((current) => ({ ...current, windowDay: day }));
      setStep('gate');
      await speakAgent('Which gate time suits your cluster drop-off?', localLine(farmer.language, 'gate'), 'gate');
    } else if (step === 'gate') {
      setDraft((current) => ({ ...current, gate: text.trim() }));
      await finishCall({ ...draft, gate: text.trim() });
    }
  }

  async function finishCall(finalDraft: typeof draft) {
    setStep('done');
    setSubmitting(true);
    setTranscript((current) => [...current, { speaker: 'system', english: 'Extraction API is forming the structured record…' }]);
    try {
      const response = await fetch('/api/extract', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          farmer,
          answers: {
            crop: 'Tomato',
            quantityKind: finalDraft.baskets > 0 ? 'baskets' : 'tonnes',
            baskets: finalDraft.baskets,
            basketKg: finalDraft.basketKg,
            tonnes: finalDraft.tonnes,
            basketConfirmed: finalDraft.confirmed,
            windowDay: finalDraft.windowDay,
            gatePreference: finalDraft.gate,
          },
          existingTonnes: existing?.tonnes,
          existingRecordId: existing?.id,
          transcript: transcript.map((line) => ({ speaker: line.speaker, english: line.english, local: line.local })),
        }),
      });
      if (!response.ok) throw new Error(`API ${response.status}`);
      const record = (await response.json()) as SupplyRecord;
      setExtracted(record);
      onRecord(record);
      setTranscript((current) => [...current, { speaker: 'system', english: `Record ${record.status}: ${record.tonnes.toFixed(2)}t · confidence ${(record.confidence * 100).toFixed(0)}%.` }]);
    } catch {
      setTranscript((current) => [...current, { speaker: 'system', english: 'Extraction failed. No live data was affected; retry the call.' }]);
    } finally {
      setSubmitting(false);
    }
  }

  const quickReplies = step === 'intro'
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

  return (
    <section className="stack">
      <div className="call-grid">
        <article className="card call-window">
          <div className="card-head">
            <span>Live call window</span>
            <span className={`pill ${step === 'idle' ? '' : 'pill-live'}`}>{step === 'idle' ? 'not connected' : 'offline demo'}</span>
          </div>

          <label className="field">
            <span>Farmer</span>
            <select value={farmerId} onChange={(event) => { setFarmerId(event.target.value); resetCall(); }}>
              {farmers.map((item) => (
                <option key={item.id} value={item.id}>{item.id} · {item.dummyName} · {item.language}</option>
              ))}
            </select>
          </label>

          <div className="call-controls">
            <button className={`mic ${micState === 'listening' ? 'active' : ''}`} onClick={toggleMic} disabled={step === 'idle'} aria-label="Toggle microphone">
              <span aria-hidden="true">🎙</span>
              {micState === 'listening' ? 'Listening' : micState === 'connecting' ? 'Connecting' : 'Mic'}
            </button>
            <button className="button primary" onClick={startCall} disabled={submitting}>{step === 'idle' ? 'Start offline demo call' : 'Restart call'}</button>
          </div>
          <p className="mic-note">
            {micState === 'listening'
              ? 'Browser microphone is open. There is no live voice provider connection in this build.'
              : micState === 'unavailable'
                ? 'Browser speech recognition unavailable. Use the typed/simulated replies below; this is disclosed, not a hidden provider.'
                : 'Mic opens browser audio only. Provider adapters remain stubs until their API keys and TODO integrations are completed.'}
          </p>

          <div className="transcript" aria-live="polite">
            {transcript.length === 0 && <p className="empty">The transcript appears here with the local-language line and English translation.</p>}
            {transcript.map((line, index) => (
              <div key={index} className={`bubble ${line.speaker}`}>
                <span className="speaker">{line.speaker === 'agent' ? 'Agent' : line.speaker === 'farmer' ? 'Farmer (simulated)' : 'System'}</span>
                {line.local && <p className="local">{line.local}</p>}
                <p>{line.english}</p>
                {line.translation && <p className="translation">{line.translation}</p>}
              </div>
            ))}
          </div>

          {quickReplies.length > 0 && (
            <div className="quick-replies">
              {quickReplies.map((reply) => (
                <button key={reply} onClick={() => sendReply(reply)}>{reply}</button>
              ))}
            </div>
          )}
          {step !== 'idle' && step !== 'done' && (
            <form className="reply-form" onSubmit={(event) => { event.preventDefault(); void sendReply(typedReply); }}>
              <input value={typedReply} onChange={(event) => setTypedReply(event.target.value)} placeholder="Typed or simulated farmer reply" />
              <button className="button primary" type="submit">Send</button>
            </form>
          )}
        </article>

        <div className="call-side">
          <article className="card">
            <div className="card-head"><span>Extraction forming</span><span className="muted">live draft</span></div>
            <dl className="extraction">
              <div><dt>Farmer</dt><dd>{farmer.id}</dd></div>
              <div><dt>Language</dt><dd>{farmer.language}</dd></div>
              <div><dt>Crop</dt><dd>Tomato</dd></div>
              <div><dt>Quantity</dt><dd>{draft.baskets > 0 ? `${draft.baskets} baskets` : draft.tonnes > 0 ? `${draft.tonnes.toFixed(2)}t` : 'pending'}</dd></div>
              <div><dt>Basket weight</dt><dd>{draft.baskets > 0 ? (draft.basketKg ? `${draft.basketKg}kg` : 'clarifying') : 'n/a'}</dd></div>
              <div><dt>Confirmed</dt><dd>{draft.confirmed ? 'yes' : draft.baskets > 0 ? 'pending' : 'n/a'}</dd></div>
              <div><dt>Window</dt><dd>D+{draft.windowDay}</dd></div>
              <div><dt>Gate</dt><dd>{draft.gate}</dd></div>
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
            <div className="card-head"><span>Voice provider</span><span className="muted">abstraction</span></div>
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
            <p className="helper">
              The offline path uses pre-generated Yoruba audio and browser speech. It is labelled as a fallback, not presented as a live Gemini Live or YarnGPT connection.
            </p>
          </article>
        </div>
      </div>
    </section>
  );
}
