import { sendTelegram } from './telegram.js';
import { readConfig, writeConfig, readRuns, appendRun } from './storage.js';
import { withAutomationBrowser, browserManagerState } from './browserManager.js';
import { observeCrealityPage, inspectCrealityPage } from './crealityDiagnostics.js';
import { readIncentiveProgressBatch, readApiIncentiveProgress } from './incentiveTasks.js';
import { readPointsSummary, readApiPointsSummary, mergePointsState } from './pointsCounter.js';
import { REWARD_TITLES, catalogEntries, dailyProgress, reconcileDailyPlans, reconcileLastComment, reconcileMakeNowCorrection, progressDay } from './dailyProgress.js';

import { updateTaskCatalog } from './taskCatalog.js';
import { apiReadPost } from './apiRead.js';

const MAX_AGE_MS = 5 * 60 * 1000;
let pending = null;
let pendingIncludesPoints = false;
let pendingFullHistory = false;
let taskReservations = 0;

// Reserve before the task's first await; a sync reading config must also yield.
export function pauseProgressSync() {
  taskReservations += 1;
  let released = false;
  return () => {
    if (!released) { released = true; taskReservations -= 1; }
  };
}

export async function waitForProgressSync(signal) {
  signal?.throwIfAborted();
  const current = pending;
  if (!current) return;
  await new Promise((resolve, reject) => {
    const abort = () => reject(signal.reason);
    signal?.addEventListener('abort', abort, { once: true });
    // Failed refreshes do not prevent an explicit task from trying its own page.
    current.then(resolve, resolve).finally(() => signal?.removeEventListener('abort', abort));
  });
  signal?.throwIfAborted();
}

export function progressSyncDue(config, now = new Date()) {
  const previous = config.dailyProgress || {};
  const timestamp = Date.parse(previous.lastAttemptAt || '');
  return !Number.isFinite(timestamp) || now.getTime() - timestamp >= MAX_AGE_MS
    || progressDay(config.timezone, new Date(timestamp)) !== progressDay(config.timezone, now);
}

export async function synchronizeDailyProgress(options = {}) {
  options = { includePoints: true, ...options };
  if (taskReservations) return { ok: false, busy: true };
  if (pending) {
    const compatible = (!options.includePoints || pendingIncludesPoints) && (!options.fullHistory || pendingFullHistory);
    if (compatible && !options.requireCatalog) return pending;
    const finished = await pending;
    if (compatible && finished.catalogChecked) return finished;
    return synchronizeDailyProgress(options);
  }
  const config = await readConfig();
  if (taskReservations) return { ok: false, busy: true };
  if (!options.force && !progressSyncDue(config)) return { ok: config.dailyProgress?.status === 'current', cached: true, error: config.dailyProgress?.error || '' };
  if (browserManagerState().mode !== 'idle') return { ok: false, busy: true, error: 'BROWSER_BUSY' };
  // No await between publishing the shared job and starting browser work.
  if (pending) return synchronizeDailyProgress(options);
  pendingIncludesPoints = Boolean(options.includePoints);
  pendingFullHistory = Boolean(options.fullHistory);
  pending = sync(config, options);
  try { return await pending; }
  finally { pending = null; pendingIncludesPoints = false; pendingFullHistory = false; }
}

async function sync(config, options) {
  const startedAt = new Date().toISOString();
  let points = null;
  let tasks = {};
  let progressError = null;
  let visibleCatalog = null;
  try {
    const titles = Object.entries(REWARD_TITLES).filter(([key]) => key !== 'rateMake').map(([, title]) => title);
    const needsMakeNow = config.tasks?.makeNow?.enabled === true;
    const apiRecords = await readApiIncentiveProgress(titles);
    if (apiRecords) for (const [key, title] of Object.entries(REWARD_TITLES)) if (apiRecords[title]) tasks[key] = apiRecords[title];
    if (options.includePoints) points = await readApiPointsSummary({ timezone: config.timezone, fullHistory: options.fullHistory === true });
    const checkin = await readApiCheckinProgress();
    if (checkin) tasks.creality = checkin;
    // Reuse the web visit for MakeNow. Otherwise check the daily section when
    // the API differs from the last web inventory and at least once per day.
    const hasAccount = Boolean(config.crealityProfile?.userId && titles.length);
    const cachedEntries = hasAccount ? catalogEntries(config) : {};
    const auditDue = hasAccount && (options.force || !Object.keys(cachedEntries).length ||
      Object.entries(REWARD_TITLES).some(([id,title]) => id !== 'rateMake' &&
        (cachedEntries[id]?.day !== progressDay(config.timezone) ||
         (id !== 'makeNow' && (apiRecords?.[title]?.valid || 0) !== cachedEntries[id]?.limit))) ||
      Date.now() - Date.parse(config.dailyProgress?.catalog?.checkedAt || '') >= 3600000);
    if (auditDue || !apiRecords || (options.includePoints && !points) || !checkin || needsMakeNow) await withAutomationBrowser({ diagnosticSource: 'progress_sync' }, async (context, session) => {
      const page = context.pages()[0] || await context.newPage();
      const observer = observeCrealityPage(page, 'rewardSync');
      try {
        try {
          const inspectCatalog = hasAccount && session?.confirmAuthenticated &&
            String(session.userId) === String(config.crealityProfile.userId) && (auditDue || needsMakeNow || !apiRecords);
          const records = !apiRecords || needsMakeNow || inspectCatalog
            ? await readIncentiveProgressBatch(page, observer, inspectCatalog ? Object.values(REWARD_TITLES) : !apiRecords ? titles : [REWARD_TITLES.makeNow],
              inspectCatalog ? { onCatalog: visible => { visibleCatalog = visible; } } : {}) : {};
          for (const [key, title] of Object.entries(REWARD_TITLES)) if (records[title]) tasks[key] = records[title];
        } catch (error) { progressError = error; }
        // Refreshing points remains useful even if one task is missing or the task list is temporarily unavailable.
        if (options.includePoints && !points) points = await readPointsSummary(page, { timezone: config.timezone, fullHistory: options.fullHistory === true });
        if (!progressError) {
          try {
            const checkin = await readCheckinProgress(page, observer);
            if (checkin) tasks.creality = checkin;
          } catch { /* Keep the previous observation when this independent page is unavailable. */ }
        }
      } finally { observer.stop(); }
    });
  } catch (error) { progressError = error; }

  const fresh = await readConfig();
  if (String(fresh.crealityProfile?.userId || '') !== String(config.crealityProfile?.userId || '')) return { ok: false, error: 'SESSION_CHANGED' };
  const runs = await readRuns();
  const before = dailyProgress(fresh, runs);
  const previous = fresh.dailyProgress || {};
  fresh.dailyProgress = {
    ...previous, lastAttemptAt: startedAt,
    checkedAt: Object.keys(tasks).length ? new Date().toISOString() : previous.checkedAt || '',
    status: progressError ? 'stale' : 'current', error: progressError?.message || '',
    tasks: mergeProgressObservations(previous.tasks, tasks, fresh.timezone)
  };
  if (visibleCatalog) {
    const records = Object.fromEntries(Object.entries(REWARD_TITLES).filter(([,title]) => visibleCatalog[title]).map(([id,title]) => [id,visibleCatalog[title]]));
    updateTaskCatalog(fresh, records);
  }
  if (options.includePoints && !points) fresh.points = mergePointsState(fresh.points, { status: 'unavailable', updatedAt: new Date().toISOString(), error: progressError?.message || 'No se pudieron consultar los puntos.' });
  if (points) fresh.points = mergePointsState(fresh.points, points, { replaceTransactions: options.fullHistory === true && points.historyComplete === true });
  const linkedComment = reconcileLastComment(fresh, runs, tasks);
  reconcileMakeNowCorrection(fresh, before.counters.makeNow);
  reconcileDailyPlans(fresh, runs);
  const after = dailyProgress(fresh, runs);
  const changes = Object.keys(after.counters).filter(key => !key.startsWith('comment') && after.counters[key] !== before.counters[key]);
  if (after.counters.comments !== before.counters.comments) changes.push('comments');
  const commentGoals = [];
  for (const [key, kind] of [['commentText', 'text'], ['commentImage', 'image']]) {
    const observed = tasks[key];
    if (!observed?.found || !Number.isInteger(observed.done) || !(observed.valid > 0) || observed.done < observed.valid ||
        !Number.isFinite(Date.parse(observed.checkedAt)) || progressDay(fresh.timezone, new Date(observed.checkedAt)) !== after.date) continue;
    const previousReading = previous.tasks?.[key];
    const alreadyObserved = previousReading?.done >= observed.valid && Number.isFinite(Date.parse(previousReading.checkedAt)) &&
      progressDay(fresh.timezone, new Date(previousReading.checkedAt)) === after.date;
    if (linkedComment?.key !== key && (alreadyObserved || !(before.counters[key] < observed.valid))) continue;
    commentGoals.push({ kind, done: observed.done, valid: observed.valid, checkedAt: observed.checkedAt,
      originalRunId: linkedComment?.key === key ? linkedComment.originalRunId : null });
  }
  const progressDetails = { dailyProgress: Object.fromEntries(changes.map(key => [key, { done: after.counters[key], valid: after.limits[key] }])) };
  const progressRun = { taskId: 'rewardSync', source: 'sync', status: 'success', startedAt,
    finishedAt: new Date().toISOString(), message: 'Progreso diario sincronizado con Creality Cloud.', details: progressDetails, screenshots: [] };
  for (const goal of commentGoals) {
    // Persist each goal before acknowledging it, with the same ID on retry.
    const id = ['comment-goal', fresh.crealityProfile?.userId || '', after.date, goal.kind, goal.valid].join(':');
    await appendRun({ ...progressRun, id, details: { ...progressDetails, commentGoal: goal } });
  }
  await writeConfig(fresh);
  if (tasks.uploadDesigns?.found && after.counters.uploadDesigns > before.counters.uploadDesigns) {
    await sendTelegram(fresh, 'CC Tools Dev · Upload Models: ' + after.counters.uploadDesigns + '/' + after.limits.uploadDesigns + ' confirmados en el contador de Creality Cloud.').catch(error => console.error('[telegram]', error.message));
  }
  if (!commentGoals.length && changes.length) {
    await appendRun(progressRun);
  } else if (!commentGoals.length && progressError && previous.error !== progressError.message) {
    await appendRun({ taskId: 'rewardSync', source: 'sync', status: 'failed', startedAt,
      finishedAt: new Date().toISOString(), message: 'No se pudo sincronizar el progreso diario: ' + progressError.message,
      details: {}, screenshots: [] });
  }
  return { catalogChecked: Boolean(visibleCatalog), ok: options.includePoints ? points?.status === 'current' : !progressError,
    points: fresh.points, progressSynced: !progressError, error: progressError?.message || points?.error || '' };
}

export function mergeProgressObservations(current = {}, incoming = {}, timezone = 'Europe/Madrid') {
  const merged = { ...current };
  for (const [key, value] of Object.entries(incoming)) {
    if (Date.parse(value.checkedAt) >= (Date.parse(current[key]?.checkedAt) || 0)) {
      const previous = current[key];
      const sameDay = previous?.checkedAt && progressDay(timezone, new Date(previous.checkedAt)) === progressDay(timezone, new Date(value.checkedAt));
      merged[key] = { ...value, done: sameDay && !['makeNow', 'rateMake'].includes(key) ? Math.max(value.done, previous.done) : value.done };
    }
  }
  return merged;
}

export async function readApiCheckinProgress(post = apiReadPost) {
  const response = await post('/api/cxy/v2/task/getLastCheckin', {});
  if (!response.ok || typeof response.result?.hasDid !== 'boolean') return null;
  return { found: true, done: response.result.hasDid ? 1 : 0, valid: 1, title: 'Check-in diario', checkedAt: new Date().toISOString(), taskResolution: 'api' };
}

export async function readCheckinProgress(page, observer) {
  const api = await readApiCheckinProgress();
  if (api) return api;
  await page.goto('https://www.crealitycloud.com/check-in', { waitUntil: 'domcontentloaded', timeout: 45000 });
  await page.waitForTimeout(3500);
  const diagnostic = await inspectCrealityPage(page, observer, { requireBody: true });
  if (diagnostic) return null;
  const scope = await page.locator('iframe.iframe-box').count() ? page.frameLocator('iframe.iframe-box') : page;
  const button = scope.locator('.sign-in-action .sign-in-btn').first();
  await button.waitFor({ state: 'visible', timeout: 8000 }).catch(() => {});
  if (!await button.isVisible()) return null;
  const label = String(await button.textContent()).replace(/\s+/g, ' ').trim();
  const done = /^(registrado|checked\s*in)$/i.test(label);
  if (!done && !/^(registrar|check\s*in\s*today)$/i.test(label)) return null;
  return { found: true, title: 'Check-in diario', done: done ? 1 : 0, valid: 1, completed: done, checkedAt: new Date().toISOString() };
}
