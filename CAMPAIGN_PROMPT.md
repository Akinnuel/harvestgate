Improve HarvestGate agent campaign depth only. Read V2_PLAN.md first. Keep cream/green design, dummy data labelled, no fake telephony/voice claims.
1. Agent reasoning lines per call decision: gap district, harvest window, risk, expected tonnes.
2. Follow-up retries: unreachable farmers get aggregator escalation then one retry later in campaign; conflicts get clarification task.
3. Verdict moves live: as campaign confirms tonnes, coverage % and gap update in home verdict and agent view; tonnes secured today counter.
4. Exceptions queue: only true approvals (price/reward, conflict, side-selling intervention) with approve/dismiss updating state.
5. Deterministic demo seed mode (?demo=1) so campaign sequence is identical every run for video.
6. Loading/empty/error states for campaign and call views; voice provider failure fallback message honest.
Verify: npm run build passes. Commit in small logical commits. Do not deploy, do not push.
