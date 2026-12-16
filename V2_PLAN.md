# HarvestGate v2 direction (Emmanuel, 2026-12-15)

v1 was a rushed scaffold, not the product. We have until Sun 20 Dec 23:59 PT. No rushing.

## Corrections
1. Voice: MMS not good enough. Use YarnGPT (Nigerian TTS+STT, Yoruba/Igbo/Hausa/Pidgin/English, free starter credits, API) as primary; Spitch as alternative to compare. Call must be LIVE voice-to-voice: farmer speaks into mic, STT transcribes, Fireworks LLM agent reasons and replies, TTS speaks back in the farmer's language. Pre-generated MMS audio only as offline fallback.
2. Mobile: proper mobile-first design, tested at real phone widths. Factory manager checks supply on a phone.
3. Agentic orchestration: factory does almost nothing. They set/check the requirement; the agent autonomously plans and runs the call campaign against farmers, follows up, negotiates windows, aggregates truckloads, assigns gate slots, flags side-selling risk and intervenes. Humans only see verdicts and approve exceptions.
4. Site needed VPN for Emmanuel in Nigeria; judges abroad likely fine, but keep deployment light and test loading weight.

## v2 shape
- Home: "Will we have supply?" verdict first: demand vs committed, gap, agent status (calls running/done, tonnes secured), exceptions needing approval.
- Agent run view: live campaign feed, agent deciding whom to call next and why, outcomes streaming in.
- Live call view: voice-to-voice with mic, transcript + translation, extraction forming in real time, baskets clarification by voice.
- Operations view: truckloads, gate slots, risk interventions, loyalty rewards.
- Mobile-first, dense, black/white/graphite/signal-red.

## Sequence
Tue: YarnGPT account + API test (TTS/STT latency, languages); v2 build session 1 (orchestration + mobile shell).
Wed: live voice loop end to end; Emmanuel tests on phone.
Thu: rest day per event schedule / polish, demo script.
Fri: showcase, submission form opens; record demo video.
Sat-Sun: buffer, final polish, flip repo public, submit before Sun 23:59 PT.

## Voice latency decision (2026-12-15)
Google option is Gemini Live API native audio (gemini-4-live): speech-to-speech in one WebSocket, no STT/LLM/TTS glue, claimed ~0.39s to first audio, ~0.6s felt in hands-on test, free tier exists. Hausa/Yoruba listed; Pidgin reportedly smooth, Yoruba accent reportedly poor (tonal risk). Google Chirp 3 HD TTS has no Nigerian languages, so not the answer.
Bake-off before locking: Gemini Live vs YarnGPT pipeline, judged by Emmanuel's ear per language + measured turn latency.
Latency rules either way: stream everything (mic frames up continuously, partial transcripts, LLM tokens streamed, TTS starts on first sentence), aggressive end-of-speech detection (~300-500ms silence), short agent replies, pre-generated greeting/backchannels ("mm", "okay") to mask thinking, warm persistent connection opened before call starts, server region closest to user, no per-turn connection setup.
Target: first audio back within ~700ms of farmer finishing; under 1s feels live, over 1.5s feels like a walkie-talkie.

## Telephony number (Emmanuel point 4, 2026-12-15)
Free real Nigerian number: effectively none. Cheapest real route is Africa's Talking Nigeria: regular number free setup on other telcos, NGN7,000/mo +VAT (MTN NGN6,000 setup, NGN10,000/mo), outgoing NGN15/min other telcos, NGN20 MTN, incoming NGN5/min. 100 farmers x 2min = NGN3,000-4,000 in minutes. Twilio: no Nigerian voice numbers, US number on $15 trial, calling Nigeria ~$0.23/min, foreign caller ID farmers may not answer. WhatsApp business-initiated calling excluded from +234 numbers, and needs smartphone/data anyway. Demo needs no number: browser live call + simulated dialling, disclosed. Ask in video: telecom/voice partner credits + fine-tuning.

## Voice respect register (Emmanuel ear judge, 2026-12-16)
YarnGPT Hausa and Igbo really good; Yoruba needs fine-tuning (supports fine-tuning ask). Agent must speak with respect as to an elder even if same age: Yoruba honorific e/ẹ forms, proper greetings before business, Hausa respectful address, Igbo nna/nne style respect, Pidgin sir/ma. No blunt first-name or peer tone. Apply to live system instruction and all fixed lines.

## Spitch Yoruba verdict (2026-12-16)
Emmanuel ear-judged Spitch Yoruba (Sade/Segun, tone-marked elder text) better than YarnGPT Yoruba. Warm latency ~1.3-3s vs YarnGPT 4.7s first byte. Provider split: Gemini Live conversation, Spitch Yoruba TTS, YarnGPT Hausa/Igbo strong. Spitch key in Secure Vault; app needs SPITCH_API_KEY in Vercel env.
