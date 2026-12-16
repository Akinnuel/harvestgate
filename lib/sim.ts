export const CAMPAIGN_ACCELERATION = 20; // 1 real second ≈ 20 simulated seconds
export const MIN_CALL_SIM_SECONDS = 60;
export const MAX_CALL_SIM_SECONDS = 150;

export function formatSimClock(seconds: number): string {
  const total = Math.max(0, Math.round(seconds));
  const minutes = Math.floor(total / 60);
  const secs = total % 60;
  return `${String(minutes).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export function clampSimElapsed(simTime: number, startedAtSim: number, durationSim: number): number {
  return Math.max(0, Math.min(durationSim, simTime - startedAtSim));
}
