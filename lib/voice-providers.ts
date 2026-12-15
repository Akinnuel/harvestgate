import type { VoiceProviderStatus } from './types';

export interface VoiceSession {
  providerId: VoiceProviderStatus['id'];
  label: string;
  connect(): Promise<void>;
  speak(text: string, step: string, language: string): Promise<void>;
  disconnect(): void;
}

export class GeminiLiveAdapter implements VoiceSession {
  readonly providerId = 'gemini-live' as const;
  constructor(
    public label: string,
    private configured: boolean,
  ) {}

  async connect() {
    // TODO(integration): read GEMINI_API_KEY only on the server; open a persistent
    // native-audio WebSocket, stream mic frames up, and play incoming audio chunks.
    throw new Error(
      this.configured
        ? 'Gemini Live key is present, but the WebSocket adapter is not implemented in this demo build.'
        : 'GEMINI_API_KEY is not set. Gemini Live is unavailable.',
    );
  }

  async speak() {
    // TODO(integration): send server audio over the persistent session, never synthesize locally.
    throw new Error('Gemini Live speech is not integrated in this demo build.');
  }

  disconnect() {
    // TODO(integration): close the WebSocket and release the MediaStream track.
  }
}

export class YarnGPTAdapter implements VoiceSession {
  readonly providerId = 'yarngpt' as const;
  constructor(
    public label: string,
    private configured: boolean,
  ) {}

  async connect() {
    // TODO(integration): POST YARNGPT_API_KEY server-side; establish STT/TTS session
    // with streamed partial transcripts and first-sentence audio output.
    throw new Error(
      this.configured
        ? 'YarnGPT key is present, but the Nigerian STT/TTS adapter is not implemented in this demo build.'
        : 'YARNGPT_API_KEY is not set. YarnGPT is unavailable.',
    );
  }

  async speak() {
    // TODO(integration): stream TTS audio in Nigerian language selected by farmer profile.
    throw new Error('YarnGPT speech is not integrated in this demo build.');
  }

  disconnect() {
    // TODO(integration): close the session and release browser audio permissions.
  }
}

export class OfflineVoiceAdapter implements VoiceSession {
  readonly providerId = 'offline' as const;
  readonly label = 'Offline demo voice';
  private audio: HTMLAudioElement | null = null;

  async connect() {
    // Offline demo mode has no provider connection. The UI must label this honestly.
  }

  async speak(text: string, step: string, language: string) {
    if (typeof window === 'undefined') return;
    if (language === 'Yoruba') {
      try {
        this.audio?.pause();
        this.audio = new Audio(`/audio/yoruba/${step}.wav`);
        await this.audio.play();
        return;
      } catch {
        // Continue to browser speech; both are disclosed fallbacks, not a live provider.
      }
    }
    if ('speechSynthesis' in window) {
      window.speechSynthesis.cancel();
      const utterance = new SpeechSynthesisUtterance(text);
      utterance.lang = language === 'Yoruba' ? 'yo-NG' : language === 'Hausa' ? 'ha-NG' : language === 'Igbo' ? 'ig-NG' : 'pcm-NG';
      window.speechSynthesis.speak(utterance);
    }
  }

  disconnect() {
    this.audio?.pause();
    this.audio = null;
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) window.speechSynthesis.cancel();
  }
}

export function providerStatus(config: { geminiConfigured: boolean; yarnConfigured: boolean }): VoiceProviderStatus[] {
  return [
    {
      id: 'gemini-live',
      label: 'Gemini Live',
      configured: config.geminiConfigured,
      integrated: false,
      detail: config.geminiConfigured
        ? 'Key detected, but native-audio WebSocket integration is still a TODO in this build.'
        : 'Waiting for GEMINI_API_KEY; not connected.',
    },
    {
      id: 'yarngpt',
      label: 'YarnGPT',
      configured: config.yarnConfigured,
      integrated: false,
      detail: config.yarnConfigured
        ? 'Key detected, but Nigerian STT/TTS integration is still a TODO in this build.'
        : 'Waiting for YARNGPT_API_KEY; not connected.',
    },
    {
      id: 'offline',
      label: 'Offline demo voice',
      configured: true,
      integrated: true,
      detail: 'Pre-generated Yoruba WAV, then browser speech. Farmer replies are typed/simulated.',
    },
  ];
}
