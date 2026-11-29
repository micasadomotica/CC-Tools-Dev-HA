// «Valorar perfil impresión» (Creality's daily task "Add Make", 2 a day).
//
// Each run does one of two things:
// - with a print pending (tasks.rateMake.pending): read its record; once finished,
//   rate the profile with 5 stars and check the Add Make reward; while printing, skip;
// - otherwise: pick a print profile from the downloaded designs that fits the chosen
//   gen2 printer and is not rated by the user, and launch it through FlowSlicer.
// The monitor (rateProfileMonitor.js) runs the first case every few minutes.
import { withAutomationBrowser } from './browserManager.js';
import { navigateToCrealityPage } from './crealityNavigation.js';
import { captureDiagnosticScreenshot, diagnoseTaskError, observeCrealityPage } from './crealityDiagnostics.js';
import { checkDesignPrintProfiles, designsNeedingProfileCheck } from './designPrintProfileCheck.js';
import { compareIncentiveProgress, readIncentiveProgress, waitForIncentiveProgress } from './incentiveTasks.js';
import { readModelPrintProfiles, profileRatedByMe } from './modelPrintProfiles.js';
import { crealityApiHeaders, launchProfilePrint, rateProfileError, rateProfilePrint, readPrintIdForTask, readProfilePrintRecord, readUnratedProfileRecords } from './rateProfileFlow.js';
import { rateProfilePrinter } from './rateProfilePrinter.js';
import { countRatingCommentUse, pickRatingComment, ratingScoreValue } from './rateProfileComments.js';
import { profileModelUrl, selectRateProfileCandidate } from './rateProfileSelection.js';
import { markDesignProfileRated, readConfig, readDesigns, writeConfig } from './storage.js';

export const ADD_MAKE_TITLE = 'Add Make';
const MAX_SKIPPED_PROFILES = 200;

export async function runRateProfile(taskConfig = {}, options = {}) {
  const config = await readConfig();
  const printer = rateProfilePrinter(config);
  if (!printer) {
    return {
      success: false,
      message: 'Añade una impresora gen2 en Mis impresoras (Realizar una impresión) y elígela en «Valorar perfil impresión».',
      details: { reason: 'RATE_PROFILE_NO_GEN2_PRINTER' }
    };
  }
  const pending = config.tasks.rateMake?.pending;
  if (pending?.taskId) return ratePendingPrint(pending, printer, config, options);
  if (options.rateOnly) {
    return { success: true, skipped: true, message: 'No hay ninguna impresión de perfil pendiente de valorar.', details: { reason: 'RATE_PROFILE_NOTHING_PENDING' } };
  }
  // Finished profile prints not rated yet («Calificaciones» in «Impresiones y
  // puntuación»): rating them earns Add Make without printing again.
  const fromRecords = await rateUnratedRecord(config);
  if (fromRecords) return fromRecords;
  return launchNextProfile(printer, config, options);
}

async function rateUnratedRecord(config) {
  return withAutomationBrowser({ diagnosticSource: 'rateMake' }, async (context) => {
    const page = context.pages()[0] || await context.newPage();
    const observer = observeCrealityPage(page, 'rateMake');
    let record = null;
    try {
      const headers = await crealityApiHeaders(page);
      [record] = await readUnratedProfileRecords(page, headers);
      if (!record) return null;
      const { rating, rewardVerification } = await rateAndVerify(page, observer, headers, config, {
        printId: record.printId, modelGroupId: record.modelGroupId, printerInternalName: record.profilePrinterInternalName
      });
      await markProfileRatedInDesigns(record.profileId, rating.score);
      const credited = rewardVerification.status === 'credited';
      return {
        success: true,
        message: `Impresión pendiente de valorar valorada con ${ratingText(rating)}: «${record.title}» (${record.profileSummary}). ${credited ? 'Recompensa Add Make confirmada.' : 'La recompensa Add Make todavía no se ha podido confirmar.'}`,
        details: { rateProfile: { status: 'rated', source: 'printRecords', ...record, rating }, rewardVerification }
      };
    } catch (error) {
      if (error.silentRetry) throw error;
      const diagnostic = await diagnoseTaskError(error, page, observer, {
        code: error.code || 'RATE_PROFILE_RATING_FAILED', category: error.category || 'action',
        systemic: Boolean(error.systemic), message: error.message
      });
      return {
        success: false,
        message: record
          ? `No se pudo valorar la impresión pendiente «${record.title}»: ${error.message}`
          : `No se pudieron leer las impresiones pendientes de valorar: ${error.message}`,
        details: { diagnostics: [diagnostic], incident: diagnostic?.systemic ? diagnostic : null }
      };
    } finally {
      observer.stop();
    }
  });
}

// Rates a finished print with the chosen stars and the least used comment (if any),
// then compares the Add Make progress before/after.
async function rateAndVerify(page, observer, headers, config, { printId, modelGroupId, printerInternalName }) {
  const taskConfig = config.tasks.rateMake || {};
  const timezone = taskConfig.timezone || config.timezone || 'Europe/Madrid';
  const score = ratingScoreValue(taskConfig.ratingScore);
  const comment = pickRatingComment(taskConfig.ratingComments);
  const before = await readIncentiveProgress(page, observer, ADD_MAKE_TITLE, { timezone, includePoints: false, requireTaskList: true }).catch(() => null);
  const rating = await rateProfilePrint(page, headers, { printId, modelGroupId, printerInternalName, score, comment: comment?.text || '' });
  if (comment) await countCommentUse(comment.id);
  let rewardVerification = { status: 'unverified', before };
  if (before?.found) {
    const after = await waitForIncentiveProgress(page, observer, ADD_MAKE_TITLE, before, [0, 10000, 15000, 20000], { timezone }).catch(() => null);
    if (after) rewardVerification = compareIncentiveProgress(before, after);
  }
  return { rating: { ...rating, score, comment: comment?.text || '' }, rewardVerification };
}

async function countCommentUse(commentId) {
  const config = await readConfig();
  config.tasks.rateMake.ratingComments = countRatingCommentUse(config.tasks.rateMake.ratingComments, commentId);
  await writeConfig(config);
}

function ratingText(rating = {}) {
  const stars = `${rating.score} estrella${rating.score === 1 ? '' : 's'}`;
  return rating.comment ? `${stars} y el comentario «${rating.comment}»` : stars;
}

async function markProfileRatedInDesigns(profileId, score = 5) {
  for (const design of await readDesigns()) {
    if ((design.printProfiles || []).some((profile) => profile.id === profileId)) {
      await markDesignProfileRated(design.id, profileId, score);
    }
  }
}

async function launchNextProfile(printer, config, options) {
  // Designs downloaded before the «Perfil» column existed are checked first.
  if (designsNeedingProfileCheck(await readDesigns()).length) {
    await checkDesignPrintProfiles({ limit: 20 });
  }
  const designs = await readDesigns();
  const skipped = config.tasks.rateMake?.skippedProfileIds || [];
  const candidate = selectRateProfileCandidate(designs, {
    internalName: printer.printerInterName,
    skippedProfileIds: skipped,
    favorites: config.crealityFavorites
  });
  if (!candidate) {
    return {
      success: true,
      skipped: true,
      message: `No hay perfiles sin valorar compatibles con ${printer.printerName || printer.printerInterName} en los diseños descargados. Descarga más diseños o pulsa «Comprobar perfiles».`,
      details: { reason: 'RATE_PROFILE_NO_CANDIDATE' }
    };
  }

  const { design, profile } = candidate;
  return withAutomationBrowser({ diagnosticSource: 'rateMake' }, async (context, sessionCheck) => {
    const page = context.pages()[0] || await context.newPage();
    const observer = observeCrealityPage(page, 'rateMake');
    const modelUrl = profileModelUrl(design, profile.id);
    try {
      // The page must still offer the profile, and the user must not have rated it.
      const userId = String(sessionCheck?.userId || config.crealityProfile?.userId || '');
      await navigateToCrealityPage(page, modelUrl);
      await page.waitForTimeout(2500);
      const current = await readModelPrintProfiles(page, { userId }).catch(() => null);
      const live = Array.isArray(current) ? current.find((item) => item.id === profile.id) : null;
      if (Array.isArray(current) && (!live || profileRatedByMe(live))) {
        await skipProfile(profile.id);
        return {
          success: true,
          skipped: true,
          message: `El perfil «${profile.summary}» de «${design.title}» ya no está disponible o ya lo has valorado; se probará otro en la próxima ejecución.`,
          details: { reason: 'RATE_PROFILE_NOT_AVAILABLE', designId: design.id, profileId: profile.id }
        };
      }

      const modelGroupId = await readModelGroupId(page).catch(() => '');
      const launch = await launchProfilePrint(page, {
        modelUrl,
        printerAlias: printer.printerName || printer.printerDeviceName,
        plateIndex: 1
      });
      const pendingPrint = {
        designId: design.id,
        designTitle: design.title || '',
        modelUrl,
        modelGroupId,
        profileId: profile.id,
        profileSummary: launch.profileSummary || profile.summary || '',
        profilePrinterInternalName: profile.printerInternalName || '',
        printerDeviceName: printer.printerDeviceName || '',
        taskId: launch.taskId,
        printId: launch.printId,
        launchedAt: new Date().toISOString(),
        source: options.source || 'manual'
      };
      await savePending(pendingPrint);

      const quota = launch.sliceRight && !launch.sliceRight.isVip
        ? ` Te quedan ${launch.sliceRight.remainingSpeedUpCount} laminados acelerados este mes (cuenta no miembro).`
        : '';
      const summaryWarning = launch.profileSummary
        ? ''
        : ' Creality no devolvió el resumen del perfil: comprueba en la impresora que aparece bajo el nombre del trabajo.';
      return {
        success: true,
        message: `Impresión lanzada: «${design.title}» (${pendingPrint.profileSummary}) en ${printer.printerName}. Se valorará al terminar.${quota}${summaryWarning}`,
        details: { rateProfile: { status: 'launched', ...pendingPrint, sliceRight: launch.sliceRight } }
      };
    } catch (error) {
      if (error.skipProfile) await skipProfile(profile.id);
      if (error.printerBusy) {
        return { success: true, skipped: true, message: error.message, details: { reason: error.code, printerBusy: true } };
      }
      if (error.silentRetry) throw error;
      const diagnostic = await diagnoseTaskError(error, page, observer, {
        code: error.code || 'RATE_PROFILE_LAUNCH_FAILED', category: error.category || 'action',
        systemic: Boolean(error.systemic), message: error.message
      });
      const screenshot = await captureDiagnosticScreenshot(page, 'rateMake', diagnostic.code).catch(() => null);
      return {
        success: false,
        message: `No se pudo lanzar el perfil «${profile.summary}» de «${design.title}»: ${error.message}`,
        details: { diagnostics: [diagnostic], incident: diagnostic?.systemic ? diagnostic : null, designId: design.id, profileId: profile.id },
        screenshots: screenshot ? [screenshot] : []
      };
    } finally {
      observer.stop();
    }
  });
}

async function ratePendingPrint(pending, printer, config, options) {
  return withAutomationBrowser({ diagnosticSource: 'rateMake' }, async (context) => {
    const page = context.pages()[0] || await context.newPage();
    const observer = observeCrealityPage(page, 'rateMake');
    try {
      const headers = await crealityApiHeaders(page);
      let printId = pending.printId;
      if (!printId) {
        printId = await readPrintIdForTask(page, headers, pending.printerDeviceName || printer.printerDeviceName, pending.taskId);
        if (printId) await savePending({ ...pending, printId });
      }
      if (!printId) {
        return { success: true, skipped: true, message: 'La impresión del perfil todavía no tiene registro en Creality Cloud.', details: { reason: 'RATE_PROFILE_RECORD_PENDING' } };
      }
      const record = await readProfilePrintRecord(page, headers, printId);
      if (record.failed) {
        await clearPending();
        return {
          success: false,
          message: `La impresión del perfil «${pending.profileSummary}» de «${pending.designTitle}» terminó con error o se detuvo; no se puede valorar. Se lanzará otro perfil.`,
          details: { reason: 'RATE_PROFILE_PRINT_FAILED', printRecord: record }
        };
      }
      if (!record.completed) {
        return { success: true, skipped: true, message: `La impresión del perfil «${pending.profileSummary}» sigue en curso.`, details: { reason: 'RATE_PROFILE_PRINTING', printRecord: record } };
      }

      const modelGroupId = pending.modelGroupId || record.modelGroupId || '';
      if (!modelGroupId) throw rateProfileError('RATE_PROFILE_MODEL_GROUP_MISSING', 'No se conoce el modelo de la impresión para valorarla.');
      const { rating, rewardVerification } = await rateAndVerify(page, observer, headers, config, {
        printId, modelGroupId, printerInternalName: pending.profilePrinterInternalName
      });
      await markDesignProfileRated(pending.designId, pending.profileId, rating.score);
      await clearPending();
      const credited = rewardVerification.status === 'credited';
      return {
        success: true,
        message: `Perfil valorado con ${ratingText(rating)}: «${pending.designTitle}» (${pending.profileSummary}). ${credited ? 'Recompensa Add Make confirmada.' : 'La recompensa Add Make todavía no se ha podido confirmar.'}`,
        details: { rateProfile: { status: 'rated', ...pending, printId, rating }, rewardVerification }
      };
    } catch (error) {
      if (error.silentRetry) throw error;
      const diagnostic = await diagnoseTaskError(error, page, observer, {
        code: error.code || 'RATE_PROFILE_RATING_FAILED', category: error.category || 'action',
        systemic: Boolean(error.systemic), message: error.message
      });
      return {
        success: false,
        message: `No se pudo valorar la impresión del perfil «${pending.profileSummary}»: ${error.message}`,
        details: { diagnostics: [diagnostic], incident: diagnostic?.systemic ? diagnostic : null }
      };
    } finally {
      observer.stop();
    }
  });
}

async function readModelGroupId(page) {
  return page.evaluate(() => {
    const data = window.__NUXT__?.data || {};
    const key = Object.keys(data).find((name) => name.startsWith('3mf-list_'));
    return key ? key.slice('3mf-list_'.length) : '';
  });
}

async function savePending(pending) {
  const config = await readConfig();
  config.tasks.rateMake.pending = pending;
  await writeConfig(config);
}

async function clearPending() {
  const config = await readConfig();
  config.tasks.rateMake.pending = null;
  await writeConfig(config);
}

async function skipProfile(profileId) {
  const config = await readConfig();
  const list = Array.isArray(config.tasks.rateMake.skippedProfileIds) ? config.tasks.rateMake.skippedProfileIds : [];
  config.tasks.rateMake.skippedProfileIds = [...new Set([...list, String(profileId)])].slice(-MAX_SKIPPED_PROFILES);
  await writeConfig(config);
}
