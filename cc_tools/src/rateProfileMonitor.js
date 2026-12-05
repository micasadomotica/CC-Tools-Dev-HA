// Checks every few minutes whether the print launched by «Valorar perfil impresión»
// has finished and, if so, runs the task in "rate only" mode to rate it. It goes
// through the scheduler (runTaskNow), so it never overlaps another automation; a busy
// scheduler just means trying again on the next tick.
import { readConfig } from './storage.js';
import { RATE_PROFILE_ENABLED } from './retiredFeatures.js';

const CHECK_INTERVAL_MS = 5 * 60 * 1000;
const FIRST_CHECK_DELAY_MS = 10 * 60 * 1000;

let timer = null;

export function startRateProfileMonitor(runTaskNow) {
  stopRateProfileMonitor();
  if (!RATE_PROFILE_ENABLED) return;
  timer = setInterval(() => {
    checkPendingRateProfile(runTaskNow).catch((error) => console.error('[rate-profile-monitor]', error.message));
  }, CHECK_INTERVAL_MS);
  timer.unref?.();
}

export function stopRateProfileMonitor() {
  if (timer) clearInterval(timer);
  timer = null;
}

export function shouldCheckPendingRateProfile(config = {}, now = new Date()) {
  if (!RATE_PROFILE_ENABLED) return false;
  const pending = config.tasks?.rateMake?.pending;
  if (!pending?.taskId) return false;
  if (config.migrationReview?.required || config.automationHealth?.state === 'paused') return false;
  const launchedAt = Date.parse(pending.launchedAt || '') || 0;
  return now.getTime() - launchedAt >= FIRST_CHECK_DELAY_MS;
}

export async function checkPendingRateProfile(runTaskNow) {
  const config = await readConfig();
  if (!shouldCheckPendingRateProfile(config)) return { status: 'idle' };
  try {
    return await runTaskNow('rateMake', 'monitor', { rateOnly: true });
  } catch (error) {
    if (error.code === 'TASK_ALREADY_RUNNING') return { status: 'busy' };
    throw error;
  }
}
