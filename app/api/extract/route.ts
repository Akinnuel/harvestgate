import { NextResponse } from 'next/server';
import type { Farmer, SupplyRecord } from '@/lib/types';

interface ExtractBody {
  farmer: Farmer;
  answers: {
    crop: string;
    quantityKind: '' | 'tonnes' | 'baskets';
    baskets: number;
    basketKg: number;
    tonnes: number;
    basketConfirmed: boolean;
    windowDay: number;
    gatePreference: string;
  };
  existingTonnes?: number;
  existingRecordId?: string;
  transcript?: Array<{ speaker: string; english: string; local?: string }>;
}

function deterministicExtract(body: ExtractBody, mode: 'fireworks' | 'deterministic'): SupplyRecord {
  const { farmer, answers } = body;
  const crop = (answers.crop || 'Tomato').trim() || 'Tomato';
  const basketTonnes = Number(((answers.baskets * answers.basketKg) / 1000).toFixed(3));
  let tonnes = 0;
  let confidence = 0.48;
  const notes: string[] = [];

  if (answers.quantityKind === 'tonnes' && Number.isFinite(answers.tonnes) && answers.tonnes > 0) {
    tonnes = Number(answers.tonnes.toFixed(2));
    confidence = 0.94;
    notes.push('Farmer stated quantity directly in tonnes.');
  } else if (answers.quantityKind === 'baskets') {
    if (answers.basketConfirmed && answers.basketKg > 0) {
      tonnes = basketTonnes;
      confidence = 0.91;
      notes.push(`Farmer confirmed ${answers.baskets} baskets × ${answers.basketKg}kg = ${basketTonnes.toFixed(3)}t.`);
    } else {
      tonnes = 0;
      confidence = 0.42;
      notes.push('Baskets were mentioned but conversion was not confirmed. No tonnage is counted until human review.');
    }
  } else {
    tonnes = 0;
    confidence = 0.38;
    notes.push('Quantity was missing or unparsable.');
  }

  const validWindow = Number.isFinite(answers.windowDay) && answers.windowDay >= 1 && answers.windowDay <= 14;
  if (!validWindow) {
    confidence = Math.min(confidence, 0.45);
    notes.push('Harvest day was incomplete; defaulting to cluster review.');
  }

  const existingTonnes = Number(body.existingTonnes ?? NaN);
  const hasExisting = Number.isFinite(existingTonnes);
  const quantityDiffers = hasExisting && Math.abs(existingTonnes - tonnes) > 0.01;
  const duplicateExact = hasExisting && !quantityDiffers;

  let status: SupplyRecord['status'] = confidence >= 0.75 ? 'confirmed' : 'needs_review';
  if (quantityDiffers) {
    status = 'conflict';
    confidence = Math.min(confidence, 0.62);
    notes.push(`Duplicate call gave a different quantity (${existingTonnes.toFixed(2)}t versus ${tonnes.toFixed(2)}t). Excluded from supply until resolved.`);
  } else if (duplicateExact) {
    status = 'needs_review';
    confidence = Math.min(confidence, 0.7);
    notes.push('Exact duplicate confirmation. Existing record remains the counted source; this call is queued as a non-counting duplicate.');
  }

  const harvestDay = validWindow ? answers.windowDay : farmer.harvestWindow.startDay;
  return {
    id: `SR-CALL-${Date.now().toString(36).toUpperCase()}`,
    farmerId: farmer.id,
    farmerName: farmer.dummyName,
    clusterId: farmer.clusterId,
    clusterName: farmer.clusterName,
    district: farmer.district,
    crop,
    tonnes,
    harvestDay,
    windowLabel: `D+${harvestDay}`,
    language: farmer.language,
    confidence: Number(confidence.toFixed(2)),
    status,
    source: 'call',
    extractionMode: mode,
    notes,
    duplicateOf: body.existingRecordId,
    previousTonnes: quantityDiffers ? existingTonnes : undefined,
    basketConfirmed: answers.quantityKind === 'baskets' ? answers.basketConfirmed : undefined,
    createdAt: Date.now(),
  };
}

async function fireworksExtract(body: ExtractBody): Promise<SupplyRecord> {
  const apiKey = process.env.FIREWORKS_API_KEY;
  if (!apiKey) throw new Error('FIREWORKS_API_KEY not set');
  const model = process.env.FIREWORKS_MODEL ?? 'accounts/fireworks/models/llama-v3p1-8b-instruct';
  const response = await fetch('https://api.fireworks.ai/inference/v1/chat/completions', {
    method: 'POST',
    headers: {
      authorization: `Bearer ${apiKey}`,
      'content-type': 'application/json',
    },
    body: JSON.stringify({
      model,
      temperature: 0,
      max_tokens: 350,
      messages: [
        {
          role: 'system',
          content:
            'You extract agricultural phone-call data into strict JSON. Never convert baskets to tonnes unless basketKg is supplied and basketConfirmed is true. Return only JSON with keys crop, tonnes, harvestDay, confidence, status. status must be confirmed, needs_review, or conflict.',
        },
        {
          role: 'user',
          content: JSON.stringify({
            farmerId: body.farmer.id,
            language: body.farmer.language,
            cluster: body.farmer.clusterName,
            answers: body.answers,
            existingTonnes: body.existingTonnes ?? null,
            transcript: body.transcript ?? [],
          }),
        },
      ],
    }),
  });
  if (!response.ok) throw new Error(`Fireworks API ${response.status}`);
  const payload = await response.json();
  const text = payload?.choices?.[0]?.message?.content;
  if (typeof text !== 'string') throw new Error('Fireworks response missing content');
  const jsonText = text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1);
  const modelRecord = JSON.parse(jsonText) as {
    crop?: string;
    tonnes?: number;
    harvestDay?: number;
    confidence?: number;
    status?: string;
  };
  const fallback = deterministicExtract(body, 'fireworks');
  const allowedStatus = modelRecord.status === 'confirmed' || modelRecord.status === 'needs_review' || modelRecord.status === 'conflict';
  return {
    ...fallback,
    crop: modelRecord.crop ?? fallback.crop,
    tonnes: Number.isFinite(modelRecord.tonnes) ? Number(modelRecord.tonnes) : fallback.tonnes,
    harvestDay: Number.isFinite(modelRecord.harvestDay) ? Number(modelRecord.harvestDay) : fallback.harvestDay,
    confidence: Number.isFinite(modelRecord.confidence) ? Number(modelRecord.confidence) : fallback.confidence,
    status: allowedStatus ? (modelRecord.status as SupplyRecord['status']) : fallback.status,
    windowLabel: `D+${Number.isFinite(modelRecord.harvestDay) ? Number(modelRecord.harvestDay) : fallback.harvestDay}`,
  };
}

export async function POST(request: Request) {
  try {
    const body = (await request.json()) as ExtractBody;
    if (!body?.farmer?.id || !body.answers) {
      return NextResponse.json({ error: 'farmer and answers are required' }, { status: 400 });
    }
    let record: SupplyRecord;
    let mode: 'fireworks' | 'deterministic';
    if (process.env.FIREWORKS_API_KEY) {
      try {
        record = await fireworksExtract(body);
        mode = 'fireworks';
      } catch {
        record = deterministicExtract(body, 'deterministic');
        mode = 'deterministic';
        record.notes.push('Fireworks extraction failed; deterministic local fallback used.');
      }
    } else {
      record = deterministicExtract(body, 'deterministic');
      mode = 'deterministic';
    }
    return NextResponse.json({ ...record, extractionMode: mode });
  } catch {
    return NextResponse.json({ error: 'invalid request' }, { status: 400 });
  }
}
