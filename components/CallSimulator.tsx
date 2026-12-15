'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import type { Farmer, SupplyRecord } from '@/lib/types';

type Line = {
  speaker: 'AI coordinator' | 'Farmer (dummy)' | 'System';
  english: string;
  local?: string;
};

type Choice = {
  label: string;
  value: string;
  kind?: 'baskets' | 'tonnes' | 'basket-weight' | 'confirm-yes' | 'confirm-no' | 'window' | 'gate';
};

type PipelineResult = { audio: Float32Array; sampling_rate: number };
type VoicePipeline = (text: string) => Promise<PipelineResult>;

const localText: Record<string, string> = {
  introYoruba: 'Pẹ̀lẹ̀ o. Jọwọ́, ẹ jẹ́ ká sọ̀rọ̀ nípa ẹ̀so tómodéọjọ rẹ.',
  introHausa: 'Sannu. Mu yi magana game da kayan aikin gona da kake sa ran girbi.',
  introIgbo: 'Ndeewo. Ka anyị kwuo banyere ihe ọkụkụ ị na-atụ anya ịkpụ.',
  introPidgin: 'How far. Make we talk about the harvest wey you dey expect.',
  quantityYoruba: 'Ẹ GBẸ́kẹ̀ gbà meloo nínú ìwọ̀nù tọ́nnì tàbí àwọn àpò?',
  quantityHausa: 'Kana tsammani kilo nawa ko kwanti nawa kake sa ran girbi?',
  quantityIgbo: 'Ị na-atụ anya tọn ole ma ọ bụ nkata ole?',
  quantityPidgin: 'How many tonne or basket you dey expect?',
  basketYoruba: 'Ìwọ̀n àpò kan meloo ní àwọn tọn?',
  basketHausa: 'Girbin kwanti guda ɗaya ya kai kilo nawa?',
  basketIgbo: 'Nkata ọ bụla dị arọ kilogram ole?',
  basketPidgin: 'One basket dey weigh how many kilo?',
  confirmYoruba: 'Ẹ ṣe ìjápò: àwọn àpò mẹ́rindínlógún jẹ́ tọ́nnì 0.43.',
  confirmHausa: 'Tabbatar: kwanti ashirin da huɗu na kimanin tan 0.43.',
  confirmIgbo: 'Kwado: nkata iri abụọ na anọ bụ ihe dịka tọn 0.43.',
  confirmPidgin: 'Abeg confirm: 24 basket na about 0.43 tonne.',
  windowYoruba: 'Ọjọ̀ meloo ni o ti rọ̀ àwọn ẹ̀sọ̀?',
  windowHausa: 'Wane rana zai yi girbin ya kammodo?',
  windowIgbo: 'Ụbọchị ole ka ị ga-egbutu?',
  windowPidgin: 'Which day you go ready make dem carry am?',
  gateYoruba: 'Ìgbà ìrìnàájọ̀ wo ni o yẹ́ fún ọ̀nà ilé-iṣẹ́?',
  gateHausa: 'Wane lokaci ya dace da bayar da kaya a masana’anta?',
  gateIgbo: 'Oge ole ka ọ dabara maka nnọpụta ụlọ ọrụ?',
  gatePidgin: 'Which time go fit work for factory drop-off?',
};

const modelByLanguage: Record<string, string | undefined> = {
  Yoruba: 'Xenova/mms-tts-yor',
  Hausa: 'Xenova/mms-tts-hau',
  Pidgin: 'Xenova/mms-tts-pcm',
};

function localKey(base: 'intro' | 'quantity' | 'basket' | 'confirm' | 'window' | 'gate', language: string) {
  if (language === 'Yoruba') return `${base}Yoruba`;
  if (language === 'Hausa') return `${base}Hausa`;
  if (language === 'Igbo') return `${base}Igbo`;
  return `${base}Pidgin`;
}

function makeWav(samples: Float32Array, sampleRate: number) {
  const buffer = new ArrayBuffer(44 + samples.length * 2);
  const view = new DataView(buffer);
  const writeString = (offset: number, value: string) => {
    for (let i = 0; i < value.length; i += 1) view.setUint8(offset + i, value.charCodeAt(i));
  };
  writeString(0, 'RIFF');
  view.setUint32(4, 36 + samples.length * 2, true);
  writeString(8, 'WAVE');
  writeString(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeString(36, 'data');
  view.setUint32(40, samples.length * 2, true);
  let offset = 44;
  for (let i = 0; i < samples.length; i += 1) {
    const sample = Math.max(-1, Math.min(1, samples[i]));
    view.setInt16(offset, sample * 0x7fff, true);
    offset += 2;
  }
  return URL.createObjectURL(new Blob([buffer], { type: 'audio/wav' }));
}

interface Question {
  english: string;
  local: string;
  choices?: Choice[];
  allowText?: boolean;
  hint?: string;
}

export default function CallSimulator({
  farmers,
  records,
  onRecord,
  onEscalate,
}: {
  farmers: Farmer[];
  records: SupplyRecord[];
  onRecord: (record: SupplyRecord) => void;
  onEscalate: (farmer: Farmer) => void;
}) {
  const [farmerId, setFarmerId] = useState(farmers.find((f) => f.district === 'Kano North')?.id ?? farmers[0].id);
  const [active, setActive] = useState(false);
  const [step, setStep] = useState(-1);
  const [transcript, setTranscript] = useState<Line[]>([]);
  const [customReply, setCustomReply] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [extracted, setExtracted] = useState<SupplyRecord | null>(null);
  const [voiceState, setVoiceState] = useState('idle');
  const [missedAttempts, setMissedAttempts] = useState(0);
  const pipelineRef = useRef<VoicePipeline | null>(null);
  const languageRef = useRef('Yoruba');
  const farmer = useMemo(() => farmers.find((f) => f.id === farmerId)!, [farmers, farmerId]);
  const existing = useMemo(() => records.find((r) => r.farmerId === farmerId), [records, farmerId]);
  const [answers, setAnswers] = useState({
    crop: 'Tomato',
    quantityKind: '' as '' | 'tonnes' | 'baskets',
    baskets: 0,
    basketKg: 0,
    tonnes: 0,
    basketConfirmed: false,
    windowDay: 1,
    gatePreference: '06:00–09:00',
  });

  useEffect(() => {
    pipelineRef.current = null;
    languageRef.current = farmer.language;
    setVoiceState('idle');
    setExtracted(null);
    setMissedAttempts(0);
  }, [farmer]);

  useEffect(() => {
    setExtracted((current) => (current && current.farmerId === farmerId ? current : null));
  }, [farmerId, farmer]);

  async function loadPipeline() {
    if (pipelineRef.current) return pipelineRef.current;
    const model = modelByLanguage[languageRef.current];
    if (typeof window === 'undefined') throw new Error('Browser only');
    if (!model) throw new Error('No MMS model for Igbo');
    const mod = await import('@huggingface/transformers');
    const pipe = await mod.pipeline('text-to-speech', model, { dtype: 'fp32' });
    pipelineRef.current = pipe as unknown as VoicePipeline;
    return pipelineRef.current;
  }

  async function speak(text: string) {
    try {
      setVoiceState('loading MMS…');
      const pipe = await loadPipeline();
      const output = await pipe(text);
      const url = makeWav(output.audio, output.sampling_rate);
      const audio = new Audio(url);
      await audio.play();
      setVoiceState(`Meta MMS in-browser (${languageRef.current})`);
    } catch (mmsError) {
      try {
        if (typeof window === 'undefined' || !window.speechSynthesis) throw new Error('no speech synthesis');
        const utterance = new SpeechSynthesisUtterance(text);
        utterance.lang = languageRef.current === 'Yoruba' ? 'yo-NG' : languageRef.current === 'Hausa' ? 'ha-NG' : languageRef.current === 'Igbo' ? 'ig-NG' : 'pcm-NG';
        window.speechSynthesis.speak(utterance);
        setVoiceState(`browser speechSynthesis fallback (${languageRef.current})`);
      } catch (speechError) {
        setVoiceState('text-only fallback active');
      }
    }
  }

  function addLine(line: Line) {
    setTranscript((current) => [...current, line]);
  }

  function ask(question: Question) {
    addLine({ speaker: 'AI coordinator', english: question.english, local: question.local });
    void speak(question.local);
  }

  function currentQuestion(): Question | null {
    if (step === 0) {
      return {
        english: `Hello ${farmer.dummyName.replace(' (dummy)', '')}. Can we talk about your tomato harvest for the paste plant?`,
        local: localText[localKey('intro', farmer.language)],
        choices: [
          { label: 'Yes, go ahead', value: 'yes' },
          { label: 'Call me later', value: 'later' },
        ],
      };
    }
    if (step === 1) {
      return {
        english: 'How much tomato do you expect? Answer in tonnes or baskets.',
        local: localText[localKey('quantity', farmer.language)],
        choices: [
          { label: '24 baskets', value: '24 baskets', kind: 'baskets' },
          { label: '2.4 tonnes', value: '2.4 tonnes', kind: 'tonnes' },
          { label: '1.8 tonnes', value: '1.8 tonnes', kind: 'tonnes' },
        ],
        allowText: true,
        hint: 'Presenter case: select 24 baskets to test safe unit conversion.',
      };
    }
    if (step === 2 && answers.quantityKind === 'baskets') {
      return {
        english: 'Before I convert, about how many kilograms is one filled basket?',
        local: localText[localKey('basket', farmer.language)],
        choices: [
          { label: '12 kg', value: '12', kind: 'basket-weight' },
          { label: '18 kg', value: '18', kind: 'basket-weight' },
          { label: '30 kg', value: '30', kind: 'basket-weight' },
        ],
        allowText: true,
      };
    }
    if (step === 3 && answers.quantityKind === 'baskets') {
      const converted = ((answers.baskets * answers.basketKg) / 1000).toFixed(3);
      return {
        english: `That converts to ${converted} tonnes. Do you confirm this quantity for the factory record?`,
        local: localText[localKey('confirm', farmer.language)].replace('0.43', converted),
        choices: [
          { label: 'Yes, confirm', value: 'yes', kind: 'confirm-yes' },
          { label: 'No, let me give tonnes', value: 'no', kind: 'confirm-no' },
        ],
      };
    }
    if (step === 4 && answers.quantityKind === 'baskets' && !answers.basketConfirmed) {
      return {
        english: 'Please say the quantity directly in tonnes.',
        local: localText[localKey('quantity', farmer.language)],
        choices: [
          { label: '0.8 tonnes', value: '0.8', kind: 'tonnes' },
          { label: '2.1 tonnes', value: '2.1', kind: 'tonnes' },
        ],
        allowText: true,
      };
    }
    if (step === 5) {
      return {
        english: 'Which day can the truck collect from your cluster?',
        local: localText[localKey('window', farmer.language)],
        choices: [
          { label: 'D+1 (tomorrow)', value: '1', kind: 'window' },
          { label: 'D+2', value: '2', kind: 'window' },
          { label: 'D+3', value: '3', kind: 'window' },
        ],
        allowText: true,
      };
    }
    if (step === 6) {
      return {
        english: 'Which gate time suits your cluster drop-off?',
        local: localText[localKey('gate', farmer.language)],
        choices: [
          { label: '06:00–09:00', value: '06:00–09:00', kind: 'gate' },
          { label: '09:00–12:00', value: '09:00–12:00', kind: 'gate' },
          { label: '12:00–16:00', value: '12:00–16:00', kind: 'gate' },
        ],
      };
    }
    return null;
  }

  function startCall() {
    setActive(true);
    setStep(0);
    setExtracted(null);
    setTranscript([]);
    setAnswers({
      crop: 'Tomato',
      quantityKind: '',
      baskets: 0,
      basketKg: 0,
      tonnes: 0,
      basketConfirmed: false,
      windowDay: farmer.harvestWindow.startDay,
      gatePreference: '06:00–09:00',
    });
    const question: Question = {
      english: `Hello ${farmer.dummyName.replace(' (dummy)', '')}. Can we talk about your tomato harvest for the paste plant?`,
      local: localText[localKey('intro', farmer.language)],
      choices: [
        { label: 'Yes, go ahead', value: 'yes' },
        { label: 'Call me later', value: 'later' },
      ],
    };
    setTranscript([{ speaker: 'AI coordinator', english: question.english, local: question.local }]);
    void speak(question.local);
  }

  async function finishCall(finalAnswers: typeof answers) {
    setSubmitting(true);
    addLine({ speaker: 'System', english: 'Extracting structured supply record and checking duplicates…' });
    try {
      const response = await fetch('/api/extract', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          farmer,
          answers: finalAnswers,
          existingTonnes: existing?.tonnes,
          existingRecordId: existing?.id,
          transcript,
        }),
      });
      if (!response.ok) throw new Error(`API ${response.status}`);
      const record = (await response.json()) as SupplyRecord;
      setExtracted(record);
      onRecord(record);
      addLine({ speaker: 'System', english: `Record created: ${record.status} · ${record.tonnes.toFixed(2)}t · confidence ${(record.confidence * 100).toFixed(0)}%.` });
    } catch {
      addLine({ speaker: 'System', english: 'Network extraction failed. Refresh and retry; no live data is affected.' });
    } finally {
      setSubmitting(false);
    }
  }

  function reply(text: string) {
    addLine({ speaker: 'Farmer (dummy)', english: text });
  }

  async function handleChoice(choice: Choice) {
    if (!active || submitting) return;
    reply(choice.label);
    let next = step + 1;
    const updated = { ...answers };
    if (choice.kind === 'baskets') {
      updated.quantityKind = 'baskets';
      updated.baskets = Number(choice.value.split(' ')[0]);
      next = 2;
    } else if (choice.kind === 'tonnes') {
      updated.quantityKind = 'tonnes';
      updated.tonnes = Number(choice.value.replace(/[^0-9.]/g, ''));
      next = 5;
    } else if (choice.kind === 'basket-weight') {
      updated.basketKg = Number(choice.value.replace(/[^0-9.]/g, ''));
      next = 3;
    } else if (choice.kind === 'confirm-yes') {
      updated.basketConfirmed = true;
      updated.tonnes = Number(((updated.baskets * updated.basketKg) / 1000).toFixed(3));
      next = 5;
    } else if (choice.kind === 'confirm-no') {
      updated.basketConfirmed = false;
      next = 4;
    } else if (choice.kind === 'window') {
      updated.windowDay = Number(choice.value);
      next = 6;
    } else if (choice.kind === 'gate') {
      updated.gatePreference = choice.value;
      setAnswers(updated);
      await finishCall(updated);
      setStep(7);
      return;
    }
    setAnswers(updated);
    setStep(next);
    const question = next === 2
      ? { english: 'Before I convert, about how many kilograms is one filled basket?', local: localText[localKey('basket', farmer.language)] }
      : next === 3
        ? { english: `That converts to ${((updated.baskets * updated.basketKg) / 1000).toFixed(3)} tonnes. Do you confirm this quantity for the factory record?`, local: localText[localKey('confirm', farmer.language)].replace('0.43', ((updated.baskets * updated.basketKg) / 1000).toFixed(3)) }
        : next === 4
          ? { english: 'Please say the quantity directly in tonnes.', local: localText[localKey('quantity', farmer.language)] }
          : next === 5
            ? { english: 'Which day can the truck collect from your cluster?', local: localText[localKey('window', farmer.language)] }
            : next === 6
              ? { english: 'Which gate time suits your cluster drop-off?', local: localText[localKey('gate', farmer.language)] }
              : null;
    if (question) ask(question as Question);
  }

  async function handleTextSubmit(event: React.FormEvent) {
    event.preventDefault();
    if (!customReply.trim()) return;
    const text = customReply.trim();
    reply(text);
    setCustomReply('');
    if (step === 1) {
      const basketMatch = text.match(/(\d+(?:\.\d+)?)\s*basket/i);
      const tonneMatch = text.match(/(\d+(?:\.\d+)?)\s*(?:t(?:onnes?)?)/i);
      if (basketMatch) {
        await handleChoice({ label: text, value: basketMatch[0], kind: 'baskets' });
        return;
      }
      if (tonneMatch) {
        await handleChoice({ label: text, value: `${tonneMatch[1]} tonnes`, kind: 'tonnes' });
        return;
      }
      setAnswers((current) => ({ ...current, quantityKind: '', tonnes: 0 }));
      setStep(5);
      ask({ english: 'I could not confidently parse that. Which day can the truck collect?', local: localText[localKey('window', farmer.language)] });
    } else if (step === 2) {
      const weight = Number(text.replace(/[^0-9.]/g, ''));
      if (Number.isFinite(weight) && weight > 0) await handleChoice({ label: text, value: String(weight), kind: 'basket-weight' });
      else setStep(3);
    } else if (step === 4) {
      const tonnes = Number(text.replace(/[^0-9.]/g, ''));
      if (Number.isFinite(tonnes) && tonnes > 0) await handleChoice({ label: text, value: `${tonnes} tonnes`, kind: 'tonnes' });
      else setStep(5);
    } else if (step === 5) {
      const day = Number(text.replace(/[^0-9]/g, ''));
      if (Number.isFinite(day) && day >= 1 && day <= 14) await handleChoice({ label: text, value: String(day), kind: 'window' });
      else setStep(6);
    }
  }

  function simulateUnreachable() {
    const nextCount = missedAttempts + 1;
    setMissedAttempts(nextCount);
    addLine({ speaker: 'System', english: `Dialling attempt ${nextCount}: no answer after 25 seconds (simulated).` });
    if (nextCount >= 2) {
      addLine({ speaker: 'System', english: `Two attempts exhausted. Escalated to ${farmer.clusterName} aggregator for physical follow-up.` });
      onEscalate(farmer);
    }
  }

  const question = currentQuestion();

  return (
    <section className="grid">
      <div className="panel header" style={{ gridColumn: '1 / -1' }}>
        <div className="panel-title">
          <span>Outbound call simulator — no real telephony</span>
          <span className="tiny">Local-language script · presenter-controlled farmer replies</span>
        </div>
        <div className="controls">
          <select className="select" value={farmerId} onChange={(e) => setFarmerId(e.target.value)} aria-label="Select dummy farmer">
            {farmers.map((f) => (
              <option key={f.id} value={f.id}>{f.id} · {f.dummyName.replace(' (dummy)', '')} · {f.language} · {f.district}</option>
            ))}
          </select>
          <button className="button" onClick={startCall}>Dial dummy farmer</button>
          <button className="button secondary" onClick={simulateUnreachable}>Simulate two missed attempts</button>
        </div>
        <div style={{ marginTop: 8 }} className="tiny">
          Phone: {farmer.phoneType} · cluster {farmer.clusterName} · expected {farmer.expectedYieldTonnes.toFixed(2)}t · window D+{farmer.harvestWindow.startDay}–D+{farmer.harvestWindow.endDay}
        </div>
      </div>

      <div className="panel" style={{ gridColumn: 'span 7' }}>
        <div className="panel-title">
          <span>Live transcript</span>
          <span className="tiny">Voice: {voiceState}</span>
        </div>
        <div className="transcript">
          {transcript.length === 0 && <div className="small">Press “Dial dummy farmer”. Every line is generated locally from dummy data.</div>}
          {transcript.map((line, index) => (
            <div className="line" key={`${line.speaker}-${index}`}>
              <div className="speaker">{line.speaker}</div>
              <div>
                <div className="english">{line.english}</div>
                {line.local && <div className="local mono">{line.local}</div>}
              </div>
            </div>
          ))}
        </div>
        {question && (
          <div className="question-card" style={{ marginTop: 12 }}>
            <div className="white" style={{ fontSize: 14, fontWeight: 800 }}>{question.english}</div>
            <div className="local mono" style={{ marginTop: 4 }}>{question.local}</div>
            {question.hint && <div className="tiny red" style={{ marginTop: 5 }}>{question.hint}</div>}
            <div className="choice-grid">
              {question.choices?.map((choice) => (
                <button key={choice.value} className="button secondary small" onClick={() => void handleChoice(choice)}>{choice.label}</button>
              ))}
            </div>
            {question.allowText && (
              <form className="controls" style={{ marginTop: 9 }} onSubmit={handleTextSubmit}>
                <input className="input" style={{ flex: 1, minWidth: 150 }} value={customReply} onChange={(e) => setCustomReply(e.target.value)} placeholder="Or type a farmer reply" />
                <button className="button small" type="submit">Send</button>
              </form>
            )}
          </div>
        )}
        {step === 7 && (
          <div className="question-card" style={{ marginTop: 12 }}>
            <div className="white" style={{ fontWeight: 800 }}>Call complete</div>
            <div className="small">The structured record is shown beside this transcript and in the Supply records view.</div>
          </div>
        )}
      </div>

      <div className="panel" style={{ gridColumn: 'span 5' }}>
        <div className="panel-title">
          <span>Extracted supply record</span>
          <span className="tiny">{extracted?.extractionMode === 'fireworks' ? 'Fireworks model' : 'deterministic fallback'}</span>
        </div>
        {extracted ? (
          <div className="record-grid">
            <div className="record-row">
              <div className="white" style={{ fontWeight: 850 }}>{extracted.farmerName}</div>
              <div className="small">{extracted.farmerId} · {extracted.clusterName} · {extracted.district}</div>
              <dl style={{ display: 'grid', gridTemplateColumns: '90px 1fr', gap: 6, margin: '10px 0' }}>
                <dt className="tiny">Crop</dt><dd className="small white mono" style={{ margin: 0 }}>{extracted.crop}</dd>
                <dt className="tiny">Quantity</dt><dd className="small white mono" style={{ margin: 0 }}>{extracted.tonnes.toFixed(2)}t</dd>
                <dt className="tiny">Window</dt><dd className="small white mono" style={{ margin: 0 }}>{extracted.windowLabel}</dd>
                <dt className="tiny">Confidence</dt><dd className="small mono" style={{ margin: 0 }}>{(extracted.confidence * 100).toFixed(0)}%</dd>
                <dt className="tiny">Status</dt><dd style={{ margin: 0 }}><span className={`badge ${extracted.status === 'confirmed' ? 'confirmed' : extracted.status === 'conflict' ? 'conflict' : 'review'}`}>{extracted.status}</span></dd>
              </dl>
              <div className="small">{extracted.notes.join(' ')}</div>
              {extracted.status !== 'confirmed' && <div className="small red">Awaiting human decision in Supply records.</div>}
            </div>
          </div>
        ) : (
          <div className="small">
            No extraction yet. After quantity, window, and gate preference, the call is converted into:
            crop, tonnes, harvest day, cluster, confidence, and status.
            {existing && <div style={{ marginTop: 8 }}>Existing dummy record for this farmer: {existing.tonnes.toFixed(2)}t ({existing.status}). A different quantity will flag conflict and not double-count.</div>}
          </div>
        )}
        <div className="alert" style={{ marginTop: 12 }}>
          Baskets are never silently converted. HarvestGate asks basket weight, shows the maths, and records only after the farmer confirms.
        </div>
        {farmer.language === 'Igbo' && <div className="small" style={{ marginTop: 8 }}>Igbo has no Xenova MMS-TTS model in this bundle, so it uses browser speechSynthesis, then text-only if unavailable.</div>}
      </div>
    </section>
  );
}
