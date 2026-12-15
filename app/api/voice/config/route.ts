import { NextResponse } from 'next/server';

export async function GET() {
  return NextResponse.json({
    geminiConfigured: Boolean(process.env.GEMINI_API_KEY),
    yarnConfigured: Boolean(process.env.YARNGPT_API_KEY),
  });
}
