import { NextResponse } from 'next/server';

export const dynamic = 'force-dynamic';

export async function GET() {
  return NextResponse.json(
    {
      geminiConfigured: Boolean(process.env.GEMINI_API_KEY),
      yarnConfigured: Boolean(process.env.YARNGPT_API_KEY),
      spitchConfigured: Boolean(process.env.SPITCH_API_KEY),
    },
    { headers: { 'cache-control': 'no-store' } },
  );
}
