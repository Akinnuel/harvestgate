Read V2_PLAN.md. Emmanuel ear-judged Spitch Yoruba better than YarnGPT. Wire Spitch as Yoruba TTS provider.
1. Server route /api/voice/spitch using SPITCH_API_KEY env (never hardcode/print/commit). POST https://api.spitch.app/v1/speech Bearer, body {text, voice, language, format:'mp3'}, stream audio back. Voices: Yoruba sade default, segun alternate. Honest 503 if key not configured.
2. Live call: Yoruba greeting/backchannel/fallback speech tries Spitch first, then YarnGPT, then offline. Other languages unchanged. Provider card shows Spitch Yoruba status from /api/voice/config (add spitchConfigured).
3. Respect elder register in all fixed lines.
Build passes, commit logically, do not deploy/push.
