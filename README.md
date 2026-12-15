# HarvestGate v2

**Fireworks Ultra-fast Buildathon — Indie track — solo builder: Emmanuel (Nigerian industrial/production engineer)**

HarvestGate is a mobile-first operations surface for a tomato-paste plant that needs to answer one question before 06:00: **will we have supply?** In v2, the factory does almost nothing. It checks the verdict and approves genuine ambiguity; the agent plans the call campaign, confirms harvests, aggregates trucks, assigns gate slots, and intervenes on side-selling risk.

> **Dummy-data disclosure:** every farmer, name, phone, call, voice line, transcript, tonnage, reward, and receipt is synthetic. There are no real farmers or personally identifying data, no real telephony, no payment provider, and no live voice provider connection in this build.

## v2 product shape

1. **Home — Supply verdict.** The first screen gives the answer: 14-day demand, committed tonnes, coverage percentage, and the remaining gap. Beside it are agent status (campaign state, calls, outcomes, tonnes secured today), the human-only exception queue, and tomorrow’s gate arrivals.
2. **Agent run.** One **Run agent** press starts an autonomous, timed campaign. The feed shows plain reasoning lines: why a district is selected, why a farmer is next, and how harvest windows, truck completion, and side-selling risk affect the order. Outcomes stream in as confirmed tonnes, unreachable farmers escalated to aggregators, conflicts, and risk interventions. The presenter does not click through farmers.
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

The dataset does not persist after refresh. This is intentional for a safe, repeatable demo.

## Voice provider plan

The UI has a provider abstraction behind server-side environment flags. Keys are never sent to the browser.

- **Gemini Live adapter (`GEMINI_API_KEY`):** stub for a persistent native-audio WebSocket. TODO: stream mic frames continuously, play incoming audio chunks, use partial transcripts and aggressive end-of-speech detection.
- **YarnGPT adapter (`YARNGPT_API_KEY`):** stub for Nigerian-language STT/TTS. TODO: streamed partial transcripts, first-sentence TTS, and language selection by farmer profile.
- **Offline demo adapter:** always available and honestly labelled. It plays the committed pre-generated Yoruba WAV files, falls back to browser `speechSynthesis`, and accepts typed/simulated farmer replies.

No provider is represented as live when it is not. Until a provider adapter is actually implemented, the call window is labelled **offline demo**, even if an environment key exists.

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

Optional keys:

```bash
cp .env.example .env.local
# FIREWORKS_API_KEY: optional model extraction
# GEMINI_API_KEY / YARNGPT_API_KEY: currently configure provider flags only;
# the adapter integrations remain explicit TODOs.
```

The app is fully usable with no keys. Do not deploy this repository as if it were production.

## Demo walkthrough

1. Start on **Home** at phone width. Read the verdict aloud: demand, committed, coverage, gap.
2. Show the human exception queue and explain that only ambiguity that changes counted supply reaches a human.
3. Open **Agent**, press **Run agent** once, and do not touch the farmers. Let the reasoning and outcomes stream.
4. Return to **Home** to show tonnes secured and the updated exception queue.
5. Open **Live call**, start the offline demo call, use 24 baskets and 18kg, and confirm the read-back. Show the extraction record forming beside the transcript and the provider disclosure.
6. Open **Operations**, select D+1, show trucks, the gate ceiling, risk interventions, and one simulated loyalty reward.

## Known limits

- The autonomous campaign is a deterministic timed simulation, not real telephony.
- Gemini Live and YarnGPT adapters are not integrated; they intentionally fail with clear TODO messages rather than pretending to connect.
- Offline voice uses pre-generated Yoruba WAV files and browser speech. Other languages use browser speech or text. Farmer replies are typed/simulated.
- Browser speech recognition support varies and is not a production STT path.
- Generated Yoruba speech has not been reviewed by native speakers.
- Deterministic extraction confidence is not a calibrated probability.
- Truck scheduling is a local packing/smoothing heuristic, not a vehicle-routing solver.
- Risk scores and expected recovered tonnes are transparent heuristic estimates.
- Loyalty rewards are local state transitions only; no wallet or payment provider is touched.
- The seed dataset is fixed and resets on refresh.

## Prior concept disclosure

The broad outgrower coordination concept was previously developed for the **Build for GB Naija challenge**. This HarvestGate product, codebase, v2 data model, screens, agent campaign, extraction flow, voice abstraction, trucking logic, and demo were built new during the Fireworks Ultra-fast Buildathon build week.
