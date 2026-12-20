'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { formatNaira } from '@/lib/sunday';
import { formatSimClock } from '@/lib/sim';
import type { Language, OrchestratedCall, SundayDialogueLine } from '@/lib/types';

type AudioState = 'off' | 'requesting' | 'playing' | 'unavailable';

function providerFor(language: Language, speaker: 'agent' | 'farmer') {
  if (language === 'Yoruba') {
    return {
      route: '/api/voice/spitch',
      provider: 'Spitch (Yoruba)',
      body: { language: 'yoruba', voice: speaker === 'agent' ? 'segun' : 'sade' },
    };
  }
  const code = language === 'Hausa' ? 'ha' : language === 'Igbo' ? 'ig' : 'pcm';
  const voice = language === 'Hausa'
    ? (speaker === 'agent' ? 'umar' : 'zainab')
    : language === 'Igbo'
      ? (speaker === 'agent' ? 'mary' : 'adaora')
      : (speaker === 'agent' ? 'osagie' : 'mary');
  return {
    route: '/api/voice/yarn',
    provider: 'YarnGPT',
    body: { target_language: code, voice },
  };
}

export default function PeepPanel({
  call,
  simTime,
  onClose,
}: {
  call: OrchestratedCall;
  simTime: number;
  onClose: () => void;
}) {
  const visibleLines = useMemo(
    () => call.transcript.filter((line) => line.atSim <= simTime),
    [call.transcript, simTime],
  );
  const [audioState, setAudioState] = useState<AudioState>('off');
  const [audioError, setAudioError] = useState<string | null>(null);
  const [currentLine, setCurrentLine] = useState<SundayDialogueLine | null>(null);
  const [playToken, setPlayToken] = useState(0);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const urlRef = useRef<string | null>(null);
  const playedRef = useRef<number>(-1);
  const initializedRef = useRef(false);
  const abortRef = useRef<AbortController | null>(null);
  const busyRef = useRef(false);

  const stopAudio = () => {
    abortRef.current?.abort();
    abortRef.current = null;
    if (audioRef.current) {
      audioRef.current.pause();
      audioRef.current.src = '';
      audioRef.current = null;
    }
    if (urlRef.current) {
      URL.revokeObjectURL(urlRef.current);
      urlRef.current = null;
    }
    busyRef.current = false;
  };

  useEffect(() => () => stopAudio(), []);

  useEffect(() => {
    if (audioState === 'unavailable' || busyRef.current || visibleLines.length === 0) return;
    if (!initializedRef.current) {
      initializedRef.current = true;
      playedRef.current = Math.max(0, visibleLines.length - 2);
    }
    if (playedRef.current >= visibleLines.length - 1) return;
    const line = visibleLines[playedRef.current + 1];
    if (!line) return;
    playedRef.current += 1;
    busyRef.current = true;
    setCurrentLine(line);
    setAudioState('requesting');
    const controller = new AbortController();
    abortRef.current = controller;
    const provider = providerFor(call.language, line.speaker);

    void (async () => {
      try {
        const response = await fetch(provider.route, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ text: line.local, ...provider.body }),
          signal: controller.signal,
        });
        if (!response.ok) {
          let message = `Provider HTTP ${response.status}`;
          try {
            const payload = (await response.json()) as { error?: string };
            if (payload.error) message = payload.error;
          } catch { /* keep concise status */ }
          throw new Error(message);
        }
        const blob = await response.blob();
        if (!blob.type.startsWith('audio/') && blob.type !== 'application/octet-stream') {
          throw new Error('Provider did not return audio.');
        }
        const url = URL.createObjectURL(blob);
        urlRef.current = url;
        const audio = new Audio(url);
        audioRef.current = audio;
        setAudioState('playing');
        audio.addEventListener('ended', () => {
          stopAudio();
          setPlayToken((token) => token + 1);
        }, { once: true });
        await audio.play();
      } catch (error) {
        if (!controller.signal.aborted) {
          setAudioState('unavailable');
          setAudioError(error instanceof Error ? error.message : 'Provider audio is unavailable.');
        }
        stopAudio();
      }
    })();
  }, [audioState, call.language, playToken, visibleLines]);

  const quantityReached = simTime >= call.stages[2].atSim;
  const haggleReached = simTime >= call.stages[3].atSim;
  const dayGateReached = simTime >= call.stages[4].atSim;
  const closed = simTime >= call.outcome.recordedAtSim;

  return (
    <aside className="peep-panel" aria-label="Eavesdrop call panel">
      <div className="card-head">
        <span>Peep · {call.agentName} → {call.farmerName}</span>
        <button className="ghost" onClick={() => { stopAudio(); onClose(); }}>Stop & close</button>
      </div>
      <div className="peep-status">
        <span className="pill pill-live">sim {formatSimClock(simTime)}</span>
        <span className={`pill ${audioState === 'playing' ? 'pill-good' : audioState === 'unavailable' ? 'pill-alert' : 'pill-live'}`}>
          {audioState === 'requesting' ? 'provider audio requested' : audioState === 'playing' ? `${providerFor(call.language, currentLine?.speaker ?? 'agent').provider} playing` : audioState === 'unavailable' ? 'provider unavailable' : 'audio armed'}
        </span>
        <span className="muted">Audio requests start only after Peep is clicked. No system-speech fallback.</span>
      </div>
      {audioState === 'unavailable' && (
        <div className="state-box state-error" role="status">
          <strong>Provider audio unavailable</strong>
          <p>{audioError ?? 'The configured voice provider did not return audio.'} Transcript, translation, and extraction continue.</p>
        </div>
      )}
      <div className="transcript" aria-live="polite">
        {visibleLines.map((line) => (
          <div key={line.id} className={`bubble ${line.speaker === 'farmer' ? 'farmer' : ''}`}>
            <span className="speaker">{line.speaker} {line.haggleRound ? `· haggle round ${line.haggleRound}` : ''}</span>
            <span className="local">{line.local}</span>
            <span className="translation">{line.english}</span>
          </div>
        ))}
        {visibleLines.length === 0 && <p className="empty">Ringing… the first line will appear at the greeting stage.</p>}
      </div>
      <dl className="extraction">
        <div><dt>Baskets</dt><dd>{quantityReached ? call.extraction.baskets ?? '—' : 'forming'}</dd></div>
        <div><dt>Kg / basket</dt><dd>{quantityReached ? call.extraction.basketKg ?? '—' : 'forming'}</dd></div>
        <div><dt>Tonnes</dt><dd>{quantityReached ? call.extraction.tonnes?.toFixed(2) ?? '—' : 'forming'}</dd></div>
        <div><dt>Harvest day</dt><dd>{dayGateReached ? call.extraction.harvestDay ? `D+${call.extraction.harvestDay}` : '—' : 'forming'}</dd></div>
        <div><dt>Gate slot</dt><dd>{dayGateReached ? call.extraction.gateSlotHour ? `${String(call.extraction.gateSlotHour).padStart(2, '0')}:00` : '—' : 'forming'}</dd></div>
        <div><dt>Price asked</dt><dd>{haggleReached ? formatNaira(call.extraction.priceAskedPerTonne) : 'forming'}</dd></div>
        <div><dt>Agent counter</dt><dd>{haggleReached ? formatNaira(call.extraction.priceCounterPerTonne) : 'forming'}</dd></div>
        <div><dt>Price agreed</dt><dd>{haggleReached ? formatNaira(call.extraction.priceAgreedPerTonne) : 'forming'}</dd></div>
        <div><dt>Haggle rounds</dt><dd>{haggleReached ? call.extraction.haggleRounds : 'forming'}</dd></div>
      </dl>
      {closed && <p className="helper">Call closed: {call.outcome.detail} Price agreed: {formatNaira(call.outcome.priceAgreedPerTonne)}.</p>}
    </aside>
  );
}
