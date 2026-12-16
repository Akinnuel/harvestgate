export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const ALLOWED_VOICES = new Set(['sade', 'segun']);
const MAX_TEXT_LENGTH = 500;

// Spitch is wired only for the Yoruba lines that Emmanuel judged better than
// YarnGPT. The proxy streams MP3 through without buffering the complete clip.
export async function POST(request: Request) {
  const apiKey = process.env.SPITCH_API_KEY;
  if (!apiKey) {
    return Response.json(
      { error: 'Spitch is unavailable: SPITCH_API_KEY is not configured.' },
      { status: 503 },
    );
  }

  let body: { text?: unknown; voice?: unknown; language?: unknown };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return Response.json({ error: 'Invalid Spitch request.' }, { status: 400 });
  }

  const text = typeof body.text === 'string' ? body.text.trim().slice(0, MAX_TEXT_LENGTH) : '';
  const voice = typeof body.voice === 'string' ? body.voice.toLowerCase() : '';
  const language = typeof body.language === 'string' ? body.language.toLowerCase() : '';
  if (!text || !ALLOWED_VOICES.has(voice) || language !== 'yoruba') {
    return Response.json(
      { error: 'text, voice (sade or segun), and language=yoruba are required.' },
      { status: 400 },
    );
  }

  try {
    const upstream = await fetch('https://api.spitch.app/v1/speech', {
      method: 'POST',
      headers: {
        authorization: `Bearer ${apiKey}`,
        'content-type': 'application/json',
        accept: 'audio/mpeg',
      },
      body: JSON.stringify({
        text,
        voice,
        language: 'yo',
        format: 'mp3',
      }),
    });

    if (!upstream.ok || !upstream.body) {
      // Do not echo the upstream body: provider diagnostics can be key-adjacent.
      await upstream.body?.cancel().catch(() => undefined);
      return Response.json(
        { error: `Spitch returned HTTP ${upstream.status}; Yoruba MP3 is unavailable.` },
        { status: 502 },
      );
    }

    const contentType = upstream.headers.get('content-type') ?? '';
    if (contentType && !/^(audio\/|application\/octet-stream)/i.test(contentType)) {
      await upstream.body.cancel();
      return Response.json({ error: 'Spitch did not return streamed MP3 audio.' }, { status: 502 });
    }

    return new Response(upstream.body, {
      status: 200,
      headers: {
        'content-type': contentType || 'audio/mpeg',
        'cache-control': 'no-store',
        'x-harvestgate-provider': 'spitch',
      },
    });
  } catch {
    return Response.json(
      { error: 'Spitch is unreachable; use YarnGPT or the offline Yoruba fallback.' },
      { status: 502 },
    );
  }
}
