import { flowTick } from './flowService.js';
import { cancelFlowPreparations } from './flowSlicerApi.js';
import { commentRuntimeConfig } from './dailyProgress.js';
import { refreshPointsFromApi } from './pointsSync.js';
import { dailyProgress, reconcileDailyPlans, applyRewardResult, progressDay } from './dailyProgress.js';
import { assertMigrationReviewed } from './migrationReview.js';
import { uploadLibrary } from './uploadDesignLibrary.js';
import { synchronizeDailyProgress, pauseProgressSync, waitForProgressSync } from './progressSync.js';
import { runUploadDesigns } from './uploadDesignTask.js';
import { runMakeNow } from './makeNowTask.js';
import { runRateProfile } from './rateProfileTask.js';
import { assertRateProfileEnabled, RATE_PROFILE_ENABLED } from './retiredFeatures.js';
import { MAKENOW_HOME } from './makeNowProjects.js';
import { appendRun, cleanupOldScreenshots, excludeCompletedDesigns, readConfig, readRuns, writeConfig } from './storage.js';
import { designCleanupPredicate, withDesignCleanupLock } from './designCompletion.js';
import { runCrealityCheckin } from './crealityTask.js';
import { manageShine, nextShineAction } from './madeToShine.js';
import { runModelDownloads } from './modelDownloadTask.js';
import { actionInfo, runModelAction } from './modelActionTask.js';
import { sendTelegram } from './telegram.js';
import { generateDownloadPlan, isDue, scheduleNextRun, scheduleNextRunInCurrentWindow } from './timeWindow.js';
import { diagnoseTaskError, normalizeCaughtError } from './crealityDiagnostics.js';
import { mergePointsState, pointsSummaryFromResult } from './pointsCounter.js';
import { applyStartedVirtualPrint, manualVirtualPrintConfig, startVirtualPrint } from './finishPrintTask.js';
import { isFinishPrintStartRun } from './finishPrintSelection.js';
import { finishPrintSlotMinutes } from './finishPrintSchedule.js';
import {
  activateFinishPrintProfile,
  activateNextFinishPrintProfile,
  finishPrintRunMatchesProfile,
  normalizeFinishPrintProfiles,
  syncActiveFinishPrintProfile
} from './finishPrintProfiles.js';
import { buildCommentKindPlan, countTodayComments, runModelComment } from './modelCommentTask.js';
import {
  commentPauseNotification, commentsPausedToday, commentUsageNotifications, enforceCommentUsageLimit,
  pauseCommentsAfterUncreditedFailures, uncreditedCommentsToday
} from './commentUsage.js';
import { checkModelBoostAvailability, runModelBoost } from './modelBoostTask.js';
import { redeemShopGoal } from './shopGoal.js';
import { readShopOrders } from './shopOrders.js';
import { notifyShippedShopOrders } from './shopOrderNotifications.js';
import {
  markShopOrdersRefreshError,
  mergeShopOrdersState,
  shopOrdersRefreshDue,
  shippedShopOrderTransitions
} from './shopOrdersState.js';
import { abortAutomationBrowser, browserManagerState, verifyPersistedSession } from './browserManager.js';
import {
  pauseForExpiredSession,
  resumeAfterAuthenticatedLogin
} from './sessionHealth.js';
import { attemptAutomaticSessionRecovery, sessionClosedNotification } from './sessionRecovery.js';
import { challengeClock, browserChallengeState } from './browserChallenge.js';
import { withBrowserTrace } from './browserTrace.js';

const TASK_IDS = ['creality', 'finishPrint', 'modelDownloads', 'comments', 'modelBoosts', 'modelLikes', 'modelCollections', 'makeNow', 'uploadDesigns', 'rateMake'];
const MIN_AUTOMATION_GAP_MINUTES = 10;
const SECURITY_CHALLENGE_RECHECK_MS = 5 * 60 * 1000;
let securityChallengeRecheckRunning = false;
const SILENT_RETRY_MINUTES = 10;
const DEFAULT_TASK_TIMEOUT_MS = 8 * 60 * 1000;

let running = false;
let runningTask = '';
let runningSource = '';
let runningStartedAt = '';
let runningTimeoutAt = '';
let runningChallengeClock = 0;
let cancellationRequest = null;
let runningAbortController = null;
let runningReleaseProgressSync = null;
let timer = null;
let activeRunToken = 0;
let runTokenSequence = 0;
let stopping = false;

export function startScheduler() {
  if (stopping) return;
  if (timer) clearInterval(timer);
  timer = setInterval(() => tick().catch(error => console.error('[scheduler]', error)), 60 * 1000);
  tick().catch((error) => console.error('[scheduler]', error));
}

export async function stopScheduler() {
  stopping = true;
  cancelFlowPreparations();
  if (timer) clearInterval(timer);
  timer = null;
  const result = await cancelRunningTask('shutdown', 3000);
  if (result.taskId && !result.cancelled) throw new Error('La tarea activa no terminó durante el cierre.');
}

export async function runTaskNow(taskId, source = 'manual', options = {}) {
  if (taskId === 'rateMake') assertRateProfileEnabled();
  if (!TASK_IDS.includes(taskId)) {
    throw new Error(`Tarea desconocida: ${taskId}`);
  }
  try {
    return await withBrowserTrace(taskId, () => runTracedTask(taskId, source, options));
  } finally {
    if (DESIGN_TASK_IDS.has(taskId)) await removeCompletedDesigns();
  }
}

// Tasks that turn a column of the designs table green.
const DESIGN_TASK_IDS = new Set(['modelDownloads', 'comments', 'modelBoosts', 'modelLikes', 'modelCollections']);

// Drops downloaded designs whose columns are all green and excludes them, so they are
// not downloaded again. Never fails the task that triggered it.
export async function removeCompletedDesigns(confirmedIds) {
  try {
    const removed = await withDesignCleanupLock(async () => {
      const config = await readConfig();
      const eligible = designCleanupPredicate(config);
      if (confirmedIds === undefined) return excludeCompletedDesigns(eligible);
      const confirmed = new Set(confirmedIds);
      return excludeCompletedDesigns(design => confirmed.has(design.id) && eligible(design));
    });
    if (removed.length) {
      console.log(`[designs] ${removed.length} diseño(s) completado(s) quitado(s) de la lista: ${removed.map((design) => design.title).join(', ')}`);
      const config = await readConfig();
      if (config.telegram?.notifyOnDesignCompleted !== false) {
        await sendTelegram(config, completedDesignsNotification(removed)).catch((error) => console.error('[telegram]', error.message));
      }
    }
    return removed;
  } catch (error) {
    if (confirmedIds !== undefined) throw error;
    console.error('[designs] No se pudieron quitar los diseños completados:', error.message);
    return [];
  }
}

async function runTracedTask(taskId, source, options) {
  await recoverExpiredSchedulerRun();
  const startedAt = new Date().toISOString();
  const scheduledFor = source === 'schedule' ? String(options.scheduledFor || '') : '';
  if (running) {
    const error = new Error(`Ya hay una ejecución en curso${runningTask ? ` (${taskDisplayName(runningTask)})` : ''}. Inténtalo de nuevo cuando termine.`);
    error.code = 'TASK_ALREADY_RUNNING';
    throw error;
  }

  const timeoutMs = taskExecutionTimeoutMs();
  const runToken = beginSchedulerRun(taskId, source, timeoutMs, new Date(startedAt));
  const executionAbort = runningAbortController;
  cancellationRequest = null;
  console.log(`[scheduler] Inicio: ${taskDisplayName(taskId)} · ${source} · límite ${Math.round(timeoutMs / 1000)} s`);

  try {
    const result = await executeWithTimeout(
      (async () => {
        await waitForProgressSync(executionAbort.signal);
        let config = await readConfig();
        assertMigrationReviewed(config);
        await refreshPointsFromApi({ reason: taskId + ':start', signal: executionAbort.signal });
        config = await readConfig();
        executionAbort.signal.throwIfAborted();
        const taskConfig = config.tasks[taskId];
        if (taskId === 'finishPrint' && options.finishPrintProfileId) {
          const profile = normalizeFinishPrintProfiles(taskConfig)
            .find((item) => item.id === String(options.finishPrintProfileId));
          if (!profile) {
            const error = new Error('No se encontró la impresora configurada.');
            error.code = 'FINISH_PRINT_PROFILE_NOT_FOUND';
            throw error;
          }
          activateFinishPrintProfile(taskConfig, profile.id);
          await writeConfig(config);
        }
        executionAbort.signal.throwIfAborted();
        return executePendingTask(taskId, taskConfig, { ...options, source, signal: executionAbort.signal }, config);
      })(),
      {
        timeoutMs,
        taskId,
        source,
        onTimeout: () => {
          if (runToken !== activeRunToken) return;
          executionAbort.abort(new Error('Tiempo de ejecución agotado.'));
          return abortAutomationBrowser('task_timeout');
        }
      }
    );
    if (runToken !== activeRunToken) return { status: 'skipped', message: 'Ejecución caducada liberada.' };
    const serviceFailure = transientCrealityServiceFailure(result.details?.incident);
    if (source === 'schedule' && serviceFailure) {
      return await deferScheduledServiceFailure(taskId, serviceFailure, startedAt, scheduledFor);
    }
    const status = result.skipped ? 'skipped' : result.success ? 'success' : 'failed';
    const message = formatRunMessage(taskId, status, result);

    if (result.skipped && source === 'schedule' && taskId === 'finishPrint' && result.details?.printerBusy) {
      return await deferBusyFinishPrint(result, message, startedAt, scheduledFor);
    }
    if (result.skipped && source === 'schedule' && taskId !== 'makeNow' && !result.details?.releasedUnconfirmedPrint
      && result.details?.recovery?.reason !== 'EXCLUDED_NOT_IN_HISTORY') {
      if (taskId === 'modelDownloads' && result.details?.recovery?.reason === 'CONFIRMED') {
        await appendRun({ taskId, source, status, message, startedAt, scheduledFor, finishedAt: new Date().toISOString(),
          details: result.details, screenshots: result.screenshots || [] });
      }
      const freshConfig = await readConfig();
      updateModelBoostState(freshConfig, taskId, result);
      updateNextRunAfterExecution(freshConfig.tasks[taskId], taskId, source, result);
      updatePointsCounter(freshConfig, result);
      applyRewardResult(freshConfig, taskId, result);
      reconcileDailyPlans(freshConfig, await readRuns());
      await writeConfig(freshConfig);
      return { status, message };
    }

    await appendRun({
      taskId,
      source,
      status,
      message,
      startedAt,
      scheduledFor,
      finishedAt: new Date().toISOString(),
      screenshots: result.screenshots || [],
      details: result.details || {}
    });

    const freshConfig = await readConfig();
    if (taskId === 'finishPrint' && status === 'success') {
      applyStartedVirtualPrint(freshConfig.tasks.finishPrint, result, source, new Date());
    }
    let commentUsageEvents = null;
    if (taskId === 'comments' && result.details?.commentUsage?.id) {
      const comment = freshConfig.tasks.comments.comments.find((entry) => entry.id === result.details.commentUsage.id);
      if (comment) comment.usageCount = Math.max(0, Number(comment.usageCount) || 0) + 1;
    }
    if (taskId === 'comments') commentUsageEvents = enforceCommentUsageLimit(freshConfig.tasks.comments);
    updateModelBoostState(freshConfig, taskId, result);
    freshConfig.tasks[taskId].lastRunAt = new Date().toISOString();
    freshConfig.tasks[taskId].lastStatus = status;
    freshConfig.tasks[taskId].lastMessage = message;
    updateNextRunAfterExecution(freshConfig.tasks[taskId], taskId, source, result);
    updateDependentModelActions(freshConfig, taskId, result);
    updatePointsCounter(freshConfig, result);
    applyRewardResult(freshConfig, taskId, result);
    const runsAfter = await readRuns();
    reconcileDailyPlans(freshConfig, runsAfter);
    const commentsPausedNow = taskId === 'comments'
      && pauseCommentsAfterUncreditedFailures(freshConfig.tasks.comments, runsAfter);
    const healthEvent = updateAutomationHealth(freshConfig, taskId, status, result);
    await writeConfig(freshConfig);
    if (taskId === 'creality') {
      await cleanupOldScreenshots(freshConfig.tasks.creality.retainDays);
    }

    await notifyTaskResult(freshConfig, taskId, status, result, healthEvent);
    if (commentUsageEvents) {
      for (const { type, text } of commentUsageNotifications(commentUsageEvents)) {
        const enabled = type === 'limit'
          ? freshConfig.telegram.notifyOnCommentLimit !== false
          : freshConfig.telegram.notifyOnCommentScheduleDisabled !== false;
        if (enabled) await sendTelegram(freshConfig, text).catch((error) => console.error('[telegram]', error.message));
      }
    }
    if (commentsPausedNow) {
      console.log('[scheduler] Comentarios pausados hasta mañana por comentarios sin recompensa.');
      if (freshConfig.telegram.notifyOnCommentScheduleDisabled !== false) {
        const failures = uncreditedCommentsToday(runsAfter, freshConfig.tasks.comments.timezone);
        await sendTelegram(freshConfig, commentPauseNotification(failures))
          .catch((error) => console.error('[telegram]', error.message));
      }
    }

    return { status, message };
  } catch (error) {
    if (runToken !== activeRunToken) return { status: 'skipped', message: 'Ejecución caducada liberada.' };
    error = normalizeCaughtError(error, {
      code: 'EMPTY_TASK_ERROR',
      category: 'technical',
      message: 'La tarea terminó sin devolver información sobre el error.',
      phase: `${taskId}:${source}`
    });
    if (cancellationRequest?.taskId === taskId) {
      const cancelledAt = new Date().toISOString();
      const message = cancellationRequest.reason === 'login'
        ? 'Ejecución cancelada para abrir el inicio de sesión de Creality Cloud.'
        : 'Ejecución cancelada manualmente.';
      await appendRun({
        taskId,
        source,
        status: 'skipped',
        message,
        startedAt,
        scheduledFor,
        finishedAt: cancelledAt,
        screenshots: [],
        details: {
          diagnostics: [{
            code: 'TASK_CANCELLED',
            category: 'technical',
            systemic: false,
            message,
            detectedAt: cancelledAt,
            technical: `Tarea: ${taskId}. Motivo: ${cancellationRequest.reason}.`
          }]
        }
      });
      if (source === 'schedule') {
        const freshConfig = await readConfig();
        delayPendingTaskPlan(
          freshConfig.tasks[taskId],
          taskId,
          new Date(Date.now() + SILENT_RETRY_MINUTES * 60 * 1000)
        );
        await writeConfig(freshConfig);
      }
      return { status: 'skipped', message };
    }

    const serviceFailure = transientCrealityServiceFailure(error);
    if (source === 'schedule' && serviceFailure) {
      return await deferScheduledServiceFailure(taskId, serviceFailure, startedAt, scheduledFor);
    }

    if (source === 'schedule'
      && [
        'INCENTIVE_PAGE_NOT_READY',
        'BROWSER_CRASHED',
        'FINISH_PRINT_AUTH_REQUEST_NOT_OBSERVED',
        'SESSION_CHECK_UNAVAILABLE'
      ].includes(error.code)
      && error.silentRetry) {
      const freshConfig = await readConfig();
      const retryAt = new Date(Date.now() + SILENT_RETRY_MINUTES * 60 * 1000);
      delayPendingTaskPlan(freshConfig.tasks[taskId], taskId, retryAt);
      if (taskId === 'finishPrint') {
        syncActiveFinishPrintProfile(freshConfig.tasks.finishPrint);
        activateNextFinishPrintProfile(freshConfig.tasks.finishPrint);
      }
      await writeConfig(freshConfig);
      return {
        status: 'skipped',
        message: `${error.message} Se reintentará automáticamente.`
      };
    }

    if (source === 'schedule' && ['REMOTE_BROWSER_OPEN', 'BROWSER_BUSY'].includes(error.code)) {
      const freshConfig = await readConfig();
      freshConfig.tasks[taskId].nextRunAt = new Date(Date.now() + 10 * 60 * 1000).toISOString();
      if (taskId === 'finishPrint') {
        syncActiveFinishPrintProfile(freshConfig.tasks.finishPrint);
        activateNextFinishPrintProfile(freshConfig.tasks.finishPrint);
      }
      await writeConfig(freshConfig);
      return { status: 'skipped', message: error.message };
    }

    const scheduledTimeout = source === 'schedule' && error.code === 'TASK_EXECUTION_TIMEOUT';
    const retryMessage = scheduledTimeout
      ? `${error.message} Se reintentará automáticamente.`
      : '';
    const { runMessage, details } = await appendExecutionError(taskId, source, startedAt, error, {
      status: scheduledTimeout ? 'skipped' : 'error',
      message: retryMessage,
      scheduledFor
    });
    error.runLogged = true;

    const freshConfig = await readConfig();
    freshConfig.tasks[taskId].lastRunAt = new Date().toISOString();
    freshConfig.tasks[taskId].lastStatus = scheduledTimeout ? 'skipped' : 'error';
    freshConfig.tasks[taskId].lastMessage = runMessage;
    const failedResult = { success: false, details };
    if (scheduledTimeout) {
      delayPendingTaskPlan(
        freshConfig.tasks[taskId],
        taskId,
        new Date(Date.now() + SILENT_RETRY_MINUTES * 60 * 1000)
      );
      if (taskId === 'finishPrint') {
        syncActiveFinishPrintProfile(freshConfig.tasks.finishPrint);
        activateNextFinishPrintProfile(freshConfig.tasks.finishPrint);
      }
    } else {
      updateNextRunAfterExecution(freshConfig.tasks[taskId], taskId, source, failedResult);
    }
    const healthEvent = scheduledTimeout
      ? {}
      : updateAutomationHealth(freshConfig, taskId, 'error', failedResult);
    await writeConfig(freshConfig);

    if (scheduledTimeout) return { status: 'skipped', message: runMessage };

    await notifyTaskResult(freshConfig, taskId, 'error', failedResult, healthEvent);
    throw error;
  } finally {
    if (!executionAbort.signal.aborted) await refreshPointsFromApi({ reason: taskId + ':finish', signal: executionAbort.signal });
    const elapsedSeconds = Math.max(0, Math.round((Date.now() - Date.parse(startedAt)) / 1000));
    console.log(`[scheduler] Fin: ${taskDisplayName(taskId)} · ${source} · ${elapsedSeconds} s`);
    releaseSchedulerRun(runToken);
  }
}

// The printer is still printing (e.g. a 3MF sent from FlowSlicer): keep the
// pending print slot and move it, and the rest of today's plan, after it.
async function deferBusyFinishPrint(result, message, startedAt, scheduledFor) {
  const freshConfig = await readConfig();
  const task = freshConfig.tasks.finishPrint;
  delayPendingTaskPlan(task, 'finishPrint', result.details.retryAt);
  syncActiveFinishPrintProfile(task);
  activateNextFinishPrintProfile(task);
  await writeConfig(freshConfig);
  await appendRun({
    taskId: 'finishPrint',
    source: 'schedule',
    status: 'skipped',
    message,
    startedAt,
    scheduledFor,
    finishedAt: new Date().toISOString(),
    screenshots: [],
    details: result.details
  }).catch((error) => {
    console.error('[scheduler] No se pudo registrar el aplazamiento:', error?.message || String(error));
  });
  console.log(`[scheduler] Impresora ocupada · Finalizar impresión aplazada hasta ${result.details.retryAt}`);
  return { status: 'skipped', message };
}

async function deferScheduledServiceFailure(taskId, failure, startedAt = new Date().toISOString(), scheduledFor = '') {
  const freshConfig = await readConfig();
  const event = recordCrealityServiceFailure(freshConfig, taskId, failure, new Date());
  delayPendingTaskPlan(freshConfig.tasks[taskId], taskId, event.retryAt);
  if (taskId === 'finishPrint') {
    syncActiveFinishPrintProfile(freshConfig.tasks.finishPrint);
    activateNextFinishPrintProfile(freshConfig.tasks.finishPrint);
  }
  await writeConfig(freshConfig);

  const finishedAt = new Date().toISOString();
  const details = serviceFailureLogDetails(taskId, failure, event);
  await appendRun({
    taskId,
    source: 'schedule',
    status: 'skipped',
    message: `${failure.message} Reintento automático en ${event.retryMinutes} minutos.`,
    startedAt,
    scheduledFor,
    finishedAt,
    screenshots: [],
    details
  }).catch((error) => {
    console.error('[scheduler] No se pudo registrar el aplazamiento:', error?.message || String(error));
  });

  console.warn(
    `[scheduler] Creality Cloud no disponible · ${taskDisplayName(taskId)} · `
    + `reintento en ${event.retryMinutes} min · fallo ${event.failureCount}`
  );
  if (event.notificationRequired && shouldNotifyIncident(freshConfig, taskId)) {
    await sendTelegram(
      freshConfig,
      '⚠️ CC Tools Dev: Creality Cloud no está disponible. Las tareas se reintentarán automáticamente.'
    ).catch((error) => console.error('[telegram]', error.message));
  }

  return {
    status: 'skipped',
    message: `${failure.message} Se reintentará automáticamente en ${event.retryMinutes} minutos.`
  };
}

export function serviceFailureLogDetails(taskId, failure = {}, event = {}) {
  const retryAt = event.retryAt instanceof Date ? event.retryAt.toISOString() : String(event.retryAt || '');
  const sourceCode = String(failure.sourceCode || failure.code || 'CREALITY_SERVICE_UNAVAILABLE');
  const technical = [
    `Tarea: ${taskDisplayName(taskId)}.`,
    `Código original: ${sourceCode}.`,
    failure.url ? `Página detectada: ${failure.url}.` : '',
    failure.httpStatus ? `Estado HTTP: ${failure.httpStatus}.` : '',
    `Fallos consecutivos: ${Math.max(1, Number(event.failureCount) || 1)}.`,
    `Reintento en: ${Math.max(1, Number(event.retryMinutes) || 1)} minutos.`,
    retryAt ? `Próximo intento: ${retryAt}.` : '',
    event.confirmed ? 'Incidencia confirmada: automatizaciones pausadas temporalmente.' : 'Incidencia pendiente de confirmación.',
    failure.technical ? `Detalle original: ${failure.technical}` : ''
  ].filter(Boolean).join(' ');
  const diagnostic = {
    code: 'CREALITY_SERVICE_UNAVAILABLE',
    category: 'network',
    systemic: true,
    message: failure.message || 'Creality Cloud no está disponible temporalmente.',
    detectedAt: failure.detectedAt || new Date().toISOString(),
    url: failure.url || '',
    httpStatus: failure.httpStatus || null,
    sourceCode,
    technical
  };
  return {
    deferredServiceFailure: true,
    retryAt,
    retryMinutes: Math.max(1, Number(event.retryMinutes) || 1),
    failureCount: Math.max(1, Number(event.failureCount) || 1),
    outageConfirmed: event.confirmed === true,
    failures: [{
      title: 'Creality Cloud',
      code: diagnostic.code,
      category: diagnostic.category,
      systemic: true,
      error: diagnostic.message,
      diagnostic
    }],
    diagnostics: [diagnostic],
    incident: diagnostic
  };
}

export function schedulerState() {
  return {
    running,
    runningTask,
    runningSource,
    startedAt: runningStartedAt,
    timeoutAt: effectiveRunTimeoutAt(),
    waitingForVerification: browserChallengeState().active,
    stale: isSchedulerRunExpired({ running, startedAt: runningStartedAt, timeoutAt: effectiveRunTimeoutAt() })
  };
}

export async function cancelRunningTask(reason = 'manual', timeoutMs = 10000) {
  if (!running) return { cancelled: false, taskId: '' };
  const taskId = runningTask;
  cancellationRequest = {
    taskId,
    reason: String(reason || 'manual'),
    requestedAt: new Date().toISOString()
  };
  runningAbortController?.abort(new Error('Ejecución cancelada.'));
  await abortAutomationBrowser('task_cancelled');

  const deadline = Date.now() + Math.max(1000, Number(timeoutMs) || 10000);
  while (running && Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  return { cancelled: !running, taskId };
}

export function executeWithTimeout(operation, options = {}) {
  const timeoutMs = Math.max(1, Number(options.timeoutMs) || DEFAULT_TASK_TIMEOUT_MS);
  const startedMs = Date.now();
  const initialChallengeClock = challengeClock();
  let timer;
  const timeout = new Promise((_, reject) => {
    const check = () => {
      const elapsed = Date.now() - startedMs - (challengeClock() - initialChallengeClock);
      if (elapsed < timeoutMs) {
        timer = setTimeout(check, Math.min(1000, Math.max(1, timeoutMs - elapsed)));
        return;
      }
      const error = new Error(`La ejecución superó el tiempo máximo de ${Math.round(timeoutMs / 1000)} segundos.`);
      error.code = 'TASK_EXECUTION_TIMEOUT';
      error.systemic = false;
      error.technical = [
        `Tarea: ${options.taskId || 'desconocida'}.`,
        `Origen: ${options.source || 'desconocido'}.`,
        `Tiempo máximo: ${timeoutMs} ms.`,
        'Chromium se cerró para liberar el planificador.'
      ].join(' ');
      reject(error);
      Promise.resolve(options.onTimeout?.()).catch((abortError) => {
        console.error('[scheduler] No se pudo cerrar Chromium tras agotar el tiempo:', abortError?.message || String(abortError));
      });
    };
    timer = setTimeout(check, timeoutMs);
  });
  return Promise.race([Promise.resolve(operation), timeout])
    .finally(() => clearTimeout(timer));
}

function taskExecutionTimeoutMs() {
  return Math.max(60 * 1000, Number(process.env.CCTOOLS_TASK_TIMEOUT_MS) || DEFAULT_TASK_TIMEOUT_MS);
}

export async function exclusiveFlow(source, operation) {
  if (browserChallengeState().active || browserManagerState().mode !== 'idle')
    throw Object.assign(new Error('Espera a que termine el uso del navegador.'), {code:'BROWSER_BUSY'});
  const token = beginSchedulerRun('finishPrint', source, 480000);
  const signal = AbortSignal.any([runningAbortController.signal, AbortSignal.timeout(465000)]);
  try { return await operation(signal); }
  finally { releaseSchedulerRun(token); }
}

async function tick() {
  if (stopping || browserChallengeState().active) return;
  await recoverExpiredSchedulerRun();
  if (running) return;

  let config = await readConfig();
  if (config.migrationReview?.required) return;
  if (await holdForAutomationHealth(config)) return;
  let interactive = false;
  if (config.setup?.assistantCompleted && (config.crealityProfile?.userId || TASK_IDS.some(id => config.tasks[id]?.enabled))) {
    const sync = await synchronizeDailyProgress();
    interactive = sync.busy && sync.error === 'BROWSER_BUSY' && browserManagerState().mode === 'interactive';
    if (sync.busy && !interactive) return;
    config = await readConfig();
  }
  if (running) return;
  if (!interactive && browserManagerState().mode === 'idle' && await flowTick(config,exclusiveFlow)) return;
  if (!interactive && await refreshScheduledShopOrders(config)) return;
  const shineAction = await nextShineAction(config, { readOnly: interactive });
  if (interactive && shineAction !== 'sync') return;
  if (shineAction && !running && !stopping) {
    const token = beginSchedulerRun('madeToShine', shineAction === 'sync' ? 'sync' : 'schedule', 125000, new Date());
    try {
      await manageShine(shineAction, AbortSignal.any([runningAbortController.signal, AbortSignal.timeout(120000)]),
        { userId: String(config.crealityProfile.userId) });
    } finally { releaseSchedulerRun(token); }
    return;
  }
  const runs = await readRuns();
  if (await redeemScheduledShopGoal(config)) return;
  const catalog = dailyProgress(config, runs).catalog || {};
  if (!catalog.modelBoosts?.missingDays) await refreshDailyBoostAvailability(config);
  if (await runScheduledUploadCleanup(config)) return;
  for (const taskId of TASK_IDS) {
    const task = config.tasks[taskId];
    if (!task?.enabled || catalog[taskId]?.missingDays) continue;

    if (taskId === 'modelDownloads' && ensureDownloadPlan(task, runs, new Date())) {
      await writeConfig(config);
    }
    if (taskId === 'finishPrint' && ensureFinishPrintPlan(task, runs, new Date())) {
      await writeConfig(config);
    }
    if (taskId === 'comments' && ensureCommentPlan(task, runs, new Date(), dailyProgress(config, runs))) {
      await writeConfig(config);
    }

    if (reconcileDailyPlans(config, runs)) await writeConfig(config);
    const progress = dailyProgress(config, runs);
    if (progress.counters[taskId] > 0 && progress.remaining[taskId] === 0) continue;

    if (!task.nextRunAt) {
      if (taskId === 'modelDownloads' || taskId === 'finishPrint' || taskId === 'comments') {
        continue;
      } else {
        task.nextRunAt = scheduleNextRun(task);
      }
      await writeConfig(config);
      continue;
    }

    if (isDue(task.nextRunAt)) {
      if (taskId === 'finishPrint' && (task.pendingVerification?.printId || task.pendingVerification?.taskId)) continue;
      const delayedUntil = automationGapDelay(config, taskId, new Date());
      if (delayedUntil) {
        delayPendingTaskPlan(task, taskId, delayedUntil);
        if (taskId === 'finishPrint') {
          syncActiveFinishPrintProfile(task);
          activateNextFinishPrintProfile(task);
        }
        await writeConfig(config);
        continue;
      }
      const options = taskId === 'modelDownloads'
        ? { single: true, scheduledFor: task.nextRunAt }
        : taskId === 'comments'
          ? { commentKind: scheduledCommentKind(task), scheduledFor: task.nextRunAt }
          : { scheduledFor: task.nextRunAt };
      await runTaskNow(taskId, 'schedule', options).catch((error) => {
        console.error('[scheduler]', error.message);
      });
      break;
    }
  }
}

async function refreshScheduledShopOrders(config, now = new Date()) {
  if (config.setup?.assistantCompleted !== true) return false;
  if (!shopOrdersRefreshDue(config.shopOrders, now)) return false;
  const timeoutMs = taskExecutionTimeoutMs();
  const runToken = beginSchedulerRun('shopOrders', 'schedule-maintenance', timeoutMs, now);
  try {
    const orders = await executeMaintenanceWithTimeout(() => readShopOrders(), {
      timeoutMs,
      taskId: 'shopOrders',
      source: 'schedule-maintenance',
    });
    const previousOrders = config.shopOrders;
    config.shopOrders = mergeShopOrdersState(previousOrders, orders, now);
    const shippedOrders = shippedShopOrderTransitions(previousOrders, config.shopOrders);
    await writeConfig(config);
    for (const order of shippedOrders) {
      const finishedAt = new Date().toISOString();
      await appendRun({
        taskId: 'shopOrders',
        source: 'schedule',
        status: 'success',
        message: `Pedido disponible: ${order.title}`,
        startedAt: finishedAt,
        finishedAt,
        screenshots: [],
        details: { order }
      });
    }
    await notifyShippedShopOrders(config, shippedOrders);
    return true;
  } catch (error) {
    if (runToken !== activeRunToken) return true;
    if (['BROWSER_BUSY', 'REMOTE_BROWSER_OPEN'].includes(error.code)) return false;
    config.shopOrders = markShopOrdersRefreshError(config.shopOrders, error, now);
    await writeConfig(config);
    console.error('[shop-orders]', error.message);
    return true;
  } finally {
    releaseSchedulerRun(runToken);
  }
}

async function redeemScheduledShopGoal(config, now = new Date()) {
  const goal = config.shopGoal || {};
  const total = Number(config.points?.total);
  if (!goal.enabled || !goal.productId || !Number.isFinite(total) || total < Number(goal.points || 0)) return false;
  const lastAttempt = Date.parse(goal.lastAttemptAt || '');
  if (Number.isFinite(lastAttempt) && now.getTime() - lastAttempt < 30 * 60 * 1000) return false;

  const startedAt = now.toISOString();
  const timeoutMs = taskExecutionTimeoutMs();
  const runToken = beginSchedulerRun('shopRedemption', 'schedule-maintenance', timeoutMs, now);
  const previousStatus = goal.lastStatus;
  const previousMessage = goal.lastMessage;
  try {
    goal.lastAttemptAt = startedAt;
    goal.enabled = false;
    goal.lastStatus = 'submitting';
    goal.lastMessage = 'Canje iniciado. Si se interrumpe, comprueba los pedidos antes de volver a programarlo.';
    await writeConfig(config);
    const result = await executeMaintenanceWithTimeout((signal) => redeemShopGoal(goal, { signal }), {
      timeoutMs,
      taskId: 'shopRedemption',
      source: 'schedule-maintenance',
    });
    if (runToken !== activeRunToken) return true;
    goal.lastCheckedAt = new Date().toISOString();
    if (result.product) {
      goal.name = result.product.name;
      goal.imageUrl = result.product.imageUrl;
      goal.points = result.product.points;
      goal.available = result.product.available;
    }
    if (Number.isFinite(result.availablePoints)) config.points.total = result.availablePoints;

    if (result.insufficient) {
      goal.enabled = true;
      goal.lastStatus = 'waiting';
      goal.lastMessage = 'El saldo todavía no alcanza el precio actualizado del objetivo.';
      await writeConfig(config);
      return true;
    }
    if (result.unavailable) {
      goal.enabled = true;
      goal.lastStatus = 'unavailable';
      goal.lastMessage = 'El objetivo no está disponible actualmente; se volverá a comprobar.';
      await writeConfig(config);
      return true;
    }

    if (result.success !== true || !result.orderNumber) {
      const error = new Error('El canje no tiene un pedido confirmado. Revisa los pedidos antes de volver a programarlo.');
      error.code = 'SHOP_REDEEM_UNVERIFIED';
      throw error;
    }
    goal.enabled = false;
    goal.redeemedAt = new Date().toISOString();
    goal.lastStatus = 'success';
    goal.lastMessage = `Objetivo canjeado: ${goal.name}. Pedido: ${result.orderNumber}.`;
    if (Number.isFinite(result.remainingPoints)) config.points.total = result.remainingPoints;
    await writeConfig(config);
    await appendRun({
      taskId: 'shopRedemption',
      source: 'schedule',
      status: 'success',
      message: goal.lastMessage,
      startedAt,
      finishedAt: new Date().toISOString(),
      screenshots: [],
      details: { execution: result.execution, recoveredSubmission: result.recoveredSubmission === true, orderNumber: result.orderNumber, product: { id: goal.productId, name: goal.name, points: goal.points, imageUrl: goal.imageUrl } }
    });
    if (config.telegram.enabled && config.telegram.notifyOnShopRedemption !== false) {
      await sendTelegram(config, `🎁 CC Tools Dev: Objetivo canjeado\n${goal.name}\n${goal.points} puntos`).catch((error) => {
        console.error('[telegram]', error.message);
      });
    }
    return true;
  } catch (error) {
    if (runToken !== activeRunToken) return true;
    if (['BROWSER_BUSY', 'REMOTE_BROWSER_OPEN'].includes(error.code)) {
      goal.enabled = true;
      goal.lastStatus = previousStatus;
      goal.lastMessage = previousMessage;
      await writeConfig(config);
      return false;
    }
    if (error.code === 'LOGIN_REQUIRED') {
      goal.enabled = true;
      goal.lastStatus = previousStatus;
      goal.lastMessage = previousMessage;
      const event = pauseForExpiredSession(config, 'shopRedemption', error.diagnostic || error);
      await writeConfig(config);
      const diagnostic = await diagnoseTaskError(error, null, null, {
        code: 'LOGIN_REQUIRED',
        category: 'session',
        systemic: true,
        message: error.message
      });
      await appendRun({
        taskId: 'shopRedemption',
        source: 'schedule',
        status: 'error',
        message: error.message,
        startedAt,
        finishedAt: new Date().toISOString(),
        screenshots: [],
        details: { failures: [{ title: goal.name, error: error.message, diagnostic }], diagnostics: [diagnostic] }
      });
      const recovery = event.notificationRequired
        ? await attemptAutomaticSessionRecovery(config, { force: true })
        : { recovered: false };
      if (event.notificationRequired && !recovery.recovered && config.telegram.enabled) {
        await sendTelegram(
          config,
          sessionClosedNotification(recovery)
        ).catch((telegramError) => console.error('[telegram]', telegramError.message));
      }
      return true;
    }
    goal.lastAttemptAt = startedAt;
    goal.enabled = false;
    goal.lastStatus = 'paused';
    goal.lastMessage = `${error.message || 'No se pudo canjear el objetivo.'} ${error.code === 'SHOP_REDEEM_UNVERIFIED'
      ? 'Canje automático pausado; el intento pendiente debe revisarse y resolverse antes de volver a programarlo.'
      : 'Canje automático pausado; revisa los pedidos y pulsa Programar para reactivarlo.'}`;
    await writeConfig(config);
    const diagnostic = await diagnoseTaskError(error, null, null, {
      code: error.code || 'SHOP_REDEMPTION_FAILED',
      category: 'technical',
      systemic: false,
      message: goal.lastMessage
    });
    await appendRun({
      taskId: 'shopRedemption',
      source: 'schedule',
      status: 'error',
      message: goal.lastMessage,
      startedAt,
      finishedAt: new Date().toISOString(),
      screenshots: error.screenshot ? [error.screenshot] : [],
      details: { failures: [{ title: goal.name, error: goal.lastMessage, diagnostic }], diagnostics: [diagnostic] }
    });
    if (config.telegram.enabled && config.telegram.notifyOnShopRedemptionError !== false) {
      await sendTelegram(config, `❌ CC Tools Dev: No se pudo canjear el objetivo\n${goal.name}\n${goal.lastMessage}`).catch((telegramError) => {
        console.error('[telegram]', telegramError.message);
      });
    }
    return true;
  } finally {
    releaseSchedulerRun(runToken);
  }
}

export function updateNextRunAfterExecution(taskConfig, taskId, source, result, now = new Date()) {
  // "Actualizar cupos" only reads MakeNow capacities: keep the scheduled creation.
  if (result?.details?.capacityRefresh) return;
  if (taskId === 'uploadDesigns') {
    if (source === 'schedule') taskConfig.nextRunAt = scheduleNextRun(taskConfig, now, { forceNextWindow: true });
    return;
  }
  if (taskId === 'modelDownloads') {
    if (source === 'schedule') {
      advanceDownloadPlan(taskConfig);
    } else {
      consumeManualDownloadSuccesses(taskConfig, result.details?.downloaded?.length || 0);
    }
    return;
  }
  if (taskId === 'finishPrint') {
    if (source === 'schedule') {
      advanceFinishPrintPlan(taskConfig);
    }
    syncActiveFinishPrintProfile(taskConfig);
    activateNextFinishPrintProfile(taskConfig);
    return;
  }
  if (taskId === 'comments') {
    if (source === 'schedule' || result.details?.rewardVerification?.status === 'credited') {
      advanceCommentPlan(taskConfig);
    }
    return;
  }

  if (taskId === 'rateMake') {
    // The monitor only rates finished prints: it keeps the schedule. A launch, a rating
    // or a print still running leave the day open for the next profile (2 a day).
    if (source === 'monitor') return;
    const status = result.details?.rateProfile?.status;
    const reason = result.details?.reason;
    if (status === 'launched' || status === 'rated' || [
      'RATE_PROFILE_PRINTING', 'RATE_PROFILE_RECORD_PENDING', 'RATE_PROFILE_NOT_AVAILABLE',
      'RATE_PROFILE_PRINTER_BUSY', 'RATE_PROFILE_PRINT_FAILED'
    ].includes(reason)) {
      taskConfig.nextRunAt = scheduleNextRunInCurrentWindow(taskConfig, now, status === 'rated' ? 5 : 30);
      return;
    }
  }

  if (result.details?.retryableToday) {
    taskConfig.nextRunAt = scheduleNextRunInCurrentWindow(taskConfig, now, 60);
    return;
  }

  taskConfig.nextRunAt = scheduleNextRun(taskConfig, now, { forceNextWindow: true });
}

function ensureDownloadPlan(taskConfig, runs = [], now = new Date()) {
  const today = dayKey(taskConfig.timezone || 'Europe/Madrid', now);
  const attemptsToday = countTodayDownloadAttempts(runs, taskConfig);
  if (taskConfig.downloadPlanDate === today) {
    let changed = false;
    const recordedCount = Math.max(0, Number(taskConfig.downloadPlanDoneCount) || 0);
    if (attemptsToday > recordedCount) {
      for (let index = recordedCount; index < attemptsToday; index += 1) {
        advanceDownloadPlan(taskConfig);
      }
      changed = true;
    }

    const plan = Array.isArray(taskConfig.downloadPlan) ? taskConfig.downloadPlan : [];
    const cursor = Math.min(plan.length, Math.max(0, Number(taskConfig.downloadPlanCursor) || 0));
    const expectedNextRunAt = plan[cursor] || '';
    const configuredNextRunAt = taskConfig.nextRunAt || '';
    const configuredForToday = configuredNextRunAt
      && dayKey(taskConfig.timezone || 'Europe/Madrid', new Date(configuredNextRunAt)) === today;
    if (expectedNextRunAt && !configuredForToday) {
      taskConfig.nextRunAt = expectedNextRunAt;
      changed = true;
    }
    return changed;
  }

  const dailyLimit = Math.max(0, Math.min(10, Number(taskConfig.dailyLimit) || 0));
  const remainingCount = Math.max(0, dailyLimit - attemptsToday);
  applyDownloadPlan(taskConfig, generateDownloadPlan(taskConfig, now, { remainingCount }), attemptsToday);
  taskConfig.downloadsToday = attemptsToday;
  return true;
}

async function runScheduledUploadCleanup(config, now = new Date()) {
  const task = config.tasks.uploadDesigns, today = progressDay(config.timezone, now);
  if (!task?.cleanupEnabled || task.cleanupCheckedDay === today
    || Date.parse(task.cleanupRetryAt || '') > now.getTime()) return false;
  try {
    const candidates = await uploadLibrary.cleanupCandidates(config.crealityProfile?.userId, today);
    if (candidates.length) {
      const result = await runTaskNow('uploadDesigns', 'cleanup', { cleanupOnly: true });
      if (result.status !== 'success') throw new Error(result.message || 'No se completó la comprobación de limpieza.');
    }
    const fresh = await readConfig();
    fresh.tasks.uploadDesigns.cleanupCheckedDay = today;
    fresh.tasks.uploadDesigns.cleanupRetryAt = '';
    await writeConfig(fresh);
    return candidates.length > 0;
  } catch (error) {
    console.error('[upload-cleanup]', error.message);
    const fresh = await readConfig();
    fresh.tasks.uploadDesigns.cleanupRetryAt = new Date(now.getTime() + 60 * 60000).toISOString();
    await writeConfig(fresh);
    return true;
  }
}

async function refreshDailyBoostAvailability(config, now = new Date()) {
  const task = config.tasks.modelBoosts;
  if (!task?.enabled) return;
  const retryAt = Date.parse(task.availabilityRetryAt || '');
  if (Number.isFinite(retryAt) && retryAt > now.getTime()) return;
  if (!boostAvailabilityRefreshDue(task, now)) return;
  const today = dayKey(task.timezone, now);

  const timeoutMs = taskExecutionTimeoutMs();
  const runToken = beginSchedulerRun('modelBoosts', 'availability-refresh', timeoutMs, now);
  try {
    const availability = await executeMaintenanceWithTimeout(
      () => checkModelBoostAvailability({
        ...task,
        ownUserId: config.crealityProfile?.userId || ''
      }),
      {
        timeoutMs,
        taskId: 'modelBoosts',
        source: 'availability-refresh',
      }
    );
    task.availableBoosts = Math.max(0, Number(availability.ticketsAvailable) || 0);
    task.availabilityCheckedAt = availability.checkedAt;
    task.availabilityDate = today;
    task.availabilityRetryAt = '';
    await writeConfig(config);
  } catch (error) {
    if (runToken !== activeRunToken) return;
    task.availabilityRetryAt = new Date(now.getTime() + 15 * 60 * 1000).toISOString();
    await writeConfig(config);
    console.error('[scheduler] No se pudo actualizar la disponibilidad de boosts:', error?.message || String(error));
  } finally {
    releaseSchedulerRun(runToken);
  }
}

async function executeMaintenanceWithTimeout(operation, options) {
  const controller = runningAbortController;
  const runToken = activeRunToken;
  const result = await executeWithTimeout((async () => {
    await waitForProgressSync(controller.signal);
    controller.signal.throwIfAborted();
    return operation(controller.signal);
  })(), {
    ...options,
    onTimeout: () => {
      if (runToken !== activeRunToken) return;
      controller.abort(new Error('Tiempo de ejecución agotado.'));
      return abortAutomationBrowser('maintenance_timeout');
    }
  });
  controller.signal.throwIfAborted();
  return result;
}

function beginSchedulerRun(taskId, source, timeoutMs, now = new Date()) {
  if (stopping) throw Object.assign(new Error('CC Tools se está deteniendo.'), { code: 'APP_STOPPING' });
  if (running) {
    const error = new Error('Ya hay una ejecución en curso.');
    error.code = 'TASK_ALREADY_RUNNING';
    throw error;
  }
  const token = ++runTokenSequence;
  runningReleaseProgressSync = pauseProgressSync();
  runningAbortController = new AbortController();
  activeRunToken = token;
  running = true;
  runningTask = taskId;
  runningSource = source;
  runningStartedAt = now.toISOString();
  runningChallengeClock = challengeClock();
  runningTimeoutAt = new Date(now.getTime() + timeoutMs).toISOString();
  return token;
}

function releaseSchedulerRun(token) {
  if (token !== activeRunToken) return false;
  runningReleaseProgressSync?.();
  runningReleaseProgressSync = null;
  runningAbortController = null;
  activeRunToken = 0;
  running = false;
  runningTask = '';
  runningSource = '';
  runningStartedAt = '';
  runningTimeoutAt = '';
  cancellationRequest = null;
  return true;
}

export function isSchedulerRunExpired(state = {}, now = new Date()) {
  if (!state.running) return false;
  const timeoutAt = Date.parse(state.timeoutAt || '');
  if (Number.isFinite(timeoutAt)) return now.getTime() >= timeoutAt;
  const startedAt = Date.parse(state.startedAt || '');
  return Number.isFinite(startedAt)
    && now.getTime() - startedAt >= taskExecutionTimeoutMs();
}

function effectiveRunTimeoutAt() {
  if (!runningTimeoutAt) return '';
  return new Date(Date.parse(runningTimeoutAt) + challengeClock() - runningChallengeClock).toISOString();
}

async function recoverExpiredSchedulerRun(now = new Date()) {
  if (!isSchedulerRunExpired({
    running,
    startedAt: runningStartedAt,
    timeoutAt: effectiveRunTimeoutAt()
  }, now)) return false;

  const staleToken = activeRunToken;
  const staleTask = runningTask;
  const elapsedSeconds = Number.isFinite(Date.parse(runningStartedAt))
    ? Math.max(0, Math.round((now.getTime() - Date.parse(runningStartedAt)) / 1000))
    : 0;
  console.warn(`[scheduler] Liberando ejecución bloqueada: ${taskDisplayName(staleTask)} · ${elapsedSeconds} s`);
  runningAbortController?.abort(new Error('Tiempo de ejecución agotado.'));
  await abortAutomationBrowser('stale_task_timeout').catch((error) => {
    console.error('[scheduler] No se pudo cerrar Chromium al liberar la ejecución bloqueada:', error?.message || String(error));
  });

  const deadline = Date.now() + 2000;
  while (activeRunToken === staleToken && Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  if (activeRunToken === staleToken) releaseSchedulerRun(staleToken);
  return true;
}

export function boostAvailabilityRefreshDue(taskConfig = {}, now = new Date()) {
  const today = dayKey(taskConfig.timezone, now);
  if (taskConfig.availabilityDate !== today) return true;
  if (Math.max(0, Number(taskConfig.availableBoosts) || 0) > 0) return false;
  const checkedAt = Date.parse(taskConfig.availabilityCheckedAt || '');
  return !Number.isFinite(checkedAt) || now.getTime() - checkedAt >= 30 * 60 * 1000;
}

async function appendExecutionError(taskId, source, startedAt, error, options = {}) {
  error = normalizeCaughtError(error, {
    code: 'EMPTY_TASK_ERROR',
    category: 'technical',
    message: 'La tarea terminó sin devolver información sobre el error.',
    phase: `${taskId}:${source}`
  });
  const message = error.message || String(error);
  const runMessage = options.message || (taskId === 'creality' ? 'Check-in fallido' : message);
  const diagnostic = await diagnoseTaskError(error, null, null, {
    code: error.code || 'TASK_EXECUTION_ERROR',
    category: 'technical',
    systemic: Boolean(error.systemic),
    message
  });
  const details = {
    file: error.finishPrintFile || null,
    ...(error.execution ? { execution: error.execution } : {}),
    failures: [{
      code: diagnostic.code,
      category: diagnostic.category,
      systemic: diagnostic.systemic,
      error: diagnostic.message,
      diagnostic
    }],
    diagnostics: [diagnostic],
    incident: diagnostic.systemic ? diagnostic : null
  };
  await appendRun({
    taskId,
    source,
    status: options.status || 'error',
    message: runMessage,
    startedAt,
    scheduledFor: options.scheduledFor || '',
    finishedAt: new Date().toISOString(),
    screenshots: error.screenshot ? [error.screenshot] : [],
    details
  });
  return { runMessage, details };
}

function taskDisplayName(taskId) {
  return ({
    creality: 'Check-in diario',
    finishPrint: 'Enviar una impresión',
    modelDownloads: 'Descarga de diseños',
    comments: 'Comentarios',
    modelBoosts: 'Impulsar diseños',
    modelLikes: 'Dar me gusta',
    uploadDesigns: 'Subir diseños',
    makeNow: 'Crear un proyecto',
    rateMake: 'Valorar perfil impresión',
    modelCollections: 'Añadir a la colección',
    shopOrders: 'Seguimiento de pedidos',
    shopRedemption: 'Canje de objetivo'
  })[taskId] || taskId;
}

function applyDownloadPlan(taskConfig, generated, doneCount = 0) {
  taskConfig.downloadPlanDate = generated.date;
  taskConfig.downloadPlan = generated.plan;
  taskConfig.downloadPlanCursor = generated.cursor;
  taskConfig.downloadPlanDoneCount = Math.max(0, Number(doneCount) || 0);
  taskConfig.nextRunAt = generated.nextRunAt;
}

export function advanceDownloadPlan(taskConfig) {
  const plan = Array.isArray(taskConfig.downloadPlan) ? taskConfig.downloadPlan : [];
  const cursor = Math.min(plan.length, Math.max(0, Number(taskConfig.downloadPlanCursor) || 0) + 1);
  taskConfig.downloadPlanCursor = cursor;
  taskConfig.downloadPlanDoneCount = Math.max(0, Number(taskConfig.downloadPlanDoneCount) || 0) + 1;
  taskConfig.downloadsToday = taskConfig.downloadPlanDoneCount;
  taskConfig.nextRunAt = plan[cursor] || '';
}

export function consumeManualDownloadSuccesses(taskConfig, count) {
  const total = Math.max(0, Math.floor(Number(count) || 0));
  for (let index = 0; index < total; index += 1) {
    advanceDownloadPlan(taskConfig);
  }
}

function countTodayDownloadAttempts(runs = [], taskConfig = {}) {
  const timezone = taskConfig.timezone || 'Europe/Madrid';
  const today = dayKey(timezone);
  return runs
    .filter((run) => run.taskId === 'modelDownloads'
      && run.details?.deferredServiceFailure !== true
      && (run.source === 'schedule' || creditedDownloads(run).length > 0)
      && dayKey(timezone, new Date(run.finishedAt || run.createdAt)) === today)
    .length;
}

function creditedDownloads(run) {
  return (Array.isArray(run.details?.downloaded) ? run.details.downloaded : [])
    .filter((design) => design.rewardStatus === 'credited');
}

function ensureFinishPrintPlan(taskConfig, runs = [], now = new Date()) {
  syncActiveFinishPrintProfile(taskConfig);
  const profiles = normalizeFinishPrintProfiles(taskConfig);
  let changed = false;
  profiles.forEach((profile, index) => {
    if (ensureFinishPrintProfilePlan(profile, runs, now, taskConfig.timezone, index === 0)) changed = true;
  });
  taskConfig.printerProfiles = profiles;
  const previousActive = taskConfig.activePrinterProfileId;
  const previousNext = taskConfig.nextRunAt;
  activateNextFinishPrintProfile(taskConfig, { sync: false });
  return changed || previousActive !== taskConfig.activePrinterProfileId || previousNext !== taskConfig.nextRunAt;
}

function ensureFinishPrintProfilePlan(profile, runs, now, timezone, includeLegacyRuns) {
  if (!profile.cloudFiles?.length) {
    const changed = Boolean(profile.nextRunAt || profile.printPlan?.length);
    profile.nextRunAt = '';
    profile.printPlan = [];
    profile.printPlanCursor = 0;
    return changed;
  }
  profile.timezone = timezone || 'Europe/Madrid';
  const today = dayKey(profile.timezone, now);
  const attemptsToday = countTodayFinishPrintAttempts(runs, profile, profile.id, includeLegacyRuns);
  if (profile.printPlanDate === today) {
    let changed = false;
    const recordedCount = Math.max(0, Number(profile.printPlanDoneCount) || 0);
    if (attemptsToday > recordedCount) {
      for (let index = recordedCount; index < attemptsToday; index += 1) {
        advanceFinishPrintPlan(profile);
      }
      changed = true;
    }

    const plan = Array.isArray(profile.printPlan) ? profile.printPlan : [];
    const cursor = Math.min(plan.length, Math.max(0, Number(profile.printPlanCursor) || 0));
    const expectedNextRunAt = plan[cursor] || '';
    const configuredForToday = profile.nextRunAt
      && dayKey(profile.timezone, new Date(profile.nextRunAt)) === today;
    if (expectedNextRunAt && !configuredForToday) {
      profile.nextRunAt = expectedNextRunAt;
      changed = true;
    }
    return changed;
  }

  const dailyLimit = Math.max(0, Math.min(10, Number(profile.dailyLimit) || 0));
  const generated = generateDownloadPlan(profile, now, {
    // reconcileDailyPlans applies the account counter after generating the plan.
    remainingCount: dailyLimit,
    minimumSlotMinutes: finishPrintSlotMinutes(profile)
  });
  profile.printPlanDate = generated.date;
  profile.printPlan = generated.plan;
  profile.printPlanCursor = generated.cursor;
  profile.printPlanDoneCount = attemptsToday;
  profile.nextRunAt = generated.nextRunAt;
  return true;
}

export function advanceFinishPrintPlan(taskConfig) {
  const plan = Array.isArray(taskConfig.printPlan) ? taskConfig.printPlan : [];
  const cursor = Math.min(plan.length, Math.max(0, Number(taskConfig.printPlanCursor) || 0) + 1);
  taskConfig.printPlanCursor = cursor;
  taskConfig.printPlanDoneCount = Math.max(0, Number(taskConfig.printPlanDoneCount) || 0) + 1;
  taskConfig.nextRunAt = plan[cursor] || '';
}

function ensureCommentPlan(taskConfig, runs = [], now = new Date(), progress = null) {
  const effective = progress ? commentRuntimeConfig(taskConfig, progress) : taskConfig;
  const today = dayKey(taskConfig.timezone || 'Europe/Madrid', now);
  const counts = countTodayComments(runs, taskConfig.timezone, now);
  const creditedToday = counts.image + counts.text;
  const attemptsToday = runs.filter((run) => run.taskId === 'comments'
    && run.details?.deferredServiceFailure !== true
    && run.source === 'schedule'
    && dayKey(taskConfig.timezone || 'Europe/Madrid', new Date(run.finishedAt || run.createdAt)) === today).length;
  const doneCount = Math.max(creditedToday, attemptsToday);
  if (taskConfig.commentPlanDate === today && commentsPausedToday(taskConfig, now)) {
    const plan = Array.isArray(taskConfig.commentPlan) ? taskConfig.commentPlan : [];
    const changed = Boolean(taskConfig.nextRunAt) || taskConfig.commentPlanCursor !== plan.length;
    taskConfig.nextRunAt = '';
    taskConfig.commentPlanCursor = plan.length;
    return changed;
  }
  if (taskConfig.commentPlanDate === today) {
    const plan = Array.isArray(taskConfig.commentPlan) ? taskConfig.commentPlan : [];
    const cursor = Math.min(plan.length, Math.max(doneCount, Number(taskConfig.commentPlanCursor) || 0));
    const nextRunAt = plan[cursor] || '';
    const kindPlanChanged = ensureCommentKindPlan(taskConfig, counts, plan.length, cursor);
    const changed = kindPlanChanged
      || cursor !== taskConfig.commentPlanCursor
      || nextRunAt !== (taskConfig.nextRunAt || '');
    taskConfig.commentPlanCursor = cursor;
    taskConfig.commentPlanDoneCount = doneCount;
    taskConfig.nextRunAt = nextRunAt;
    return changed;
  }

  const imageRemaining = Math.max(0, Number(effective.imageDailyLimit) - Math.max(counts.image, effective.synchronizedCounts?.image || 0));
  const textRemaining = Math.max(0, Math.min(1, Number(effective.textDailyLimit) || 0) - Math.max(counts.text, effective.synchronizedCounts?.text || 0));
  const generated = generateDownloadPlan(taskConfig, now, { remainingCount: imageRemaining + textRemaining });
  taskConfig.commentPlanDate = generated.date;
  taskConfig.commentPlan = generated.plan;
  taskConfig.commentKindPlan = buildCommentKindPlan(effective, effective.synchronizedCounts || counts);
  taskConfig.commentPlanCursor = generated.cursor;
  taskConfig.commentPlanDoneCount = doneCount;
  taskConfig.nextRunAt = generated.nextRunAt;
  return true;
}

function ensureCommentKindPlan(taskConfig, counts, planLength, cursor) {
  const current = Array.isArray(taskConfig.commentKindPlan) ? taskConfig.commentKindPlan : [];
  if (current.length === planLength
    && current.slice(cursor).every((kind) => kind === 'image' || kind === 'text')) return false;
  const pendingKinds = buildCommentKindPlan(taskConfig, counts);
  taskConfig.commentKindPlan = [
    ...Array(cursor).fill(''),
    ...pendingKinds.slice(0, Math.max(0, planLength - cursor))
  ];
  while (taskConfig.commentKindPlan.length < planLength) taskConfig.commentKindPlan.push('text');
  return true;
}

function scheduledCommentKind(taskConfig) {
  const cursor = Math.max(0, Number(taskConfig.commentPlanCursor) || 0);
  const kind = Array.isArray(taskConfig.commentKindPlan) ? taskConfig.commentKindPlan[cursor] : '';
  return kind === 'image' || kind === 'text' ? kind : '';
}

export function advanceCommentPlan(taskConfig) {
  const plan = Array.isArray(taskConfig.commentPlan) ? taskConfig.commentPlan : [];
  const cursor = Math.min(plan.length, Math.max(0, Number(taskConfig.commentPlanCursor) || 0) + 1);
  taskConfig.commentPlanCursor = cursor;
  taskConfig.commentPlanDoneCount = Math.max(0, Number(taskConfig.commentPlanDoneCount) || 0) + 1;
  taskConfig.nextRunAt = plan[cursor] || '';
}

function countTodayFinishPrintAttempts(runs = [], taskConfig = {}, profileId = '', includeLegacyRuns = false) {
  const timezone = taskConfig.timezone || 'Europe/Madrid';
  const today = dayKey(timezone);
  return runs.filter((run) => run.source === 'schedule' && isFinishPrintStartRun(run)
    && (!profileId || finishPrintRunMatchesProfile(run, { ...taskConfig, id: profileId }, includeLegacyRuns))
    && dayKey(timezone, new Date(run.finishedAt || run.createdAt)) === today).length;
}

function automationGapDelay(config, taskId, now = new Date()) {
  const lastOtherRunAt = latestOtherTaskRunAt(config, taskId);
  if (!lastOtherRunAt) return null;

  const earliest = new Date(lastOtherRunAt.getTime() + MIN_AUTOMATION_GAP_MINUTES * 60 * 1000);
  return earliest > now ? earliest : null;
}

function latestOtherTaskRunAt(config, taskId) {
  let latest = null;
  for (const otherTaskId of TASK_IDS) {
    if (otherTaskId === taskId) continue;
    const timestamp = config.tasks?.[otherTaskId]?.lastRunAt;
    if (!timestamp) continue;
    const date = new Date(timestamp);
    if (Number.isNaN(date.getTime())) continue;
    if (!latest || date > latest) latest = date;
  }
  return latest;
}

export function delayPendingTaskPlan(taskConfig, taskId, delayedRunAt) {
  const target = new Date(delayedRunAt);
  if (Number.isNaN(target.getTime())) return taskConfig;

  const planFields = {
    modelDownloads: ['downloadPlan', 'downloadPlanCursor'],
    finishPrint: ['printPlan', 'printPlanCursor'],
    comments: ['commentPlan', 'commentPlanCursor']
  }[taskId];
  if (!planFields) {
    taskConfig.nextRunAt = target.toISOString();
    return taskConfig;
  }

  const [planKey, cursorKey] = planFields;
  const plan = Array.isArray(taskConfig[planKey]) ? [...taskConfig[planKey]] : [];
  const cursor = Math.min(plan.length, Math.max(0, Number(taskConfig[cursorKey]) || 0));
  const current = new Date(plan[cursor] || taskConfig.nextRunAt || '');
  if (!plan[cursor] || Number.isNaN(current.getTime()) || target <= current) {
    taskConfig.nextRunAt = target.toISOString();
    return taskConfig;
  }

  const shiftMs = target.getTime() - current.getTime();
  for (let index = cursor; index < plan.length; index += 1) {
    const planned = new Date(plan[index]);
    if (!Number.isNaN(planned.getTime())) plan[index] = new Date(planned.getTime() + shiftMs).toISOString();
  }
  taskConfig[planKey] = plan;
  taskConfig.nextRunAt = plan[cursor] || target.toISOString();
  return taskConfig;
}

async function executePendingTask(taskId, taskConfig, options, config) {
  const runs = await readRuns();
  const progress = dailyProgress(config, runs);
  if (options.source === 'schedule' && progress.catalog?.[taskId]?.missingDays && !options.cleanupOnly) {
    return { success: true, skipped: true, message: 'Programación en pausa. La tarea no aparece en las tareas diarias de Creality Cloud.' };
  }
  if (taskId === 'uploadDesigns' && options.source === 'schedule' && progress.catalog?.uploadDesigns) {
    taskConfig = { ...taskConfig, dailyLimit: Math.min(taskConfig.dailyLimit, progress.limits.uploadDesigns) };
    options = { ...options, remainingReward: progress.remaining.uploadDesigns };
  }
  if (taskId === 'modelBoosts' && progress.counters.modelBoosts >= (progress.limits?.modelBoosts || 1)) {
    return { success: true, skipped: true,
      message: 'Ya se ha utilizado el boost de hoy. Solo se recompensa uno al día; la ejecución manual y la programada están bloqueadas hasta mañana.',
      details: { reason: 'BOOST_DAILY_LIMIT', synchronized: true, dailyCount: progress.counters.modelBoosts } };
  }
  if (!(taskId === 'makeNow' && options.source === 'manual')
    && !options.cleanupOnly && !options.refreshCapacityOnly && !options.rateOnly && progress.counters[taskId] > 0 && progress.remaining[taskId] === 0) {
    return { success: true, skipped: true, message: 'El objetivo diario ya está completado según el progreso sincronizado.',
      details: { synchronized: true, dailyCount: progress.counters[taskId] } };
  }
  if (taskId === 'comments') {
    const kind = options.commentKind;
    if (kind && progress.remaining[kind === 'image' ? 'commentImage' : 'commentText'] === 0) {
      options = { ...options, commentKind: progress.remaining.commentImage > 0 ? 'image' : 'text' };
    }
    taskConfig = commentRuntimeConfig(taskConfig, progress);
  }
  if (taskId === 'modelDownloads' && !options.single && !options.test) taskConfig = { ...taskConfig, dailyLimit: Math.min(taskConfig.dailyLimit, progress.remaining.modelDownloads) };
  return executeTask(taskId, taskConfig, options, config);
}

function executeTask(taskId, taskConfig, options, config) {
  const ownershipOptions = { ...options, ownUserId: config.crealityProfile?.userId || '' };
  if (taskId === 'uploadDesigns') return runUploadDesigns(taskConfig, ownershipOptions);
  if (taskId === 'makeNow') return runMakeNow(taskConfig, options);
  if (taskId === 'rateMake') return runRateProfile(taskConfig, options);
  if (taskId === 'creality') return runCrealityCheckin({ ...options, timezone: taskConfig.timezone });
  if (taskId === 'finishPrint') {
    return startVirtualPrint({ ...(options.finishPrintSelection
      ? manualVirtualPrintConfig(taskConfig, options.finishPrintSelection)
      : taskConfig), signal: options.signal });
  }
  if (taskId === 'modelDownloads') return runModelDownloads(taskConfig, ownershipOptions);
  if (taskId === 'comments') return runModelComment(taskConfig, ownershipOptions);
  if (taskId === 'modelBoosts') {
    return runModelBoost({
      ...taskConfig,
      ownUserId: ownershipOptions.ownUserId,
      executionSource: options.source,
      signal: options.signal
    });
  }
  if (taskId === 'modelLikes') return runModelAction('like_model', taskConfig, ownershipOptions);
  if (taskId === 'modelCollections') return runModelAction('add_to_collection', taskConfig, ownershipOptions);
  throw new Error(`Tarea desconocida: ${taskId}`);
}

function updatePointsCounter(config, result) {
  const snapshot = pointsSummaryFromResult(result);
  if (!snapshot) return;
  config.points = mergePointsState(config.points, snapshot);
}

function formatRunMessage(taskId, status, result) {
  if (status === 'skipped') return result.message || 'Sin trabajo pendiente';
  if (taskId === 'creality') {
    return result.message || (status === 'success' ? 'Check-in completado' : 'Check-in fallido');
  }
  if (taskId === 'modelLikes') {
    return result.message || (status === 'success' ? 'Me gusta completado.' : 'Me gusta fallido.');
  }
  if (taskId === 'modelCollections') {
    return result.message || (status === 'success' ? 'Añadido a la colección.' : 'Colección fallida.');
  }
  if (taskId === 'comments') {
    return result.message || (status === 'success' ? 'Comentario publicado.' : 'Comentario fallido.');
  }
  return result.message || (status === 'success' ? 'Tarea completada.' : 'Tarea fallida.');
}

export async function notifyTaskResult(config, taskId, status, result, healthEvent = {}) {
  if (taskId === 'rateMake' && !RATE_PROFILE_ENABLED) return;
  if (taskId === 'rateMake' && status === 'skipped') {
    const warning = rateProfileWarning(result);
    if (warning && config.telegram.notifyOnRateMakeWarning !== false) {
      await sendTelegram(config, warning).catch((error) => console.error('[telegram]', error.message));
    }
    return;
  }
  if (status === 'skipped') return;


  if (healthEvent.paused) {
    if (healthEvent.incident?.code === 'LOGIN_REQUIRED') {
      const recovery = await attemptAutomaticSessionRecovery(config, { force: true });
      if (recovery.recovered) return;
      if (config.telegram.enabled) {
        await sendTelegram(
          config,
          sessionClosedNotification(recovery)
        ).catch((error) => {
          console.error('[telegram]', error.message);
        });
      }
    } else if (shouldNotifyIncident(config, taskId)) {
      const pauseUntil = formatPauseUntil(healthEvent.pausedUntil, config.tasks?.[taskId]?.timezone);
      const source = healthEvent.pauseSource === 'retry-after' ? ' (indicado por Creality Cloud)' : '';
      await sendTelegram(config, `❌ CC Tools Dev: Automatizaciones pausadas\n${healthEvent.reason}${pauseUntil ? `\nReanudación prevista: ${pauseUntil}${source}` : ''}\nRevisa el diagnóstico en Logs.`).catch((error) => {
        console.error('[telegram]', error.message);
      });
    }
    return;
  }

  if (healthEvent.recovered && config.telegram.enabled) {
    await sendTelegram(config, '✅ CC Tools Dev: Creality Cloud vuelve a estar disponible. Las automatizaciones se han reanudado.').catch((error) => {
      console.error('[telegram]', error.message);
    });
  }

  if (taskId === 'uploadDesigns') {
    const uploaded = result.details?.uploaded || [];
    const failures = result.details?.failures || [];
    if (uploaded.length && config.telegram.notifyOnUploadDesign !== false) {
      await sendTelegram(config, '✅ CC Tools Dev: Diseño subido\n' +
        uploaded.map(item => `${item.name}: ${item.url}`).join('\n'))
        .catch(error => console.error('[telegram]', error.message));
    }
    if ((failures.length || status !== 'success') && config.telegram.notifyOnUploadDesignError !== false) {
      await sendTelegram(config, '❌ CC Tools Dev: Falló Subir un diseño\n' +
        (failures.map(item => `${item.name || 'Diseño'}: ${item.message || item.error || 'Error desconocido'}`).join('\n') || result.message || 'Revisa el Log.'))
        .catch(error => console.error('[telegram]', error.message));
    }
    return;
  }

  if (taskId === 'rateMake') {
    const notify = status === 'success' ? config.telegram.notifyOnRateMake : config.telegram.notifyOnRateMakeError;
    if (notify !== false) {
      const launched = result.details?.rateProfile?.status === 'launched';
      const icon = status !== 'success' ? '❌' : launched ? '🖨️' : '⭐';
      await sendTelegram(config, `${icon} CC Tools Dev: ${result.message || 'Valorar perfil impresión fallido. Revisa el Log.'}`)
        .catch((error) => console.error('[telegram]', error.message));
    }
    const quota = result.details?.rateProfile?.sliceRight;
    if (quota && !quota.isVip && quota.remainingSpeedUpCount === 0 && config.telegram.notifyOnRateMakeWarning !== false) {
      await sendTelegram(config, '⚠️ CC Tools Dev: Se han agotado los laminados acelerados de este mes (cuenta no miembro de Creality Cloud). Las próximas impresiones de perfiles pueden tardar más o no laminarse.')
        .catch((error) => console.error('[telegram]', error.message));
    }
    return;
  }

  if (taskId === 'makeNow') {
    if (config.telegram.notifyOnMakeNowToolFull !== false) {
      for (const tool of result.details?.newlyFullTools || []) {
        await sendTelegram(config, makeNowToolFullNotification(tool)).catch((error) => console.error('[telegram]', error.message));
      }
    }
    if (result.details?.capacityRefresh) return;
    const notify = status === 'success' ? config.telegram.notifyOnMakeNow : config.telegram.notifyOnMakeNowError;
    if (notify !== false) {
      await sendTelegram(config, (status === 'success' ? '🎨 CC Tools Dev: ' : '❌ CC Tools Dev: ') + (result.message || 'MakeNow fallido. Revisa el Log.'))
        .catch((error) => console.error('[telegram]', error.message));
    }
    return;
  }

  if (taskId === 'modelBoosts') {
    const design = result.details?.boosted?.[0] || result.details?.acted?.[0];
    const failures = result.details?.failures || [];
    if (status === 'success' && config.telegram.notifyOnModelBoost !== false && design) {
      await sendTelegram(config, `🚀 CC Tools Dev: Boost aplicado\n<a href="${escapeTelegramHtmlAttribute(design.url)}">${escapeTelegramHtml(design.title)}</a>`, {
        parseMode: 'HTML'
      }).catch((error) => console.error('[telegram]', error.message));
    }
    if (status !== 'success' && config.telegram.notifyOnModelBoostError !== false) {
      const failure = failures[0];
      await sendTelegram(config, `❌ CC Tools Dev: Falló Impulsar diseños\n${failure?.title || 'Diseño desconocido'}\n${publicError(failure)}`)
        .catch((error) => console.error('[telegram]', error.message));
    }
    return;
  }
  if (taskId === 'finishPrint') {
    if (status !== 'success' && config.telegram.notifyOnFinishPrintError !== false) {
      const failure = result.details?.failures?.[0];
      const fileName = result.details?.file?.name || 'G-code';
      await sendTelegram(
        config,
        `❌ CC Tools Dev: Error al enviar una impresión\n${fileName}\n${publicError(failure)}`
      ).catch((error) => {
        console.error('[telegram]', error.message);
      });
    }
    return;
  }

  if (healthEvent.incidentActive) return;

  if (taskId === 'creality') {
    if (shouldNotify(config, status)) {
      await sendTelegram(config, formatCheckinTelegramMessage(status, result)).catch((error) => {
        console.error('[telegram]', error.message);
      });
    }
    return;
  }

  if (taskId === 'modelDownloads') {
    const downloaded = result.details?.downloaded || [];
    const failures = result.details?.failures || [];

    if (config.telegram.notifyOnDesignDownload !== false) {
      for (const design of downloaded) {
        await sendTelegram(config, `🎨 CC Tools Dev: Diseño descargado\n<a href="${escapeTelegramHtmlAttribute(design.url)}">${escapeTelegramHtml(design.title)}</a>`, {
          parseMode: 'HTML'
        }).catch((error) => {
          console.error('[telegram]', error.message);
        });
      }
    }

    if (config.telegram.notifyOnDesignError !== false) {
      if (failures.length) {
        const failure = failures[0];
        const suffix = failures.length > 1 ? `\n${failures.length} intentos fallidos en esta ejecución.` : '';
        await sendTelegram(config, `❌ CC Tools Dev: Descarga de diseño fallida\n${failure.title || 'Diseño desconocido'}\n${publicError(failure)}${suffix}`).catch((error) => {
          console.error('[telegram]', error.message);
        });
      }
    }
  }

  if (taskId === 'comments') {
    const acted = result.details?.acted || [];
    const failures = result.details?.failures || [];
    if (status === 'success' && config.telegram.notifyOnComment !== false) {
      for (const design of acted) {
        const type = design.commentKind === 'image' ? 'con imagen' : 'sin imagen';
        const icon = design.commentKind === 'image' ? '🖼️' : '💬';
        await sendTelegram(config, `${icon} CC Tools Dev: Comentario ${type} publicado\n<a href="${escapeTelegramHtmlAttribute(design.url)}">${escapeTelegramHtml(design.title)}</a>`, {
          parseMode: 'HTML'
        }).catch((error) => console.error('[telegram]', error.message));
      }
    }
    if (status !== 'success' && config.telegram.notifyOnCommentError !== false && failures.length) {
      const failure = failures[0];
      await sendTelegram(config, `❌ CC Tools Dev: Comentario fallido\n${failure.title || 'Diseño desconocido'}\n${publicError(failure)}`)
        .catch((error) => console.error('[telegram]', error.message));
    }
    return;
  }

  if (taskId === 'modelLikes' || taskId === 'modelCollections') {
    const info = actionInfo(taskId === 'modelLikes' ? 'like_model' : 'add_to_collection');
    const acted = result.details?.acted || [];
    const failures = result.details?.failures || [];

    const notifySuccess = taskId === 'modelLikes'
      ? config.telegram.notifyOnModelLike !== false
      : config.telegram.notifyOnModelCollection !== false;
    const notifyError = taskId === 'modelLikes'
      ? config.telegram.notifyOnModelLikeError !== false
      : config.telegram.notifyOnModelCollectionError !== false;

    if (notifySuccess) {
      for (const design of acted) {
        await sendTelegram(config, `${info.telegramSuccess}\n<a href="${escapeTelegramHtmlAttribute(design.url)}">${escapeTelegramHtml(design.title)}</a>`, {
          parseMode: 'HTML'
        }).catch((error) => {
          console.error('[telegram]', error.message);
        });
      }
    }

    if (notifyError) {
      if (failures.length || status !== 'success') {
        const failure = failures[0] || { error: result.message };
        await sendTelegram(config, `${info.telegramError}\n${failure.title || 'Diseño desconocido'}\n${publicError(failure)}`).catch((error) => {
          console.error('[telegram]', error.message);
        });
      }
    }
  }
}

function formatCheckinTelegramMessage(status, result = {}) {
  if (status !== 'success') return '❌ CC Tools Dev: Check-in fallido';
  return result.details?.checkin?.status === 'already_done'
    ? '✅ CC Tools Dev: Check-in ya realizado'
    : '✅ CC Tools Dev: Check-in completado con éxito';
}

function updateDependentModelActions(config, taskId, result) {
  if (taskId !== 'modelDownloads') return;
  const downloaded = result.details?.downloaded?.length || 0;
  if (downloaded <= 0) return;

  for (const dependentTaskId of ['modelLikes', 'modelCollections']) {
    const task = config.tasks[dependentTaskId];
    if (!task?.enabled) continue;
    task.nextRunAt = scheduleNextRun(task, new Date());
  }

}

export function updateModelBoostState(config, taskId, result) {
  if (taskId !== 'modelBoosts') return;
  const task = config.tasks.modelBoosts;
  if (Number.isFinite(Number(result.details?.ticketsAvailable))) {
    const consumed = result.details?.boostConsumed === true ? 1 : 0;
    task.availableBoosts = Math.max(0, (Number(result.details.ticketsAvailable) || 0) - consumed);
  }
  if (result.details?.availabilityCheckedAt) {
    task.availabilityCheckedAt = result.details.availabilityCheckedAt;
    task.availabilityDate = dayKey(task.timezone, new Date(result.details.availabilityCheckedAt));
  }
}

function shouldNotify(config, status) {
  if (status === 'success') return config.telegram.notifyOnSuccess !== false;
  return config.telegram.notifyOnError !== false;
}

async function holdForAutomationHealth(config) {
  if (config.migrationReview?.required) return true;
  const health = config.automationHealth || {};
  if (health.state !== 'paused') return false;
  if (health.reasonCode === 'LOGIN_REQUIRED') {
    const automatic = await attemptAutomaticSessionRecovery(config);
    if (automatic.recovered) return false;
    if (automatic.attempted) return true;
    try {
      const verification = await verifyPersistedSession();
      if (verification.authenticated) {
        resumeAfterAuthenticatedLogin(config, null, new Date(verification.checkedAt || Date.now()));
        return false;
      }
    } catch (error) {
      if (!['LOGIN_REQUIRED', 'BROWSER_BUSY', 'SESSION_CHECK_UNAVAILABLE'].includes(error?.code)) {
        console.warn('[session] No se pudo comprobar la recuperación:', error?.message || String(error));
      }
    }
    return true;
  }
  if (isSecurityChallengeCode(health.reasonCode)) {
    if (securityChallengeRecheckRunning || browserChallengeState().active || browserManagerState().mode !== 'idle') return true;
    const nextCheckAt = Date.parse(health.nextChallengeCheckAt || '');
    if (Number.isFinite(nextCheckAt) && nextCheckAt > Date.now()) return true;
    securityChallengeRecheckRunning = true;
    try {
      let verification = null, failure = null;
      try { verification = await verifyPersistedSession(); }
      catch (error) { failure = error; }
      // Checking a session can wait for human intervention. Never overwrite a
      // different pause, migration review or manual resume made during that wait.
      const latest = await readConfig();
      const currentHealth = latest.automationHealth || {};
      if (latest.migrationReview?.required || currentHealth.state !== 'paused'
        || currentHealth.reasonCode !== health.reasonCode || currentHealth.pausedAt !== health.pausedAt
        || currentHealth.lastIncidentAt !== health.lastIncidentAt) return true;
      const checkedAt = new Date();
      if (failure?.code === 'LOGIN_REQUIRED') {
        pauseForExpiredSession(latest, health.pauseTaskId || '', failure.diagnostic || failure, checkedAt);
      } else if (verification?.authenticated === true) {
        latest.crealitySession = { ...(latest.crealitySession || {}), authenticated: true,
          checkedAt: checkedAt.toISOString(), reason: '' };
        latest.automationHealth = { ...currentHealth, state: 'active', reasonCode: '', reason: '',
          pausedAt: '', pausedUntil: '', pauseSource: '', pauseTaskId: '',
          lastRecoveredAt: checkedAt.toISOString(), lastChallengeCheckAt: checkedAt.toISOString(), nextChallengeCheckAt: '' };
      } else {
        latest.automationHealth = { ...currentHealth, lastChallengeCheckAt: checkedAt.toISOString(),
          nextChallengeCheckAt: new Date(checkedAt.getTime() + SECURITY_CHALLENGE_RECHECK_MS).toISOString() };
      }
      await writeConfig(latest);
      config.automationHealth = latest.automationHealth;
      config.crealitySession = latest.crealitySession;
      return latest.automationHealth.state !== 'active';
    } finally { securityChallengeRecheckRunning = false; }
  }
  const pausedUntil = Date.parse(health.pausedUntil || '');
  if (health.reasonCode === 'CREALITY_SERVICE_UNAVAILABLE'
    && Number.isFinite(pausedUntil)
    && pausedUntil <= Date.now()) {
    config.automationHealth = {
      ...health,
      state: 'active',
      pausedAt: '',
      pausedUntil: '',
      pauseSource: '',
      pauseTaskId: '',
      nextChallengeCheckAt: ''
    };
    await writeConfig(config);
    return false;
  }
  if (!isGlobalBlockingIncident(health) || (Number.isFinite(pausedUntil) && pausedUntil <= Date.now())) {
    config.automationHealth = {
      ...health,
      state: 'active',
      reasonCode: '',
      reason: '',
      pausedAt: '',
      pausedUntil: '',
      pauseSource: '',
      pauseTaskId: '',
      nextChallengeCheckAt: ''
    };
    await writeConfig(config);
    return false;
  }
  return true;
}

export function updateAutomationHealth(config, taskId, status, result = {}) {
  const health = config.automationHealth || {};
  const incident = result.details?.incident;
  const wasPaused = health.state === 'paused';

  if (status === 'success' && Math.max(0, Number(health.serviceFailureCount) || 0) > 0) {
    const recovered = health.serviceUnavailableNotified === true;
    config.automationHealth = {
      ...health,
      state: 'active',
      reasonCode: '',
      reason: '',
      pausedAt: '',
      pausedUntil: '',
      lastRecoveredAt: new Date().toISOString(),
      pauseSource: '',
      pauseTaskId: '',
      serviceFailureCount: 0,
      serviceFailureAt: '',
      serviceUnavailableNotified: false,
      nextChallengeCheckAt: ''
    };
    return recovered ? { recovered: true } : { serviceRecovered: true };
  }

  if (incident?.systemic && isGlobalBlockingIncident(incident)) {
    const now = new Date();
    const rewardCooldown = incident.code === 'RATE_LIMIT_CONFIRMED';
    const rewardCooldownDate = localDateKey(now);
    const previousRewardCount = health.rewardCooldownDate === rewardCooldownDate
      ? Math.max(0, Number(health.rewardCooldownCount) || 0)
      : 0;
    const rewardCooldownCount = rewardCooldown ? previousRewardCount + 1 : previousRewardCount;
    const loginRequired = incident.code === 'LOGIN_REQUIRED';
    const securityChallenge = isSecurityChallengeCode(incident.code);
    if (loginRequired) pauseForExpiredSession(config, taskId, incident, now);
    const durationMs = incidentPauseMilliseconds(incident, now);
    const pauseSource = ['RATE_LIMITED', 'RATE_LIMIT_CONFIRMED'].includes(incident.code)
      && parseRetryAfterMilliseconds(incident.retryAfter, now) !== null
      ? 'retry-after'
      : 'policy';
    config.automationHealth = {
      ...(config.automationHealth || health),
      state: 'paused',
      reasonCode: incident.code,
      reason: incident.message,
      pausedAt: now.toISOString(),
      pausedUntil: loginRequired ? '' : new Date(now.getTime() + durationMs).toISOString(),
      lastIncidentAt: now.toISOString(),
      rewardCooldownDate: rewardCooldown ? rewardCooldownDate : health.rewardCooldownDate || '',
      rewardCooldownCount,
      pauseSource: loginRequired ? 'session' : pauseSource,
      pauseTaskId: taskId,
      lastChallengeCheckAt: securityChallenge ? '' : health.lastChallengeCheckAt || '',
      nextChallengeCheckAt: securityChallenge ? new Date(now.getTime() + SECURITY_CHALLENGE_RECHECK_MS).toISOString() : ''
    };
    return {
      paused: !wasPaused || health.reasonCode !== incident.code,
      incidentActive: true,
      reason: incident.message,
      incident,
      pausedUntil: config.automationHealth.pausedUntil,
      pauseSource: config.automationHealth.pauseSource
    };
  }

  if (incident?.systemic) {
    config.automationHealth = {
      ...health,
      lastIncidentAt: new Date().toISOString(),
      lastIncidentCode: incident.code,
      lastIncidentTaskId: taskId
    };
    return { isolatedIncident: true, incident };
  }

  const rewardRecovered = result.details?.rewardVerification?.status === 'credited';
  if (status === 'success' && wasPaused
    && (health.reasonCode !== 'REWARD_COOLDOWN_SUSPECTED' || rewardRecovered)) {
    config.automationHealth = {
      ...health,
      state: 'active',
      reasonCode: '',
      reason: '',
      pausedAt: '',
      pausedUntil: '',
      lastRecoveredAt: new Date().toISOString(),
      rewardCooldownDate: rewardRecovered ? '' : health.rewardCooldownDate || '',
      rewardCooldownCount: rewardRecovered ? 0 : Math.max(0, Number(health.rewardCooldownCount) || 0),
      pauseSource: '',
      pauseTaskId: '',
      nextChallengeCheckAt: ''
    };
    return { recovered: true };
  }
  return {};
}

export function isGlobalBlockingIncident(incident = {}) {
  const code = String(incident.code || incident.reasonCode || '');
  return new Set([
    'RATE_LIMITED',
    'RATE_LIMIT_CONFIRMED',
    'CREALITY_SERVICE_UNAVAILABLE',
    'LOGIN_REQUIRED',
    'SECURITY_CHALLENGE',
    'SECURITY_CHALLENGE_TIMEOUT',
    'SECURITY_CHALLENGE_DATADOME',
    'SECURITY_CHALLENGE_CLOUDFLARE',
    'CAPTCHA_REQUIRED'
  ]).has(code);
}

function isSecurityChallengeCode(value = '') {
  return ['SECURITY_CHALLENGE', 'SECURITY_CHALLENGE_TIMEOUT', 'SECURITY_CHALLENGE_DATADOME',
    'SECURITY_CHALLENGE_CLOUDFLARE', 'CAPTCHA_REQUIRED'].includes(String(value));
}

export function transientCrealityServiceFailure(error) {
  if (error === null || error === undefined) return null;
  if (typeof error === 'object'
    && !(error instanceof Error)
    && Object.keys(error).length === 0) return null;
  const normalized = normalizeCaughtError(error, {
    code: 'EMPTY_TASK_ERROR',
    message: 'La tarea terminó sin devolver información sobre el error.',
    phase: 'clasificación de disponibilidad'
  });
  const diagnostic = normalized.diagnostic || normalized;
  const code = String(normalized.code || diagnostic.code || '');
  const message = normalized.technical || normalized.message || diagnostic.message || String(normalized);
  const httpStatus = Number(
    normalized.httpStatus
    || diagnostic.httpStatus
    || String(message).match(/HTTP\s+(502|503|504)/i)?.[1]
  );
  const navigationTimeout = /page\.goto: Timeout \d+ms exceeded|Navigation timeout/i.test(message);
  const unavailable = code === 'CREALITY_SERVICE_UNAVAILABLE'
    || code === 'EMPTY_BROWSER_ERROR'
    || code === 'EMPTY_TASK_ERROR'
    || code === 'EMPTY_DOWNLOAD_ERROR'
    || code === 'EMPTY_DOWNLOAD_ACTION_ERROR'
    || (code === 'PAGE_INCOMPLETE' && diagnostic.systemic === true)
    || navigationTimeout
    || (code === 'CREALITY_HTTP_ERROR' && [502, 503, 504].includes(httpStatus));
  if (!unavailable) return null;

  return {
    code: 'CREALITY_SERVICE_UNAVAILABLE',
    category: 'network',
    systemic: true,
    message: 'Creality Cloud no está disponible temporalmente.',
    technical: String(message),
    httpStatus: Number.isFinite(httpStatus) ? httpStatus : null,
    sourceCode: code || 'UNKNOWN_SERVICE_FAILURE',
    url: diagnostic.url || normalized.url || '',
    detectedAt: new Date().toISOString()
  };
}

export function recordCrealityServiceFailure(config, taskId, failure, now = new Date()) {
  const health = config.automationHealth || {};
  const previousFailureAt = Date.parse(health.serviceFailureAt || '');
  const recent = Number.isFinite(previousFailureAt)
    && now.getTime() - previousFailureAt <= 2 * 60 * 60 * 1000;
  const previousCount = recent ? Math.max(0, Number(health.serviceFailureCount) || 0) : 0;
  const failureCount = previousCount + 1;
  const retryMinutes = Math.min(60, 10 * (2 ** Math.max(0, failureCount - 1)));
  const confirmed = failureCount >= 2;
  const alreadyNotified = recent && health.serviceUnavailableNotified === true;
  const retryAt = new Date(now.getTime() + retryMinutes * 60 * 1000);

  config.automationHealth = {
    ...health,
    state: confirmed ? 'paused' : 'active',
    reasonCode: 'CREALITY_SERVICE_UNAVAILABLE',
    reason: failure.message,
    pausedAt: confirmed ? (health.pausedAt || now.toISOString()) : '',
    pausedUntil: confirmed ? retryAt.toISOString() : '',
    lastIncidentAt: now.toISOString(),
    pauseSource: confirmed ? 'service-backoff' : '',
    pauseTaskId: confirmed ? taskId : '',
    serviceFailureCount: failureCount,
    serviceFailureAt: now.toISOString(),
    serviceUnavailableNotified: alreadyNotified || confirmed
  };

  return {
    retryAt,
    retryMinutes,
    failureCount,
    confirmed,
    notificationRequired: confirmed && !alreadyNotified
  };
}

function incidentPauseMilliseconds(incident, now = new Date()) {
  if (['RATE_LIMITED', 'RATE_LIMIT_CONFIRMED'].includes(incident.code)) {
    return parseRetryAfterMilliseconds(incident.retryAfter, now) ?? 60 * 60 * 1000;
  }
  if (['BROWSER_PROFILE_LOCKED', 'BROWSER_CLOSED'].includes(incident.code)) return 30 * 60 * 1000;
  if (incident.code === 'LOGIN_REQUIRED') return 24 * 60 * 60 * 1000;
  if (['SECURITY_CHALLENGE', 'SECURITY_CHALLENGE_DATADOME', 'SECURITY_CHALLENGE_CLOUDFLARE', 'CAPTCHA_REQUIRED'].includes(incident.code)) {
    return 12 * 60 * 60 * 1000;
  }
  return 6 * 60 * 60 * 1000;
}

export function parseRetryAfterMilliseconds(value, now = new Date()) {
  const raw = String(value || '').trim();
  if (!raw) return null;

  if (/^\d+(?:\.\d+)?$/.test(raw)) {
    return Math.max(60 * 1000, Math.ceil(Number(raw) * 1000));
  }

  const retryAt = Date.parse(raw);
  if (!Number.isFinite(retryAt)) return null;
  return Math.max(60 * 1000, retryAt - new Date(now).getTime());
}

function minutesUntilTomorrow(now) {
  const tomorrow = new Date(now);
  tomorrow.setHours(24, 15, 0, 0);
  return Math.max(1, Math.ceil((tomorrow.getTime() - now.getTime()) / 60000));
}

function localDateKey(value) {
  const date = new Date(value);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

function formatPauseUntil(value, timezone = 'Europe/Madrid') {
  const date = new Date(value || '');
  if (Number.isNaN(date.getTime())) return '';
  return new Intl.DateTimeFormat('es-ES', {
    timeZone: timezone || 'Europe/Madrid',
    dateStyle: 'short',
    timeStyle: 'short'
  }).format(date);
}

function shouldNotifyIncident(config, taskId) {
  if (!config.telegram?.enabled) return false;
  if (taskId === 'makeNow') return config.telegram.notifyOnMakeNowError !== false;
  if (taskId === 'creality') return config.telegram.notifyOnError !== false;
  if (taskId === 'modelDownloads') return config.telegram.notifyOnDesignError !== false;
  if (taskId === 'modelLikes') return config.telegram.notifyOnModelLikeError !== false;
  if (taskId === 'finishPrint') return config.telegram.notifyOnFinishPrintError !== false;
  if (taskId === 'comments') return config.telegram.notifyOnCommentError !== false;
  if (taskId === 'modelBoosts') return config.telegram.notifyOnModelBoostError !== false;
  if (taskId === 'modelCollections') return config.telegram.notifyOnModelCollectionError !== false;
  if (taskId === 'uploadDesigns') return config.telegram.notifyOnUploadDesignError !== false;
  if (taskId === 'rateMake') return config.telegram.notifyOnRateMakeError !== false;
  return false;
}

// Skipped runs of «Valorar perfil impresión» that need the user: nothing left to print.
export function rateProfileWarning(result = {}) {
  if (result.details?.reason === 'RATE_PROFILE_NO_CANDIDATE') return `⚠️ CC Tools Dev: ${result.message}`;
  return '';
}

export function completedDesignsNotification(designs = []) {
  if (!designs.length) return '';
  const titles = designs.slice(0, 15).map((design) => `• ${design.title || 'Diseño sin título'}`);
  if (designs.length > 15) titles.push(`… y ${designs.length - 15} más`);
  const heading = designs.length === 1 ? 'Diseño completado quitado' : `${designs.length} diseños completados quitados`;
  return [`✅ CC Tools Dev: ${heading} de la lista (${RATE_PROFILE_ENABLED ? 'Me gusta, Colección, Comentario, Boost y Perfil' : 'Me gusta, Colección, Comentario y Boost'})`, ...titles].join('\n');
}

function publicError(failure = {}) {
  return failure.diagnostic?.message || failure.error || 'Error desconocido';
}

function dayKey(timezone, date = new Date()) {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: timezone || 'Europe/Madrid',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  }).format(date);
}

function escapeTelegramHtml(value) {
  return String(value || '').replace(/[&<>]/g, (char) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;'
  })[char]);
}

function escapeTelegramHtmlAttribute(value) {
  return escapeTelegramHtml(value).replace(/"/g, '&quot;');
}

export function makeNowToolFullNotification(tool = {}) {
  return `🗂️ CC Tools Dev: MakeNow · ${tool.name} está lleno (${tool.used}/${tool.limit} proyectos)
`
    + 'No se usará para crear proyectos hasta que tenga espacio. Borra proyectos de esa herramienta en '
    + `${MAKENOW_HOME} y pulsa «Actualizar cupos» en la configuración de Crea un proyecto.`;
}
