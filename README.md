# HarvestGate v2

**Fireworks Ultra-fast Buildathon — Indie track — solo builder: Emmanuel (Nigerian industrial/production engineer)**

HarvestGate is a mobile-first operations surface for a tomato-paste plant that needs to answer one question before 06:00: **will we have supply?** In v2, the factory does almost nothing. It checks the verdict and approves genuine ambiguity; the agent plans the call campaign, confirms harvests, aggregates trucks, assigns gate slots, and intervenes on side-selling risk.

> **Dummy-data disclosure:** every farmer, name, phone, call, voice line, transcript, tonnage, reward, and receipt is synthetic. There are no real farmers or personally identifying data, no real telephony, and no payment provider. Campaign calls are a simulated, accelerated sequence; no provider is represented as live unless it is actually connected.

## v2 product shape

1. **Home — Supply verdict.** The first screen gives the answer: 14-day demand, committed tonnes, coverage percentage, and the remaining gap. Beside it are agent status (campaign state, simulated clock, calls started/closed, live calls, outcomes, tonnes secured today), the human-only exception queue, and tomorrow’s gate arrivals.
2. **Agent run.** One **Run agent** press starts an autonomous, staggered parallel campaign. Every call decision shows the gap district, harvest window, side-selling risk, and expected tonnes. A live call timeline shows each active call’s elapsed simulated timer and stage progression; outcomes stream in only when the close stage completes.
3. **Live call.** A voice-to-voice call window with a mic control, local-language transcript and English translation, and the extraction record forming beside it. Basket quantities trigger a weight clarification; tonnes are written only after the farmer confirms the read-back.
4. **Operations.** Truckloads by cluster and day, the 06:00–16:00 gate board with a maximum of eight trucks per slot, ranked side-selling interventions with expected tonnes recovered, and simulated loyalty reward issuance.

The extraction API remains at `/api/extract`. It uses Fireworks when `FIREWORKS_API_KEY` is set and automatically falls back to the deterministic local extractor otherwise. Basket conversion remains safety-critical: no confirmed basket weight means no counted tonnage.

## v2 design rationale

The v1 black/red “factory control room” read as manufacturing/security software, not agriculture. v2 deliberately moves to a warm, calm fintech-dashboard direction:

- warm cream/off-white background;
- deep harvest green primary with soft green tints;
- rounded 16–24px cards and gentle shadows;
- one focal number per card (coverage, tonnes secured, expected recovery);
- aligned responsive grids, consistent padding, and readable type sizes;
- small status pills instead of heavy alerts;
- tomato red only as a tiny accent for alerts, conflict, full slots, and ripe-risk status;
- mobile-first at 390px: bottom navigation, no horizontal page overflow, and controls at or above 44px;
- desktop expands the same cards into a grid rather than introducing a different product.

No fixed pixel-width layout containers are used. Grids use `minmax(0, 1fr)` and mobile-first single columns; the only horizontally scrollable strip is the 14-day day picker, which is intentional and contained.

## Campaign realism (v2.2)

- **Call stages:** every campaign call carries all six stages in order: `ringing → greeting/respect → quantity → baskets clarification → day/gate → close`. Unreachable and callback calls keep the same stage structure and mark later stages as skipped with a reason.
- **Simulated duration:** each call lasts 60–150 simulated seconds and is displayed with an elapsed timer (`mm:ss / mm:ss simulated`). Playback is accelerated (1 real second ≈ 20 simulated seconds) and labelled as simulated time.
- **No instant confirmation:** a call’s outcome and supply record are written only when the close stage finishes. While a call is live, the UI shows the stage and timer but hides the outcome and tonnage.
- **Parallel and staggered:** up to two calls are live at once, with staggered starts (deterministic schedule). The call timeline shows both live calls side by side on wide screens and stacked on phones.
- **Outcome mix:** not every call confirms. The deterministic campaign includes confirmed, partial quantity, declined/side-sold, unreachable, callback later, conflict, and price/reward request outcomes.
- **Agent reactions:** a partial quantity triggers a gap search and gap-fill call; a decline/side-sell triggers a human risk intervention plus a replacement call; an unreachable farmer is escalated to the aggregator and retried later; a callback request is rescheduled and called back at the promised simulated time; conflicts open a clarification task; price/reward requests wait for human approval.
- **Per-call reasoning:** each call is preceded by a decision event carrying the gap district (coverage and tonnes short), harvest window (and days to close), risk score/label, and expected tonnes. The same decision is attached to the call event.
- **Live verdict:** as campaign outcomes write confirmed or partial records, coverage %, gap, district coverage, daily bars, and the **tonnes secured today** counter update on both Home and Agent. Pending approvals are held out of counted supply until a human approves them.
- **True-approval exception queue:** only price/reward requests, quantity conflicts, and side-selling interventions reach the human queue. **Approve** writes a confirmed record (and issues a simulated reward where applicable); **Dismiss** leaves the tonnes uncounted. Both move the item to the resolved list.
- **State handling:** campaign views have idle, planning/loading, running progress, empty, complete, and error/retry states. Call views have provider-config loading/error, call-connecting, transcript-empty, extraction loading/empty/error/retry, and honest voice-fallback notices.

## Persistence and demo modes

State (supply records, rewards, exceptions, campaign plan, simulated clock, processed events, and campaign state) survives refresh through a storage adapter:

- **Supabase REST (preferred):** if `NEXT_PUBLIC_SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_ANON_KEY` are set at build time, the app reads/writes the single jsonb row `id = 'demo'` in `public.harvestgate_state`. Run `supabase/schema.sql` first; it creates the table and demo-only RLS policies that allow the anon key to access only `id = 'demo'`.
- **localStorage fallback:** if those env vars are not set (or the Supabase request fails), state is saved in this browser under `harvestgate_state_v1`. The UI always labels which storage is active (Supabase persistence vs localStorage fallback) and never prints keys.
- **Reset demo:** the storage bar has a **Reset demo** button that clears persisted state and restores the seed dataset. It does not immediately re-save the seed; the next user action saves again.
- **Deterministic demo seed (`?demo=1`):** fixes campaign IDs and timestamps so the sequence and resulting state are identical every run for recording. In `?demo=1` mode, the page starts from the seed and does **not** overwrite persisted state until the campaign is run; after Run agent, the run state is persisted normally.

## Seed story

The deterministic dummy seed remains:

- one tomato-paste plant with roughly 60t/day intake;
- 120 dummy farmers;
- 4 districts (Ilorin West, Enugu East, Kano North, Warri South);
- 12 clusters of 10 farmers, each with an aggregator;
- a 14-day demand schedule of roughly 720t total;
- committed supply near 68% at startup, concentrated shortfalls in Kano North and Warri South;
- 10t target truckloads;
- hourly gate slots from 06:00 to 16:00, maximum eight trucks per slot.

## Voice provider plan

The UI has a provider abstraction behind server-side environment flags. Keys are never sent to the browser.

- **Gemini Live (`GEMINI_API_KEY`):** primary when configured. The server mints a one-use ephemeral token; the browser opens a Live WebSocket and streams 16 kHz mic PCM in / 24 kHz agent PCM out, with live input/output transcription.
- **YarnGPT (`YARNGPT_API_KEY`):** Nigerian-language TTS fallback via a server-side streaming MP3 proxy, strongest for Hausa and Igbo in our ear test. In this fallback the farmer reply is typed; the UI discloses that rather than claiming live STT.
- **Spitch (`SPITCH_API_KEY`):** Yoruba TTS provider, chosen after a same-line bake-off where its tone-marked elder-register Yoruba (Sade/Segun voices) beat YarnGPT on native-speaker ear judgment, at roughly 1.3-3s warm latency. Provider split is per language, judged by ear, not one model for all.
- **Offline demo voice:** always available and honestly labelled. Pre-generated Yoruba WAV files are used only when their manifest text matches the current line; otherwise browser `speechSynthesis` is used, and farmer replies are typed/simulated.

Fixed lines in `lib/voice-lines.json` use an elder respect register for every language: Yoruba `Ẹ`/`ẹ` honorific forms and household greetings before business, Hausa respectful address (`Sannu da girmamawa`, `ya kuke`), Igbo `nna`/`nne`-style elder address, and Pidgin `sir`/`ma` phrasing. The Gemini Live system instruction enforces the same respect register and the stage order.

### Fine-tuning / provider ask

For a real deployment, the preferred voice work is:

1. **YarnGPT fine-tuning** on Nigerian smallholder agricultural speech: tomato harvest vocabulary, basket/mudu quantities, tonnage read-backs, dates, gate times, and code-switching between Yoruba/Hausa/Igbo/Pidgin and English.
2. **Tonal-quality review** by native speakers, especially Yoruba, because quantity words can change meaning when tones flatten.
3. **Short-turn prosody:** brief confirmation phrases and backchannels that sound natural while the model is reasoning.
4. **Bake-off versus Gemini Live**, measuring first-audio latency and Emmanuel’s native-speaker judgment per language before locking the primary provider.
5. **Domain extraction fine-tuning** for Fireworks so spoken quantities, basket weights, dates, and conflicts are extracted consistently from messy speech.

## Run locally

```bash
npm install
npm run dev
```

Open <http://localhost:3000>.

Production check:

```bash
npm run build
npm run start
```

Optional keys (copy `.env.example` to `.env.local`; never commit real values):

```bash
# Server-only voice/extraction keys
# FIREWORKS_API_KEY=
# GEMINI_API_KEY=
# YARNGPT_API_KEY=

# Build-time persistence (optional; otherwise localStorage fallback is used)
# NEXT_PUBLIC_SUPABASE_URL=
# NEXT_PUBLIC_SUPABASE_ANON_KEY=
```

The app is fully usable with no keys. Do not deploy this repository as if it were production.

## Demo walkthrough

1. Start on **Home** at phone width. Read the verdict aloud: demand, committed, coverage, gap. Point out the storage label and **Reset demo** button.
2. Show the human exception queue and explain that only ambiguity that changes counted supply reaches a human.
3. Open **Agent**, press **Run agent** once, and do not touch the farmers. Watch the simulated clock, two staggered live calls with elapsed timers and stage chips (`ringing → greeting/respect → quantity → baskets clarification → day/gate → close`), and outcomes appearing only after close. Let the partial gap search, declined replacement call, unreachable retry, callback reschedule, conflict clarification, and price/reward approval stream. Use `?demo=1` for an identical deterministic sequence without overwriting saved state until run.
4. Return to **Home** to show coverage %, gap, district coverage, tonnes secured today, and the true-approval exception queue. Approve or dismiss one conflict, price/reward, or side-selling task and watch the verdict and resolved list update. Refresh to confirm state survives.
5. Open **Live call**, start the call (or the honest offline/YarnGPT fallback), use 24 baskets and 18kg, and confirm the read-back. Show the extraction record forming beside the transcript, the loading/empty/error states, and the provider disclosure.
6. Open **Operations**, select D+1, show trucks, the gate ceiling, risk interventions, and one simulated loyalty reward.

## Known limits

- The autonomous campaign is a deterministic timed simulation, not real telephony. Durations are simulated seconds played back at 20×; `?demo=1` makes IDs and timestamps deterministic as well.
- The human exception queue only contains price/reward, conflict, and side-selling approvals; basket ambiguity is handled as a `needs_review` record with the aggregator.
- Gemini Live, YarnGPT and Spitch require their server-side keys; without keys the app uses the disclosed offline/browser-speech fallback and typed replies.
- Pre-generated Yoruba WAV files were rendered from an earlier line set; they are only played when their manifest text exactly matches the current respectful line, otherwise browser speech is used.
- Browser speech recognition support varies and is not a production STT path.
- Deterministic extraction confidence is not a calibrated probability.
- Truck scheduling is a local packing/smoothing heuristic, not a vehicle-routing solver.
- Risk scores and expected recovered tonnes are transparent heuristic estimates.
- Loyalty rewards are local state transitions only; no wallet or payment provider is touched.
- Supabase RLS policies are demo-only and scoped to `id = 'demo'`; never store real or personal data in this table.

## Prior concept disclosure

The broad outgrower coordination concept was previously developed for the **Build for GB Naija challenge**. This HarvestGate product, codebase, v2 data model, screens, agent campaign, extraction flow, voice abstraction, trucking logic, and demo were built new during the Fireworks Ultra-fast Buildathon build week.
