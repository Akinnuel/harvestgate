Implement live voice-to-voice in HarvestGate. Read V2_PLAN.md. Keys already in Vercel env: GEMINI_API_KEY, YARNGPT_API_KEY. Never hardcode, print, or commit keys. Dummy data labelled. No fake claims.
1. Gemini Live primary: model gemini-4-live via Live API WebSocket. Server route /api/voice/token mints ephemeral auth token using GEMINI_API_KEY (generativelanguage.googleapis.com v1alpha auth_tokens) so key never reaches browser; if ephemeral minting fails, return honest error, do NOT expose key.
2. Live call view: mic capture 16kHz PCM streaming, agent audio playback 24kHz, live transcript both sides with English translation line, language selector Yoruba/Hausa/Igbo/Pidgin, system instruction: HarvestGate agent calling tomato farmer, one short question at a time, baskets clarification (1 basket = 18kg), confirm quantity/day/cluster, speak farmer language.
3. Extraction record forms live from transcript via existing /api/extract; tonnes secured updates.
4. Latency meter: time from farmer speech end to first agent audio, shown honestly.
5. YarnGPT fallback: server route /api/voice/yarn using YARNGPT_API_KEY, POST https://api.yarngpt.ai/api/v1/streaming/conversation with voice required (adaora/zainab/osagie by language), target_language yo/ha/ig/pcm, stream mp3 back. Used for pre-generated greeting/backchannel and if Gemini fails. Note measured first-byte 3-5s in code comment.
6. Graceful states: mic denied, provider down, typed farmer reply fallback always available.
Verify npm run build. Commit logically. Do not deploy or push.
