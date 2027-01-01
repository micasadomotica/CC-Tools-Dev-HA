import { tryApiBoost } from './apiBoost.js';
import { runApiLottery } from './apiLottery.js';
import { browserFallbackResult, excludedApiDesign } from './apiDesignCommon.js';
import { apiReadPost } from './apiRead.js';
import { withAutomationBrowser } from './browserManager.js';
import { executeRaffle } from './crealityTask.js';
import {
  captureDiagnosticScreenshot,
  diagnoseTaskError,
  failureFromDiagnostic,
  inspectCrealityPage,
  observeCrealityPage
} from './crealityDiagnostics.js';
import { forwardAuthenticationHeaders } from './finishPrintDiscovery.js';
import { readPointsSummary } from './pointsCounter.js';
import { boostTotals, markDesignBoosted, readDesigns, readExcludedDesigns, readRuns, updateDesignOwnership } from './storage.js';
import { isOwnModel, readModelOwnership } from './modelOwnership.js';
import { readIncentiveProgressBatch } from './incentiveTasks.js';
import { excludeUnavailableModel, isUnavailableModel } from './unavailableModel.js';

const BOOST_PAGE_URL = 'https://www.crealitycloud.com/es/user/boost';
const BOOST_COUNT_URL = 'https://www.crealitycloud.com/api/cxy/v2/boost/count';
const BOOST_LIST_URL = 'https://www.crealitycloud.com/api/cxy/v2/boost/list';
const BOOST_PERMISSION_PATH = '/api/cxy/v2/boost/checkPermission';
const BOOST_URL = 'https://www.crealitycloud.com/api/cxy/v2/boost/boost';
const GREEN_CONTENT_URL = 'https://www.crealitycloud.com/api/cxy/v2/green/content';
const COMMENT_URL = 'https://www.crealitycloud.com/api/cxy/comment/postComment';
export const BOOST_BUTTON_TEXT = /^(Impulso|Impulsar|Boost|Impulsar\s+de\s*nuevo|Impulsar\s+nuevamente|Volver\s+a\s+impulsar|Boost\s+(?:it\s+)?again)$/i;
const REPEAT_BOOST_TEXT = /^(Impulsar\s+de\s*nuevo|Impulsar\s+nuevamente|Volver\s+a\s+impulsar|Boost\s+(?:it\s+)?again)$/i;

export async function runModelBoost(taskConfig = {}) {
  const excluded = await readExcludedDesigns();
  const allDesigns = await readDesigns();
  const totals = taskConfig.ownUserId ? await boostTotals(taskConfig.ownUserId) : {};
  const designs = selectBoostCandidates(
    allDesigns,
    taskConfig.ownUserId,
    taskConfig.favoriteOnly !== false, totals
  );
  if (!designs.length) return skipped('No hay modelos descargados aptos para impulsar.');

  const runs = await readRuns();
  const alreadyUsedToday = boostConsumedToday(runs, taskConfig.timezone)
    || allDesigns.some((design) => isToday(design.boostLastAt, taskConfig.timezone));
  const executionSource = taskConfig.executionSource === 'manual' ? 'manual' : 'schedule';
  if (shouldSkipBoostForDailyPreference(alreadyUsedToday, executionSource)) {
    return skipped('Ya se ha utilizado el boost de hoy. Solo se recompensa uno al día; la ejecución manual y la programada están bloqueadas hasta mañana.', {
      reason: 'BOOST_DAILY_LIMIT',
      alreadyUsedToday: true,
      executionSource
    });
  }
  const candidates = boostCandidatesForRun(designs, runs, taskConfig.timezone).filter(design => !excludedApiDesign({ id: design.modelGroupId, url: design.url, urlAlias: design.modelSlug }, excluded));
  const trace = {};
  const api = await tryApiBoost(candidates, taskConfig.ownUserId, { trace, excluded, signal: taskConfig.signal,
    canUse: async design => !excludedApiDesign({ id: design.modelGroupId, url: design.url }, await readExcludedDesigns()),
    markBoosted: id => markDesignBoosted(id, {accountId:taskConfig.ownUserId}), verify: verifyBoostLottery,
    raffle: async () => {
      const lottery = await runApiLottery(5, { userId: taskConfig.ownUserId, signal: taskConfig.signal });
      if (lottery) return lottery;
      const browserResult = await withAutomationBrowser({}, async context => executeRaffle(context.pages()[0] || await context.newPage(), [], { activeChannel: 5, skipApi: true }));
      return { ...browserResult, channel: 'browser' };
    }
  });
  if (api) { api.details.apiTrace = trace; return api; }

  return withAutomationBrowser({}, async (context) => {
    const page = context.pages()[0] || await context.newPage();
    const observer = observeCrealityPage(page, 'modelBoosts');
    const screenshots = [];
    let design = designs[0];
    let consumed = false;
    let ticketsAvailable = 0;
    let availabilityKnown = false;
    try {
      const progress = (await readIncentiveProgressBatch(page, observer, ['Model Boost']))['Model Boost'];
      if (!progress?.found || !Number.isInteger(progress.done) || progress.done < 0 || !(progress.valid > 0)) {
        throw taskError('BOOST_DAILY_PROGRESS_UNAVAILABLE', 'No se pudo comprobar el boost diario en Creality Cloud. No se ha gastado ningún boleto.');
      }
      if (progress.done >= 1) return skipped('El boost diario ya está completado en Creality Cloud. Solo se recompensa uno al día; las ejecuciones quedan bloqueadas hasta mañana.', {
        reason: 'BOOST_DAILY_LIMIT', alreadyUsedToday: true,
        rewardVerification: { before: progress }
      });
      let resolved = null;
      let ownModelsSkipped = 0;
      let rejectedModels = 0;
      let unresolvedModels = 0;
      const permissionRejections = [];
      const attemptedModels = [];
      const repeatedCandidates = [];
      // Inspect unboosted designs first. Repeated boosts are only a fallback.
      for (const candidate of candidates) {
        if (Number(candidate.boostCount) > 0) {
          repeatedCandidates.push(candidate);
          continue;
        }
        design = candidate;
        attemptedModels.push({
          designId: candidate.id || '',
          title: candidate.title || '',
          url: candidate.url || ''
        });
        const target = await resolveBoostTarget(page, candidate, observer, taskConfig.ownUserId);
        if (target?.unavailable) {
          attemptedModels.at(-1).state = 'unavailable_removed';
          continue;
        }
        attemptedModels.at(-1).state = target?.alreadyBoosted ? 'already_boosted'
          : target?.ownModel ? 'own_model' : target ? 'permission_checked' : 'button_or_permission_not_found';
        if (target?.alreadyBoosted) {
          repeatedCandidates.push(candidate);
          continue;
        }
        if (target?.ownModel) {
          ownModelsSkipped += 1;
          continue;
        }
        if (!target) {
          unresolvedModels += 1;
          continue;
        }
        if (target && !availabilityKnown) {
          const availability = await readBoostAvailability(page, target.authenticationHeaders);
          ticketsAvailable = availability.ticketsAvailable;
          availabilityKnown = true;
        }
        const disposition = target ? boostAttemptDisposition({
          ticketsAvailable,
          permissionAccepted: boostResponseAccepted(target.permission)
        }) : '';
        if (disposition === 'no_tickets') {
          return skipped('No hay boletos boost disponibles.', {
            ticketsAvailable: 0,
            availabilityCheckedAt: new Date().toISOString()
          });
        }
        if (disposition === 'not_allowed') {
          rejectedModels += 1;
          permissionRejections.push({
            designId: candidate.id || '',
            title: candidate.title || '',
            modelGroupId: target.modelGroupId || '',
            permission: target.permission
          });
          continue;
        }
        resolved = target;
        if (resolved) break;
      }
      if (!resolved && !unresolvedModels && !rejectedModels) {
        for (const candidate of repeatedCandidates) {
          design = candidate;
          const target = await resolveBoostTarget(page, candidate, observer, taskConfig.ownUserId, { allowRepeat: true });
          if (target?.unavailable) continue;
          if (target?.ownModel) { ownModelsSkipped += 1; continue; }
          attemptedModels.push({ designId: candidate.id || '', title: candidate.title || '', url: candidate.url || '', repeat: true });
          if (!target) { unresolvedModels += 1; continue; }
          if (!availabilityKnown) {
            ({ ticketsAvailable } = await readBoostAvailability(page, target.authenticationHeaders));
            availabilityKnown = true;
          }
          if (!ticketsAvailable) return skipped('No hay boletos boost disponibles.', {
            ticketsAvailable: 0, availabilityCheckedAt: new Date().toISOString()
          });
          if (!boostResponseAccepted(target.permission)) {
            rejectedModels += 1;
            permissionRejections.push({ designId: candidate.id || '', modelGroupId: target.modelGroupId, permission: target.permission });
            continue;
          }
          resolved = target;
          break;
        }
      }
      const attemptDetails = {
        executionSource,
        totalCandidates: designs.length,
        candidateLimit: candidates.length,
        previouslyBoostedModels: repeatedCandidates.length,
        attemptedModels,
        ownModelsSkipped,
        rejectedModels,
        unresolvedModels,
        permissionRejections
      };
      if (!resolved && rejectedModels === attemptedModels.length) {
        const error = taskError('BOOST_NOT_ALLOWED', 'Creality Cloud no permite impulsar ninguno de los diseños revisados.');
        error.technical = JSON.stringify({ ticketsAvailable, ...attemptDetails });
        throw error;
      }
      if (!resolved && ownModelsSkipped === attemptedModels.length) {
        return skipped('Los diseños disponibles pertenecen al usuario conectado y se han omitido.');
      }
      if (!resolved) {
        const error = taskError(
          'BOOST_TARGET_NOT_FOUND',
          `No se pudo preparar un diseño para recibir el boost tras revisar ${attemptedModels.length} modelo${attemptedModels.length === 1 ? '' : 's'}.`
        );
        error.technical = JSON.stringify(attemptDetails);
        throw error;
      }

      const { modelGroupId, authenticationHeaders } = resolved;

      const safety = await postJson(page, GREEN_CONTENT_URL, {
        sourceType: 'comment',
        contents: [{ dataId: 'modelCommentDesc', content: '¡Gran diseño!' }]
      }, authenticationHeaders);
      ensureAccepted(safety, 'BOOST_COMMENT_REJECTED', 'Creality Cloud rechazó el comentario asociado al boost.');

      const boost = await postJson(page, BOOST_URL, { modelId: modelGroupId }, authenticationHeaders);
      ensureAccepted(boost, 'BOOST_REJECTED', 'Creality Cloud rechazó el boleto boost.');
      consumed = true;
      const updatedDesign = await markDesignBoosted(design.id, {accountId:taskConfig.ownUserId});

      const comment = await postJson(page, COMMENT_URL, {
        item: {
          type: 1,
          contentItems: [{ text: '¡Gran diseño!', label: '[!有创意/创新]Creativo', type: 104 }],
          isBoost: true,
          targetId: modelGroupId
        }
      }, authenticationHeaders);
      ensureAccepted(comment, 'BOOST_COMMENT_FAILED', 'El boost se aplicó, pero no se pudo publicar su comentario especial.');

      const pointsBeforeRaffle = await readPointsSummary(page, { timezone: taskConfig.timezone });
      const raffle = await executeRaffle(page, screenshots, { activeChannel: 5 });
      const pointsSummary = await readPointsSummary(page, {
        timezone: taskConfig.timezone,
        fallbackTotal: pointsBeforeRaffle?.total
      });
      const rewardVerification = verifyBoostLottery(raffle);
      const boosted = [{ ...(updatedDesign || design), modelGroupId, rewardVerification }];

      if (rewardVerification.status !== 'lottery_completed') {
        const diagnostic = {
          code: 'BOOST_LOTTERY_NOT_CONFIRMED',
          category: 'reward',
          systemic: false,
          message: 'El boost se aplicó, pero no se pudo confirmar la lotería.',
          url: design.url
        };
        const screenshot = await captureDiagnosticScreenshot(page, 'model-boosts', diagnostic.code);
        if (screenshot) screenshots.push(screenshot);
        return {
          success: false,
          message: 'Boost aplicado, pero no se pudo confirmar la lotería.',
          details: {
            boostConsumed: true, selectionReason: design.selectionReason,
            boosted,
            acted: boosted,
            ticketsAvailable,
            availabilityCheckedAt: new Date().toISOString(),
            rewardVerification,
            raffle,
            pointsSummary,
            diagnostics: [diagnostic],
            failures: [failureFromDiagnostic(diagnostic, { title: design.title, url: design.url })]
          },
          screenshots
        };
      }

      return {
        success: true,
        message: `Boost aplicado a ${design.title}. Lotería ejecutada.`,
        details: {
          boostConsumed: true, selectionReason: design.selectionReason,
          boosted,
          acted: boosted,
          ticketsAvailable,
          availabilityCheckedAt: new Date().toISOString(),
          rewardVerification,
          raffle,
          pointsSummary,
          failures: [],
          diagnostics: []
        },
        screenshots
      };
    } catch (error) {
      const diagnostic = await diagnoseTaskError(error, page, observer, {
        code: error.code || 'MODEL_BOOST_FAILED',
        category: error.category || 'action',
        systemic: Boolean(error.systemic),
        message: error.userMessage || error.message,
        url: design?.url || BOOST_PAGE_URL
      });
      const screenshot = await captureDiagnosticScreenshot(page, 'model-boosts', diagnostic.code);
      if (screenshot) screenshots.push(screenshot);
      return {
        success: false,
        message: consumed ? 'El boost se aplicó, pero el proceso posterior falló.' : 'No se pudo aplicar el boost.',
        details: {
          boostConsumed: consumed,
          ...(availabilityKnown ? {
            ticketsAvailable,
            availabilityCheckedAt: new Date().toISOString()
          } : {}),
          boosted: [],
          acted: [],
          retryableToday: !consumed,
          diagnostics: [diagnostic],
          failures: [failureFromDiagnostic(diagnostic, {
            title: design?.title || 'Diseño desconocido',
            url: design?.url || ''
          })]
        },
        screenshots
      };
    } finally {
      observer.stop();
    }
   }).then(browserFallbackResult).then(result => {
    result.details.apiTrace = trace;
    return result;
  }).catch(error => {
    error.technical = { browser: error.technical, apiTrace: trace };
    throw error;
  });
}

export async function checkModelBoostAvailability(taskConfig = {}) {
  const api = await apiReadPost('/api/cxy/v2/boost/list', { page: 1, pageSize: 1, state: 1 });
  const count = api.result?.count;
  if (api.ok && count !== null && count !== undefined && Number.isInteger(Number(count)) && Number(count) >= 0) {
    return { ticketsAvailable: Number(count), checkedAt: new Date().toISOString(), channel: 'api' };
  }
  const totals = taskConfig.ownUserId ? await boostTotals(taskConfig.ownUserId) : {};
  const designs = selectBoostCandidates(
    await readDesigns(),
    taskConfig.ownUserId,
    taskConfig.favoriteOnly !== false, totals
  );
  if (!designs.length) {
    return { ticketsAvailable: 0, checkedAt: new Date().toISOString(), reason: 'no_designs' };
  }

  return withAutomationBrowser({}, async (context) => {
    const page = context.pages()[0] || await context.newPage();
    const observer = observeCrealityPage(page, 'modelBoosts');
    try {
      let resolved = null;
      for (const design of designs) {
        const target = await resolveBoostTarget(page, design, observer, taskConfig.ownUserId, { allowRepeat: true });
        if (target?.unavailable || target?.ownModel) continue;
        resolved = target;
        if (resolved) break;
      }
      if (!resolved) {
        return { ticketsAvailable: 0, checkedAt: new Date().toISOString(), reason: 'no_external_designs' };
      }
      const availability = await readBoostAvailability(page, resolved.authenticationHeaders);
      return {
        ticketsAvailable: availability.ticketsAvailable,
        checkedAt: new Date().toISOString()
      };
    } finally {
      observer.stop();
    }
  });
}

async function readBoostAvailability(page, authenticationHeaders) {
  const countResponse = await postJson(page, BOOST_COUNT_URL, { state: 1 }, authenticationHeaders);
  ensureAccepted(countResponse, 'BOOST_COUNT_FAILED', 'No se pudo consultar el número de boletos boost disponibles.');
  const listResponse = await postJson(page, BOOST_LIST_URL, { page: 1, pageSize: 100, state: 1 }, authenticationHeaders);
  ensureAccepted(listResponse, 'BOOST_LIST_FAILED', 'No se pudo consultar la lista de boletos boost.');
  return {
    ticketsAvailable: Math.max(
      0,
      Number(countResponse.body?.result?.count) || 0,
      Number(listResponse.body?.result?.count) || 0
    )
  };
}

export function selectBoostCandidates(designs = [], ownUserId = '', favoriteOnly = true, totals = {}) {
  const groups = new Map();
  for (const design of designs) {
    if (design?.indexedOnly || !design?.url || isOwnModel(design, ownUserId)
      || (favoriteOnly && (!design.favoriteActive || design.favoriteAvailability === 'unavailable'))) continue;
    const id = String(design.ownerUserId || design.favoriteProfileId || '');
    const key = id || 'unknown';
    const group = groups.get(key) || { rows: [], count: totals[id]?.count || 0, last: totals[id]?.last || '', priority: false };
    if (!totals[id]) {
      group.count += Number(design.boostCount) || 0;
      if (design.boostLastAt > group.last) group.last = design.boostLastAt;
    }
    group.priority ||= Boolean(design.localPriority);
    group.rows.push(design);
    groups.set(key, group);
  }
  const authors = [...groups.values()].sort((a,b) => a.count-b.count || Number(b.priority)-Number(a.priority) || a.last.localeCompare(b.last));
  for (const group of authors) group.rows.sort((a,b) => (Number(a.boostCount)||0)-(Number(b.boostCount)||0)
    || (Date.parse(a.boostLastAt)||0)-(Date.parse(b.boostLastAt)||0) || Date.parse(a.downloadedAt)-Date.parse(b.downloadedAt));
  const output = [];
  for (let i=0; authors.some(group => group.rows.length > i); i++) {
    for (const group of authors) {
      const row = group.rows[i];
      if (!row) continue;
      output.push({ ...row, selectionReason: 'Turno de autor · ' + group.count + ' impulsos previos' + (group.priority ? ' · prioridad local' : '') });
    }
  }
  return output;
}

export function boostConsumedToday(runs = [], timezone = 'Europe/Madrid', now = new Date()) {
  const today = dayKey(timezone, now);
  return runs.some((run) => run.taskId === 'modelBoosts'
    && run.details?.boostConsumed === true
    && dayKey(timezone, new Date(run.finishedAt || run.createdAt)) === today);
}

export function shouldSkipBoostForDailyPreference(alreadyUsedToday, executionSource = 'schedule') {
  return alreadyUsedToday === true;
}

export function boostCandidatesForRun(
  designs = [],
  runs = [],
  timezone = 'Europe/Madrid',
  now = new Date(),
  limit = designs.length
) {
  if (!designs.length) return [];
  const failedAttemptsToday = runs.filter(run => run.taskId === 'modelBoosts'
    && run.details?.boostConsumed !== true && ['error', 'failed'].includes(run.status)
    && dayKey(timezone, new Date(run.finishedAt || run.createdAt)) === dayKey(timezone, now)).length;
  const candidateLimit = Math.max(1, Number(limit) || designs.length);
  // Keep Dev's full candidate scan; rotate its starting group as in TitoTB 1.0.44.
  const offset = (failedAttemptsToday * Math.min(3, candidateLimit)) % designs.length;
  return [...designs.slice(offset), ...designs.slice(0, offset)].slice(0, candidateLimit);
}

export async function resolveBoostTarget(page, design, observer, ownUserId = '', { allowRepeat = false } = {}) {
  await page.goto(design.url, { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(3000);
  const pageDiagnostic = await inspectCrealityPage(page, observer, { requireBody: true });
  if (isUnavailableModel(pageDiagnostic)) {
    return { unavailable: await excludeUnavailableModel(design, pageDiagnostic.code) };
  }
  if (pageDiagnostic) throw diagnosticError(pageDiagnostic);

  const ownership = await readModelOwnership(page);
  await updateDesignOwnership(design.id, ownership, ownUserId);
  if (isOwnModel(ownership, ownUserId)) return { ownModel: true };

  const button = page.getByText(BOOST_BUTTON_TEXT, { exact: true }).last();
  if (!await button.isVisible().catch(() => false)) return null;
  const alreadyBoosted = REPEAT_BOOST_TEXT.test((await button.innerText()).trim());
  if (alreadyBoosted) {
    await markDesignBoosted(design.id, { previouslyApplied: true });
    if (!allowRepeat) return { alreadyBoosted: true };
  }

  const permissionRequest = page.waitForRequest((request) =>
    request.method() === 'POST' && request.url().includes(BOOST_PERMISSION_PATH),
  { timeout: 12000 }).catch(() => null);
  const permissionResponse = page.waitForResponse((response) =>
    response.request().method() === 'POST' && response.url().includes(BOOST_PERMISSION_PATH),
  { timeout: 12000 }).catch(() => null);

  await button.click({ timeout: 6000 });

  const request = await permissionRequest;
  const response = await permissionResponse;
  if (!request || !response) return null;
  const payload = request.postDataJSON?.() || {};
  const modelGroupId = String(payload.modelGroupId || payload.modelId || '').trim();
  if (!modelGroupId) return null;
  return {
    modelGroupId,
    authenticationHeaders: forwardAuthenticationHeaders(await request.allHeaders()),
    permission: {
      ok: response.ok(),
      status: response.status(),
      body: await response.json().catch(() => null)
    }
  };
}

async function postJson(page, url, payload, headers = {}) {
  return page.evaluate(async ({ requestUrl, requestPayload, requestHeaders }) => {
    const response = await fetch(requestUrl, {
      method: 'POST',
      credentials: 'include',
      headers: { ...requestHeaders, 'content-type': 'application/json' },
      body: JSON.stringify(requestPayload)
    });
    const text = await response.text();
    let body = text;
    try { body = text ? JSON.parse(text) : null; } catch { /* Keep raw text. */ }
    return { ok: response.ok, status: response.status, body };
  }, { requestUrl: url, requestPayload: payload, requestHeaders: headers });
}

function ensureAccepted(response, code, message) {
  if (boostResponseAccepted(response)) return;
  const error = taskError(code, message);
  error.technical = JSON.stringify(response || null);
  throw error;
}

export function boostResponseAccepted(response) {
  const bodyCode = Number(response?.body?.code);
  const failType = Number(response?.body?.result?.failType || 0);
  return Boolean(response?.ok && bodyCode === 0 && failType === 0);
}

export function boostAttemptDisposition({
  ticketsAvailable = 0,
  permissionAccepted = false
} = {}) {
  if (Math.max(0, Number(ticketsAvailable) || 0) <= 0) return 'no_tickets';
  return permissionAccepted ? 'allowed' : 'not_allowed';
}

export function verifyBoostLottery(raffle) {
  if (raffle?.status === 'completed') {
    return {
      status: 'lottery_completed',
      source: 'raffle',
      raffleStatus: raffle.status,
      prizes: Array.isArray(raffle.prizes) ? raffle.prizes : []
    };
  }

  return {
    status: 'lottery_unverified',
    source: 'raffle',
    raffleStatus: raffle?.status || 'unknown',
    prizes: Array.isArray(raffle?.prizes) ? raffle.prizes : []
  };
}

function skipped(message, details = {}) {
  return {
    success: true,
    skipped: true,
    message,
    details: { skipped: true, failures: [], diagnostics: [], ...details },
    screenshots: []
  };
}

function taskError(code, message) {
  const error = new Error(message);
  error.code = code;
  error.userMessage = message;
  error.category = 'action';
  error.systemic = false;
  return error;
}

function diagnosticError(diagnostic) {
  const error = taskError(diagnostic.code, diagnostic.message);
  error.category = diagnostic.category;
  error.systemic = diagnostic.systemic;
  return error;
}

function dayKey(timezone, date = new Date()) {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: timezone || 'Europe/Madrid',
    year: 'numeric', month: '2-digit', day: '2-digit'
  }).format(date);
}

function isToday(value, timezone) {
  const timestamp = Date.parse(value || '');
  return Number.isFinite(timestamp) && dayKey(timezone, new Date(timestamp)) === dayKey(timezone);
}
