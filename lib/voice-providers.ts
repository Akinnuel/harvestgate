import type { VoiceProviderStatus } from './types';

export function providerStatus(config: {
  geminiConfigured: boolean;
  yarnConfigured: boolean;
  spitchConfigured: boolean;
}): VoiceProviderStatus[] {
  return [
    {
      id: 'gemini-live',
      label: 'Gemini Live',
      configured: config.geminiConfigured,
      integrated: true,
      detail: config.geminiConfigured
        ? 'Server mints a one-use ephemeral token; the browser opens the Live WebSocket and streams 16kHz mic PCM in and 24kHz agent PCM out.'
        : 'No GEMINI_API_KEY detected. Gemini Live is not connected; use the Spitch/YarnGPT/offline fallback.',
    },
    {
      id: 'spitch',
      label: 'Spitch Yoruba',
      configured: config.spitchConfigured,
      integrated: true,
      detail: config.spitchConfigured
        ? 'Server-side MP3 streaming proxy for respectful Yoruba speech. Sade is the default voice and Segun is the alternate; it is tried before YarnGPT for Yoruba.'
        : 'No SPITCH_API_KEY detected. Spitch Yoruba is not connected; Yoruba falls back to YarnGPT, then offline voice.',
    },
    {
      id: 'yarngpt',
      label: 'YarnGPT fallback',
      configured: config.yarnConfigured,
      integrated: true,
      detail: config.yarnConfigured
        ? 'Server-side MP3 streaming proxy for Nigerian-language greeting, backchannel, and fallback speech. It remains primary for Hausa/Igbo and second fallback for Yoruba.'
        : 'No YARNGPT_API_KEY detected. YarnGPT is not connected; browser/offline voice and typed replies remain available.',
    },
    {
      id: 'offline',
      label: 'Offline demo voice',
      configured: true,
      integrated: true,
      detail: 'Always-available fallback: pre-generated Yoruba WAV, browser speech, and typed farmer replies. No provider is represented as live.',
    },
  ];
}
