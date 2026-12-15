# HarvestGate

**Fireworks Ultra-fast Buildathon — Indie track — solo builder: Emmanuel (Nigerian industrial/production engineer)**

HarvestGate is a single-page Next.js operational demo for a tomato-paste plant coordinating rural, non-literate smallholders over ordinary phone networks. It shows how an agentic coordinator can turn basic-phone conversations into structured supply, cluster-level truckloads, hourly factory-gate slots, and instant loyalty incentives.

> **Dummy-data disclosure:** everything is synthetic. There are no real farmers, phone numbers, calls, wallets, payments, crops, contracts, tonnes, or personally identifying data. Names and receipts include dummy labels, and no paid service, telephony provider, or payment provider is required.

## Problem

A 60t/day food factory depending on thousands of small, rural outgrowers faces three compounding failures:

1. **Uncoordinated harvest forecasting.** Non-literate farmers do not use forms or apps; the plant discovers shortages after harvest.
2. **Contract side-selling.** Delayed payments, weak confirmation, and spot-price gaps push farmers toward informal buyers.
3. **Factory-gate bottlenecks.** Aggregators arrive when they can, creating overloaded morning slots and idle afternoon capacity.

## Solution

HarvestGate is an agentic phone-first coordinator:

- Calls smallholders in Yoruba, Hausa, Pidgin, or Igbo using a presenter-controlled outbound-call simulation.
- Asks one plain-language question at a time and shows the local-language line beside the English transcript.
- Safely handles **baskets, not tonnes**: it asks for basket weight, displays the conversion, and records tonnage only after the farmer confirms.
- Extracts every call into a structured supply record with crop, tonnes, harvest window, cluster, confidence, and status.
- Holds low-confidence records for human review; duplicate calls with different quantities become conflicts and are not double-counted.
- Escalates unreachable farmers to their cluster aggregator after two simulated attempts.
- Groups confirmed harvests by cluster/day into roughly 10t truckloads and assigns hourly 06:00–16:00 gate slots with a maximum of eight trucks per slot.
- Ranks side-selling risk and recommends pull collection forward, transport support, backup aggregation, or a loyalty reward with expected recoverable tonnes.
- Issues a simulated instant mobile-money reward and tracks a sent/settled receipt state.

The demo starts on the factory view so the operational problem is visible before the agentic solution is demonstrated.

## How Nexus/Fireworks was used

- **Nexus/Codex agent:** used during this build session to interpret the brief, make implementation decisions, scaffold the app, author the TypeScript data model and UI, implement the extraction API, run the production build, diagnose type errors, and commit in focused steps.
- **Fireworks AI:** the server-side `/api/extract` route uses a Fireworks-hosted LLM when `FIREWORKS_API_KEY` is present. The model is constrained to return a small JSON record and must never convert baskets to tonnes without a confirmed basket weight. If the key is absent, the request fails, or the response is malformed, HarvestGate automatically uses the deterministic local extraction path. This keeps the demo usable without paid services or network access.
- **Default demo mode:** no API key is needed. The deterministic fallback is active.

## Voice model choice and Igbo limitation

- HarvestGate attempts free **Meta MMS-TTS via Transformers.js in the browser** for:
  - Yoruba: `Xenova/mms-tts-yor`
  - Hausa: `Xenova/mms-tts-hau`
  - Nigerian Pidgin: `Xenova/mms-tts-pcm`
- If browser model loading or playback fails, it falls back to the browser's built-in `speechSynthesis`.
- If that is unavailable, the transcript remains fully usable in text-only mode. Voice can never block or break the demo.
- **Igbo limitation:** this bundle does not include an Igbo MMS model from the referenced Xenova collection. Igbo therefore uses browser `speechSynthesis`, then text-only fallback. The local-language text is always displayed, so the demo remains language-inclusive even when no suitable free TTS model exists.

MMS model weights load on demand from Hugging Face in the presenter's browser. No audio is recorded or uploaded.

## Seed story

The dummy seed represents:

- One tomato-paste plant with 60t/day intake.
- A 14-day demand schedule of 45–60t/day, approximately 720t total.
- Committed supply starting near 68% of demand.
- Gaps concentrated in Kano North and Warri South.
- 120 dummy farmers across 4 districts and 12 clusters of 10.
- One aggregator per cluster.
- Farmer attributes include dummy name, cluster, district, phone type, preferred language, farm-size band, expected yield between 0.8–3.5t, harvest window, contract status, payment-history flag, last confirmation, and side-selling risk indicators.
- Gate slots from 06:00 to 16:00 hourly, maximum eight trucks per slot.
- 10t target truckloads.

## Product decisions

- A single-page app with five views was chosen over separate routes for a fast, controlled three-minute demo.
- No charting library is used; the factory chart is lightweight SVG to keep the bundle small and the layout dense.
- No real phone numbers are generated or stored.
- The call is presenter-controlled rather than using a telephony API, satisfying the no-real-telephony constraint while preserving the operational transcript and extraction flow.
- Conflict handling is explicit: a later different quantity puts both relevant rows outside the confirmed count until a reviewer chooses one.
- A 10t truck target is used because the prompt allows an example of 10t trucks; partial loads are visible instead of being hidden.
- Gate allocation spreads cluster/day loads across available hours and marks full slots in signal red.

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

Optional Fireworks extraction:

```bash
cp .env.example .env.local
# Add FIREWORKS_API_KEY and optionally FIREWORKS_MODEL, then restart the server.
```

The app remains fully functional if `.env.local` is not present.

## Deploy to Vercel

1. Push this repository to GitHub.
2. Import the repository in Vercel.
3. Keep the default Next.js build settings:
   - install: `npm install`
   - build: `npm run build`
4. Do **not** add `FIREWORKS_API_KEY` for the free demo deploy unless you want server-side model extraction.
5. Deploy.

No Vercel cron, database, Redis, queue, telephony integration, or payment integration is required.

## Three-minute demo walkthrough

### 0:00–0:35 — Factory control room

1. Start on **Factory**.
2. Point out the 14-day demand outline, committed-supply fill, and the roughly 32% gap.
3. Explain that Kano North and Warri South carry the concentrated shortfall.
4. Show tomorrow's hourly gate board and the 8-truck/slot ceiling.
5. Say: “This is not an app for farmers to type into; it is a plant-side coordination surface.”

### 0:35–1:35 — One phone call

1. Open **Farmer call**.
2. Select a Kano North farmer and press **Dial dummy farmer**.
3. Let the local-language line and optional MMS voice play; explain that browser speech is a fallback, not a dependency.
4. Answer the first question.
5. For quantity, deliberately choose **24 baskets**.
6. Highlight the clarifying question about basket weight, select **18 kg**, then **confirm** the 0.432t conversion.
7. Select a harvest day and gate preference.
8. Show the extracted record beside the transcript: crop, tonnes, window, cluster, confidence, and status.
9. Say: “It never guesses basket weight, and it only writes tonnes after the farmer confirms.”

### 1:35–2:15 — Review, conflicts, and aggregation

1. Open **Supply records**.
2. If the selected farmer already had a record, show the conflict queue and explain that neither quantity counts until a human approves one.
3. Approve or reject the new row.
4. Open **Aggregation**.
5. Select a day and show cluster harvests packed into 10t trucks.
6. Show the slot board and the farmer IDs grouped on each manifest.
7. Say: “Small harvests become industrial loads before anyone drives to the gate.”

### 2:15–3:00 — Side-selling and reward

1. Open **Side-selling**.
2. Point out payment delay, missed confirmation, price-gap, and contract flags.
3. Use the ranked expected-tonnes column to justify intervention order.
4. Issue one simulated ₦ loyalty reward.
5. Show the receipt moving from **sent** to **settled**.
6. End with the footer disclosure: “Every farmer, call, and wallet receipt is dummy. No real telephony or payment provider is used.”

## Known limits

- No real outbound calls are made; the presenter chooses or types farmer answers.
- MMS-TTS may require a one-time browser model download and may be slow or unavailable on constrained networks.
- Igbo has no bundled MMS-TTS model and relies on browser speech or text.
- Extraction confidence is deterministic in fallback mode; it is not a calibrated machine-learning probability.
- Gate scheduling is a local smoothing heuristic, not a vehicle-routing solver.
- Risk scores and expected tonnes recovered are transparent heuristic dummy estimates.
- Mobile-money issuance is a simulated state transition only.
- The seed dataset is fixed and does not persist after a page refresh.
- Demand and committed supply are synthetic; the farmer expected-yield list is illustrative rather than an exact accounting source for baseline commitments.

## Prior concept disclosure

The broad outgrower coordination concept was previously developed for the **Build for GB Naija challenge**. This HarvestGate product, codebase, data model, screens, extraction flow, voice fallback design, trucking logic, and demo were built new during the Fireworks Ultra-fast Buildathon build week.
