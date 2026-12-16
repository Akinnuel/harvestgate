export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const DEFAULT_MODEL = 'gemini-flash-latest';

export async function POST(request: Request) {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    return Response.json({ error: 'Translation is unavailable: GEMINI_API_KEY is not configured.' }, { status: 503 });
  }

  let body: { text?: unknown; language?: unknown };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return Response.json({ error: 'Invalid translation request.' }, { status: 400 });
  }

  const text = typeof body.text === 'string' ? body.text.trim().slice(0, 1000) : '';
  const language = typeof body.language === 'string' ? body.language : '';
  if (!text || !/^(Yoruba|Hausa|Igbo|Pidgin)$/.test(language)) {
    return Response.json({ error: 'text and language are required.' }, { status: 400 });
  }

  try {
    const model = process.env.GEMINI_TRANSLATE_MODEL ?? DEFAULT_MODEL;
    const response = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-goog-api-key': apiKey,
      },
      body: JSON.stringify({
        contents: [
          {
            role: 'user',
            parts: [{ text: `Translate this ${language} phone-call line into concise English. Return only the translation.\n\n${text}` }],
          },
        ],
        generationConfig: { temperature: 0, maxOutputTokens: 120 },
      }),
    });

    if (!response.ok) {
      return Response.json({ error: `Translation provider returned HTTP ${response.status}.` }, { status: 502 });
    }
    const payload = (await response.json()) as {
      candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
    };
    const translation = payload.candidates?.[0]?.content?.parts
      ?.map((part) => part.text ?? '')
      .join(' ')
      .trim();
    if (!translation) {
      return Response.json({ error: 'Translation provider returned no text.' }, { status: 502 });
    }
    return Response.json({ english: translation.slice(0, 1000) }, { headers: { 'cache-control': 'no-store' } });
  } catch {
    return Response.json({ error: 'Translation failed.' }, { status: 502 });
  }
}
