'use client';

export type LiveLanguage = 'Yoruba' | 'Hausa' | 'Igbo' | 'Pidgin';
export const LIVE_LANGUAGES: LiveLanguage[] = ['Yoruba', 'Hausa', 'Igbo', 'Pidgin'];
export const YARN_LANGUAGES: Record<LiveLanguage, string> = { Yoruba: 'yo', Hausa: 'ha', Igbo: 'ig', Pidgin: 'pcm' };
export const YARN_VOICES: Record<LiveLanguage, string> = { Yoruba: 'osagie', Hausa: 'umar', Igbo: 'adaora', Pidgin: 'mary' };
export const SPITCH_LANGUAGE = 'yoruba';
export const SPITCH_DEFAULT_VOICE = 'sade';
export const SPITCH_ALTERNATE_VOICE = 'segun';

export interface VoiceTokenResponse {
  token: string;
  expiresAt: string;
  model: string;
  setup: Record<string, unknown>;
  language: LiveLanguage;
  audio: { inputSampleRate: number; outputSampleRate: number };
}

export interface LiveSessionEvents {
  onOpen?(): void;
  onSetupComplete?(): void;
  onAgentAudio(chunk: ArrayBuffer): void;
  onTranscript(role: 'agent' | 'farmer', text: string): void;
  onInterrupted?(): void;
  onTurnComplete?(): void;
  onError(message: string): void;
  onClose?(): void;
}

interface ServerContent {
  interrupted?: boolean;
  modelTurn?: { parts?: Array<{ inlineData?: { data?: string; mimeType?: string }; text?: string }> };
  outputTranscription?: { text?: string };
  inputTranscription?: { text?: string };
  turnComplete?: boolean;
  generationComplete?: boolean;
}

function base64ToBytes(value: string): Uint8Array {
  const binary = atob(value);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  const block = 0x8000;
  for (let i = 0; i < bytes.length; i += block) {
    binary += String.fromCharCode(...bytes.subarray(i, i + block));
  }
  return btoa(binary);
}

export class GeminiLiveSession {
  private socket: WebSocket | null = null;
  private setupSent = false;
  private opened = false;

  constructor(private events: LiveSessionEvents) {}

  async connect(tokenResponse: VoiceTokenResponse) {
    await new Promise<void>((resolve, reject) => {
      const url = `wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContentConstrained?access_token=${encodeURIComponent(tokenResponse.token)}`;
      const socket = new WebSocket(url);
      this.socket = socket;
      let settled = false;

      const fail = (message: string) => {
        if (settled) return;
        settled = true;
        reject(new Error(message));
      };

      socket.addEventListener('open', () => {
        this.opened = true;
        socket.send(JSON.stringify({ setup: tokenResponse.setup }));
        this.setupSent = true;
        this.events.onOpen?.();
      });
      socket.addEventListener('message', async (event) => {
        const raw = typeof event.data === 'string' ? event.data : await (event.data as Blob).text();
        try {
          this.handleMessage(raw, resolve);
        } catch {
          this.events.onError('Gemini Live returned a malformed WebSocket message.');
        }
      });
      socket.addEventListener('error', () => {
        this.events.onError('Gemini Live WebSocket failed.');
        fail('Gemini Live WebSocket failed before setup completed.');
      });
      socket.addEventListener('close', (event) => {
        this.events.onClose?.();
        if (!settled) {
          settled = true;
          reject(new Error(`Gemini Live closed before setup completed (code ${event.code}).`));
        }
      });
    });
  }

  private handleMessage(raw: string, resolveSetup: () => void) {
    const message = JSON.parse(raw) as {
      setupComplete?: Record<string, unknown>;
      serverContent?: ServerContent;
      error?: { message?: string; code?: number };
    };

    if (message.error) {
      this.events.onError('Gemini Live reported a session error. Falling back without exposing credentials.');
      return;
    }
    if (message.setupComplete) {
      this.events.onSetupComplete?.();
      resolveSetup();
      return;
    }

    const content = message.serverContent;
    if (!content) return;
    if (content.interrupted) this.events.onInterrupted?.();

    if (content.inputTranscription?.text) {
      this.events.onTranscript('farmer', content.inputTranscription.text);
    }
    if (content.outputTranscription?.text) {
      this.events.onTranscript('agent', content.outputTranscription.text);
    }

    const parts = content.modelTurn?.parts ?? [];
    parts.forEach((part) => {
      if (part.inlineData?.data) {
        const bytes = base64ToBytes(part.inlineData.data);
        const copy = new Uint8Array(bytes.byteLength);
        copy.set(bytes);
        this.events.onAgentAudio(copy.buffer as ArrayBuffer);
      }
      if (part.text) this.events.onTranscript('agent', part.text);
    });

    if (content.turnComplete || content.generationComplete) this.events.onTurnComplete?.();
  }

  sendAudio(pcm: ArrayBuffer) {
    if (!this.socket || this.socket.readyState !== WebSocket.OPEN || !this.setupSent) return;
    const bytes = new Uint8Array(pcm);
    this.socket.send(JSON.stringify({
      realtimeInput: { audio: { data: bytesToBase64(bytes), mimeType: 'audio/pcm;rate=16000' } },
    }));
  }

  sendText(text: string) {
    if (!this.socket || this.socket.readyState !== WebSocket.OPEN || !this.setupSent) return;
    this.socket.send(JSON.stringify({
      realtimeInput: { text },
    }));
  }

  beginAgentTurn() {
    if (!this.socket || this.socket.readyState !== WebSocket.OPEN || !this.setupSent) return;
    this.socket.send(JSON.stringify({
      clientContent: {
        turns: [{ role: 'user', parts: [{ text: 'The warm greeting has finished. Ask the first tomato-supply question now.' }] }],
        turnComplete: true,
      },
    }));
  }

  disconnect() {
    if (!this.socket) return;
    const socket = this.socket;
    this.socket = null;
    this.setupSent = false;
    this.opened = false;
    if (socket.readyState === WebSocket.OPEN || socket.readyState === WebSocket.CONNECTING) socket.close(1000, 'client-ended-call');
  }
}

const WORKLET_SOURCE = `
class HarvestGatePCM extends AudioWorkletProcessor {
  constructor() {
    super();
    this.targetRate = 16000;
    this.chunkSamples = 1600; // 100ms frames
    this.pending = new Float32Array(0);
  }

  process(inputs) {
    const input = inputs[0] && inputs[0][0];
    if (input && input.length > 0) {
      const ratio = sampleRate / this.targetRate;
      const outputLength = Math.max(1, Math.floor(input.length / ratio));
      const output = new Float32Array(outputLength);
      for (let i = 0; i < outputLength; i += 1) {
        const sourceIndex = Math.min(input.length - 1, Math.floor(i * ratio));
        output[i] = input[sourceIndex];
      }
      const merged = new Float32Array(this.pending.length + output.length);
      merged.set(this.pending);
      merged.set(output, this.pending.length);
      let offset = 0;
      while (merged.length - offset >= this.chunkSamples) {
        const chunk = merged.subarray(offset, offset + this.chunkSamples);
        const pcm = new Int16Array(this.chunkSamples);
        for (let i = 0; i < chunk.length; i += 1) {
          const clamped = Math.max(-1, Math.min(1, chunk[i]));
          pcm[i] = clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff;
        }
        this.port.postMessage({ pcm }, [pcm.buffer]);
        offset += this.chunkSamples;
      }
      this.pending = merged.slice(offset);
    }
    return true;
  }
}
registerProcessor('harvestgate-pcm', HarvestGatePCM);
`;

export class MicrophoneCapture {
  private context: AudioContext | null = null;
  private stream: MediaStream | null = null;
  private source: MediaStreamAudioSourceNode | null = null;
  private worklet: AudioWorkletNode | null = null;
  private moduleUrl: string | null = null;

  async start(
    onChunk: (pcm: ArrayBuffer, rms: number) => void,
    onSpeechEnd: () => void,
  ) {
    this.stream = await Promise.race([
      navigator.mediaDevices.getUserMedia({
        audio: {
          channelCount: 1,
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
      }),
      new Promise<never>((_, reject) => {
        window.setTimeout(() => reject(new DOMException('Microphone permission timed out. Allow the mic for this site, then restart the call.', 'NotAllowedError')), 12000);
      }),
    ]);
    this.context = new AudioContext({ latencyHint: 'interactive' });
    await this.context.resume();
    const blob = new Blob([WORKLET_SOURCE], { type: 'application/javascript' });
    this.moduleUrl = URL.createObjectURL(blob);
    await this.context.audioWorklet.addModule(this.moduleUrl);
    this.source = this.context.createMediaStreamSource(this.stream);
    this.worklet = new AudioWorkletNode(this.context, 'harvestgate-pcm', { numberOfInputs: 1, numberOfOutputs: 1 });
    this.source.connect(this.worklet);
    const silentGain = this.context.createGain();
    silentGain.gain.value = 0;
    this.worklet.connect(silentGain);
    silentGain.connect(this.context.destination);

    let speechSeen = false;
    let lowEnergyChunks = 0;
    let ended = false;
    this.worklet.port.onmessage = (event: MessageEvent<{ pcm: Int16Array }>) => {
      const pcm = event.data.pcm;
      if (!pcm) return;
      let squared = 0;
      for (let i = 0; i < pcm.length; i += 1) squared += (pcm[i] / 32768) ** 2;
      const rms = Math.sqrt(squared / pcm.length);
      if (rms > 0.008) {
        speechSeen = true;
        lowEnergyChunks = 0;
        ended = false;
      } else if (speechSeen && !ended) {
        lowEnergyChunks += 1;
        if (lowEnergyChunks >= 3) {
          ended = true;
          onSpeechEnd();
        }
      }
      const copy = new Int16Array(pcm);
      onChunk(copy.buffer, rms);
    };
  }

  stop() {
    this.worklet?.disconnect();
    this.source?.disconnect();
    this.stream?.getTracks().forEach((track) => track.stop());
    void this.context?.close();
    if (this.moduleUrl) URL.revokeObjectURL(this.moduleUrl);
    this.worklet = null;
    this.source = null;
    this.stream = null;
    this.context = null;
    this.moduleUrl = null;
  }
}

export class AgentAudioPlayer {
  private context: AudioContext | null = null;
  private nextTime = 0;
  private sources = new Set<AudioBufferSourceNode>();

  start(onFirstAudio?: () => void) {
    if (this.context) return;
    this.context = new AudioContext({ latencyHint: 'playback' });
    this.nextTime = 0;
    this.context.resume().catch(() => undefined);
    if (onFirstAudio) this.onFirstAudio = onFirstAudio;
  }

  private onFirstAudio?: () => void;

  playPcm24k(chunk: ArrayBuffer, onFirstAudio?: () => void) {
    if (!this.context) return;
    if (onFirstAudio) this.onFirstAudio = onFirstAudio;
    const pcm = new Int16Array(chunk);
    const floats = new Float32Array(pcm.length);
    for (let i = 0; i < pcm.length; i += 1) floats[i] = pcm[i] / 32768;
    const buffer = this.context.createBuffer(1, floats.length, 24000);
    buffer.copyToChannel(floats, 0);
    const source = this.context.createBufferSource();
    source.buffer = buffer;
    source.connect(this.context.destination);
    const now = this.context.currentTime;
    this.nextTime = Math.max(this.nextTime, now + 0.04);
    source.start(this.nextTime);
    this.nextTime += buffer.duration;
    this.sources.add(source);
    source.addEventListener('ended', () => this.sources.delete(source));
    this.onFirstAudio?.();
    this.onFirstAudio = undefined;
  }

  interrupt() {
    this.sources.forEach((source) => {
      try { source.stop(); } catch { /* already stopped */ }
    });
    this.sources.clear();
    this.nextTime = this.context ? this.context.currentTime + 0.04 : 0;
  }

  async playBlob(blob: Blob, onFirstAudio?: () => void) {
    const audio = new Audio(URL.createObjectURL(blob));
    audio.onended = () => URL.revokeObjectURL(audio.src);
    await audio.play();
    onFirstAudio?.();
    await new Promise<void>((resolve) => {
      audio.addEventListener('ended', () => resolve(), { once: true });
      audio.addEventListener('error', () => resolve(), { once: true });
    });
  }

  async playResponse(response: Response, onFirstAudio?: () => void) {
    if (typeof MediaSource !== 'undefined' && MediaSource.isTypeSupported('audio/mpeg')) {
      const mediaSource = new MediaSource();
      const audio = new Audio(URL.createObjectURL(mediaSource));
      audio.onended = () => URL.revokeObjectURL(audio.src);
      const sourceBuffer = await new Promise<SourceBuffer>((resolve, reject) => {
        mediaSource.addEventListener('sourceopen', () => {
          try { resolve(mediaSource.addSourceBuffer('audio/mpeg')); }
          catch (error) { reject(error); }
        }, { once: true });
        setTimeout(() => reject(new Error('MP3 source timed out.')), 4000);
      });
      const reader = response.body?.getReader();
      if (!reader) throw new Error('MP3 stream ended before audio.');
      let started = false;
      let appending = false;
      let done = false;
      const pending: Uint8Array[] = [];
      const append = async () => {
        if (appending || !pending.length) return;
        appending = true;
        const chunk = pending.shift()!;
        try {
          sourceBuffer.appendBuffer(chunk.buffer as ArrayBuffer);
          await new Promise<void>((resolve) => sourceBuffer.addEventListener('updateend', () => resolve(), { once: true }));
          if (!started) {
            started = true;
            onFirstAudio?.();
            await audio.play();
          }
        } finally {
          appending = false;
        }
        if (pending.length) await append();
      };
      while (!done) {
        const result = await reader.read();
        if (result.done) break;
        const chunk = new Uint8Array(result.value);
        pending.push(chunk);
        await append();
      }
      done = true;
      if (pending.length) await append();
      mediaSource.endOfStream();
      await new Promise<void>((resolve) => {
        audio.addEventListener('ended', () => resolve(), { once: true });
        audio.addEventListener('error', () => resolve(), { once: true });
      });
      return;
    }
    const blob = await response.blob();
    await this.playBlob(blob, onFirstAudio);
  }

  stop() {
    this.interrupt();
    void this.context?.close();
    this.context = null;
    this.nextTime = 0;
    this.onFirstAudio = undefined;
  }
}

export class SpeechEndpointDetector {
  private speechSeen = false;
  private lowChunks = 0;
  private ended = false;

  process(rms: number, onEnd: () => void) {
    if (rms > 0.008) {
      this.speechSeen = true;
      this.lowChunks = 0;
      this.ended = false;
    } else if (this.speechSeen && !this.ended) {
      this.lowChunks += 1;
      if (this.lowChunks >= 5) {
        this.ended = true;
        onEnd();
      }
    }
  }
}
