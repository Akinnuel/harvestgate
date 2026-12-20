export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const ALLOWED_LANGUAGES = new Set(['yo', 'ha', 'ig', 'pcm']);
const ALLOWED_VOICES = new Set(['adaora','zainab','osagie','umar','mary']);

// YarnGPT's conversation endpoint has measured 3-5s to first upstream byte. Keep
// this proxy streaming so the browser can start playback as soon as MP3 arrives;
// do not buffer the full clip on the server.
export async function POST(request: Request) {
  const apiKey = process.env.YARNGPT_API_KEY;
  if (!apiKey) {
    return Response.json({ error: 'YarnGPT is unavailable: YARNGPT_API_KEY is not configured.' }, { status: 503 });
  }

  let body: { text?: unknown; target_language?: unknown; voice?: unknown };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return Response.json({ error: 'Invalid YarnGPT request.' }, { status: 400 });
  }

  const text = typeof body.text === 'string' ? body.text.trim().slice(0, 500) : '';
  const targetLanguage = typeof body.target_language === 'string' ? body.target_language : '';
  const voice = typeof body.voice === 'string' ? body.voice.toLowerCase() : '';
  if (!text || !ALLOWED_LANGUAGES.has(targetLanguage) || !ALLOWED_VOICES.has(voice)) {
    return Response.json({ error: 'text, target_language, and voice are required.' }, { status: 400 });
  }

  try {
    const upstream = await fetch('https://api.yarngpt.ai/api/v1/streaming/conversation', {
      method: 'POST',
      headers: {
        authorization: `Bearer ${apiKey}`,
        'content-type': 'application/json',
        accept: 'audio/mpeg',
      },
      body: JSON.stringify({
        text,
        voice,
        target_language: targetLanguage,
        output_format: 'mp3',
      }),
    });

    if (!upstream.ok || !upstream.body) {
      const detail = await upstream.text().catch(() => '');
      let code = '';
      try { const parsed = JSON.parse(detail) as { code?: unknown; error?: { code?: unknown } }; code = String(parsed.code ?? parsed.error?.code ?? ''); } catch { /* ignore */ }
      return Response.json(
        { error: `YarnGPT returned HTTP ${upstream.status}${code ? ` ${code}` : ''}; MP3 fallback is unavailable.` },
        { status: 502 },
      );
    }

    const contentType = upstream.headers.get('content-type') ?? '';
    if (contentType && !/^(audio\/|application\/octet-stream)/i.test(contentType)) {
      // Consume the error body without echoing potentially sensitive provider details.
      await upstream.body.cancel();
      return Response.json({ error: 'YarnGPT did not return streamed MP3 audio.' }, { status: 502 });
    }

    return new Response(upstream.body, {
      status: 200,
      headers: {
        'content-type': contentType || 'audio/mpeg',
        'cache-control': 'no-store',
        'x-harvestgate-provider': 'yarngpt',
      },
    });
  } catch {
    return Response.json(
      { error: 'YarnGPT is unreachable; use the offline browser-speech fallback or typed reply.' },
      { status: 502 },
    );
  }
}
