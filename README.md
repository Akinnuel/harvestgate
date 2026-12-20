# HarvestGate

**Fireworks Ultra-fast Buildathon, Indie track, solo builder: Emmanuel, Nigerian industrial/production engineer**

HarvestGate is an agentic call-centre for food factories that depend on thousands of smallholder outgrowers. The plant sets its need and price bounds. Agents watch the farmers' harvest calendar, call farmers who are due, haggle inside the plant's bounds, confirm supply, and assign gate slots. The plant manager checks the supply verdict, peeps into a live conversation, and approves exceptions only.

Live demo: https://harvestgate-alpha.vercel.app/

> Dummy-data disclosure: every farmer, name, phone, call, transcript, tonnage, price, reward and receipt is synthetic; the disclosure lives here and in the demo narration, not plastered across the product UI. No real farmers, telephony, payments or personal data. Calls are a deterministic simulation with a labelled accelerated clock: the current week runs at 5× and the next-week background queue runs at 1× real time. Voice lines in the peep panel are requested from real TTS providers when keys are configured; if a provider fails, the panel says so instead of passing off a browser voice as the provider.

## Exact line of use

1. **Settings.** The plant sets weekly need (default 28t tomato), target price (₦145,000/t), haggle ceiling (₦165,000/t), loyalty reward (₦2,500) and gate hours (06:00 to 16:00). Agents may agree any price at or below the ceiling. Above the ceiling, the call escalates to the plant as a price exception and no tonnes are counted.
2. **Farmer sheet.** 1,000 dummy farmers with language, district, cluster, crop, planting and expected-harvest dates staggered across 365 days and 52 weeks, because real harvests never land at the same time. Rows are searchable, filterable, editable, and new rows can be added. The sheet sorts by nearest harvest date by default; past supplied farmers roll to their next yearly cycle. This week's due slice drives the campaign.
3. **Supply verdict.** Dashboard shows need, committed tonnes, gap and coverage, computed only from confirmed farmer rows. Seed rows start at 10.89t of 28t (38.9%, gap 17.11t); a fresh visitor joins mid-campaign with calls already closed and live, around **16.11t of 28t (57.5%, gap 11.89t)**, so the workspace is never a cold 38.9% start and never pre-completed.
4. **Call centre, auto-orchestrated.** No manual Run button. Coverage below the 85% gap trigger starts the campaign by itself; the plant can pause or resume. Four parallel agent lanes work the due-week queue: queued, ringing, in conversation, haggling, confirmed, partial, declined, unreachable, callback, conflict, escalated. Calls last 90 to 240 simulated seconds at **5×** labelled playback (about 18 to 48 real seconds each, and roughly 3 minutes for the full week campaign). When the current week completes, its verdict stays **Supply secured** and the same four lanes switch to the next-week background queue at **1× real time**, staggered across days. The calendar clock accelerates, the human conversation does not. Not everybody confirms.
5. **Haggling.** Farmer asks, agent counters at target, they settle at or below ceiling, or escalate. Agreed price, baskets, basket weight, tonnes, harvest day and gate slot write back to the farmer's sheet row.
6. **Peep into a live call.** "This is exactly how a conversation between the farmers and the agent look like." The plant eavesdrops; it does not act as the farmer and needs no microphone. Audio is enabled only when Peep is clicked, so hundreds of queued calls do not mean hundreds of audio streams or token bills. Transcript, English translation and the extraction record form beside the audio.
7. **Exceptions.** Only price above ceiling, quantity conflict, side-selling risk, transport support and unreachable escalation reach the plant. Approve or dismiss; the verdict moves accordingly.
8. **Operations.** Truckloads packed from confirmed rows, gate slots inside plant hours at max 8 arrivals per hour, side-selling watch, simulated loyalty ledger.
9. **Verdict moves for a reason, continuously.** If primary calls stop below 95%, the agent continues into the backup calendar queue, pulling early harvests forward, until supply is satiable or the queue is exhausted. Verified run: 15 primary due-week calls reach 25.33t, 90.5%; 4 backup gap-fill calls finish at **27.68t of 28t, 98.9%**, gap 0.32t, verdict "Supply secured". A completed week is never reset: background outcomes accumulate in separate next-week records/verdict/history, and the dashboard shows the current secured verdict beside next-week securing progress. The verdict only transitions at the persisted 7-day week boundary (`weekStartedAt`), carrying the previous secured tonnes into history. Reproduce with `node scripts/verify-verdict.mjs` and `node scripts/verify-continuous.mjs`.

## Voice

Provider split judged by ear per language, elder respect register throughout: greet properly, ask after family before business, stay strictly on the supply point, close with thanks and a blessing.

- **Spitch** for Yoruba TTS, tone-marked elder register, Sade and Segun voices.
- **YarnGPT** for Hausa, Igbo and Nigerian Pidgin TTS.
- **Gemini Live** wiring remains in the codebase for live voice-to-voice, ephemeral server-minted token, 16kHz in, 24kHz out; the plant-facing path is peep, which needs no microphone.
- Peep uses different agent and farmer voices. Provider failure shows an honest unavailable state. No system or browser voice is presented as a provider.

Known voice limit: Yoruba quality still needs fine-tuning on Nigerian agricultural speech, basket quantities, dates and code-switching, with native-speaker tonal review. That partnership is part of the ask.

## How it was built

Built during build week with **Fireworks Nexus Auto (open and closed models) through Codex**, directed by Emmanuel on product, design, realism and voice quality. Nexus built the codebase; small surgical fixes and planning docs were hand-written and are disclosed. AI assistance is disclosed in the submission.

Design: warm cream, deep harvest green, rounded cards, one focal number per card, mobile-first at 390px with bottom navigation. Not black-and-red manufacturing software; this is agriculture. Tomato red is a tiny alert accent only.

## Run locally

```bash
npm install
npm run dev
```

Open http://localhost:3000. Production check: `npm run build`, then `npm run start`. Verdict arithmetic check: `node scripts/verify-verdict.mjs`. Continuous recurrence check: `node scripts/verify-continuous.mjs`.

The app runs with no keys; voice providers and persistence degrade honestly. Optional environment, copy `.env.example` to `.env.local`, never commit real values:

```bash
FIREWORKS_API_KEY=        # optional extraction, deterministic fallback otherwise
GEMINI_API_KEY=           # Gemini Live secondary mode
YARNGPT_API_KEY=          # Hausa/Igbo/Pidgin TTS
SPITCH_API_KEY=           # Yoruba TTS
NEXT_PUBLIC_SUPABASE_URL=       # optional per-visitor persistence
NEXT_PUBLIC_SUPABASE_ANON_KEY=  # run supabase/schema.sql first
```

Persistence: every visitor gets their own seeded workspace, so a judge can walk in at any time as the plant manager and the agents are already mid-campaign. State is kept per visitor in browser localStorage, with an optional Supabase row per visitor (`visitor-<uuid>`, see `supabase/schema.sql`) when configured; there is no shared demo row for visitors to overwrite. A returning visitor's current week advances at 5×; a completed week keeps its secured verdict while the background queue works next week's due farmers at 1× real time. The verdict transitions only at the persisted 7-day week boundary, with the previous secured tonnes retained in history; background calls, records, exceptions and history are persisted with defensive normalization for older saved states. Use Reset workspace for a clean mid-work restart before recording.

## Demo walkthrough

1. Open the live link (or Reset workspace). Dashboard verdict: mid-campaign around 57.5%, gap 11.89t, with calls already closed and live lanes running in your own seeded workspace.
2. Settings: need 28t, target ₦145,000/t, ceiling ₦165,000/t. Agents haggle inside these bounds.
3. Farmer sheet: 1,000 farmers across the year calendar, nearest harvest first, this week due slice driving the queue.
4. Call centre: four lanes working the queue, mixed outcomes, haggling states, exceptions forming. After the current week closes at Supply secured, the same lanes go live on the next-week background queue.
5. Peep one live call and listen. Transcript, translation, extraction, agreed price.
6. Approve one exception. Operations: truckloads, gate slots, loyalty ledger.
7. Back to verdict: 98.9%, Supply secured. Wait for the current week to complete; the verdict stays Supply secured while next-week securing progress builds beside it. Refresh; state persists and background work resumes.

## Known limits

- Deterministic simulated calls and outcomes, no real telephony, farmers or payments. Real deployment needs a Nigerian voice number and minutes partner, for example Africa's Talking, plus consent and recording rules.
- Peep transcript lines are templated to the extraction; native-speaker review is pending, Yoruba especially.
- Risk scores and expected recovery are transparent heuristics, not calibrated probabilities.
- Truck packing is a local heuristic, not a vehicle-routing solver.
- Workspaces are per visitor; never store real data in a demo workspace. The optional Supabase visitor-row policies in `supabase/schema.sql` must be applied in the Supabase dashboard before visitor rows sync there; localStorage is authoritative until then.
- Peep is the centrepiece precisely so the plant needs no mic; peep audio itself should be ear-checked on the recording device before the demo take.

## Prior concept disclosure

The broad outgrower-coordination concept was previously explored in a Nigerian food-manufacturing challenge. HarvestGate the product, codebase, call-centre orchestration, farmer calendar, haggling logic, voice flow and demo were built new during the Fireworks Ultra-fast Buildathon build week.
