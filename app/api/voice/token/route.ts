export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const DEFAULT_MODEL = 'gemini-4-live';
const SUPPORTED_LANGUAGES = new Set(['Yoruba', 'Hausa', 'Igbo', 'Pidgin']);

const LANGUAGE_CODES: Record<string, string> = {
  Yoruba: 'yo-NG',
  Hausa: 'ha-NG',
  Igbo: 'ig-NG',
  Pidgin: 'pcm-NG',
};

function systemInstruction(farmerName: string, language: string, clusterName: string) {
  return [
    `You are the HarvestGate supply agent calling a tomato farmer named ${farmerName} from the ${clusterName} cluster.`,
    `Speak ${language} naturally. Keep every reply short and voice-friendly.`,
    'Respect register is mandatory: address the farmer as you would an elder, even if they may be your age mate. Greet properly and ask after their wellbeing and family before any business. Never use blunt peer tone or bare first-name address.',
    'In Yoruba use honorific e/ẹ forms throughout, never o/ìwọ forms. In Hausa use respectful address and greetings. In Igbo use respectful elder address such as nna/nne where fitting. In Pidgin use sir/ma and warm respectful phrasing.',
    'Follow the call stages in order: greet with respect first, ask quantity, clarify baskets, confirm day and gate, then close. Never skip the greeting or close stage.',
    'Thank the farmer for their time, apologise for disturbing them, and close with a blessing or good wish.',
    'Ask one short question at a time. Never combine multiple questions.',
    'Clarify baskets whenever baskets are mentioned. In this supply network, one tomato basket is 18kg unless the farmer gives a different confirmed weight.',
    'Always read back the converted tonnes before recording baskets.',
    'Confirm quantity, harvest/collection day, and the cluster before finishing.',
    'If information is unclear, ask one short clarifying question. Do not invent supply quantities.',
    'Stay strictly on the point: tomato supply quantity, harvest day, collection cluster, gate slot, and reward. If the farmer raises another topic, acknowledge respectfully in one short sentence and gently return to the supply question. Do not chat generally.',
  ].join(' ');
}

function buildSetup(farmerName: string, language: string, clusterName: string) {
  return {
    model: `models/${process.env.GEMINI_LIVE_MODEL ?? DEFAULT_MODEL}`,
    generationConfig: {
      responseModalities: ['AUDIO'],
      speechConfig: {
        languageCode: LANGUAGE_CODES[language],
        voiceConfig: { prebuiltVoiceConfig: { voiceName: process.env.GEMINI_LIVE_VOICE ?? 'Aoede' } },
      },
    },
    inputAudioTranscription: {},
    outputAudioTranscription: {},
    realtimeInputConfig: {
      automaticActivityDetection: {
        startOfSpeechSensitivity: 'START_SENSITIVITY_HIGH',
        endOfSpeechSensitivity: 'END_SENSITIVITY_HIGH',
        prefixPaddingMs: 300,
        silenceDurationMs: 450,
      },
    },
    systemInstruction: { parts: [{ text: systemInstruction(farmerName, language, clusterName) }] },
  };
}

function extractToken(payload: unknown): string | null {
  if (typeof payload !== 'object' || payload === null) return null;
  const record = payload as Record<string, unknown>;
  const nested = typeof record.authToken === 'object' && record.authToken !== null
    ? (record.authToken as Record<string, unknown>)
    : record;
  const token = nested.name ?? nested.authToken ?? nested.token ?? nested.accessToken;
  return typeof token === 'string' && token.length > 0 ? token : null;
}

export async function POST(request: Request) {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    return Response.json({ error: 'Gemini Live is unavailable: GEMINI_API_KEY is not configured.' }, { status: 503 });
  }

  let body: { farmerName?: unknown; language?: unknown; clusterName?: unknown };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return Response.json({ error: 'Invalid token request.' }, { status: 400 });
  }

  const farmerName = typeof body.farmerName === 'string' ? body.farmerName.slice(0, 80) : '';
  const clusterName = typeof body.clusterName === 'string' ? body.clusterName.slice(0, 80) : '';
  const language = typeof body.language === 'string' && SUPPORTED_LANGUAGES.has(body.language) ? body.language : 'Pidgin';
  if (!farmerName || !clusterName) {
    return Response.json({ error: 'farmerName and clusterName are required.' }, { status: 400 });
  }

  const setup = buildSetup(farmerName, language, clusterName);
  const expireTime = new Date(Date.now() + 5 * 60 * 1000).toISOString();
  try {
    const response = await fetch('https://generativelanguage.googleapis.com/v1beta/auth_tokens', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-goog-api-key': apiKey,
      },
      body: JSON.stringify({
        uses: 1,
        expireTime,
        bidiGenerateContentSetup: setup,
      }),
    });

    if (!response.ok) {
      // Never echo the upstream body: it can contain request/key-adjacent diagnostics.
      return Response.json(
        { error: `Gemini could not mint an ephemeral token (HTTP ${response.status}). Use the typed fallback.` },
        { status: 502 },
      );
    }

    const token = extractToken(await response.json());
    if (!token) {
      return Response.json(
        { error: 'Gemini returned an ephemeral-token response without a usable token. Use the typed fallback.' },
        { status: 502 },
      );
    }

    return Response.json(
      { token, expiresAt: expireTime, model: setup.model, setup, language, audio: { inputSampleRate: 16000, outputSampleRate: 24000 } },
      { headers: { 'cache-control': 'no-store' } },
    );
  } catch {
    return Response.json(
      { error: 'Gemini token minting failed before a token was created. No API key was exposed; use the typed fallback.' },
      { status: 502 },
    );
  }
}
