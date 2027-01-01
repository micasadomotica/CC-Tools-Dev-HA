import { listFlowPrintIntents } from './flowIntents.js';
import { readPrintLifecycle } from './printLifecycle.js';
import { startApiPrint, verifyApiPrint } from './apiPrint.js';
import { withPrintSubmission, finishPrintIntent, printSubmissionError } from './apiPrintIntents.js';
import { readConfig } from './storage.js';
import { withAutomationBrowser } from './browserManager.js';
import {
  waitForAuthenticationHeaders,
  parsePrinterResponse,
  LIMIT_DEVICE_LIST_PATH,
  WORKBENCH_URL
} from './finishPrintDiscovery.js';
import { readPrintIdForTask } from './rateProfileFlow.js';
import { observeCrealityPage } from './crealityDiagnostics.js';
import {
  compareIncentiveProgress,
  readIncentiveProgress,
  waitForIncentiveProgress
} from './incentiveTasks.js';

const CHECK_PRINT_PATH = '/api/rest/print/cluster/devices/checkGcodePrintDevice';
const ADD_PRINT_TASK_PATH = '/api/rest/print/cluster/addSingleTask';
const PRINT_RECORD_DETAIL_PATH = '/api/cxy/v3/print/record/detail';
const FINISH_PRINT_INCENTIVE_TITLE = 'Finish a Print';
const SELECT_DEVICE_BASE_URL = 'https://www.crealitycloud.com/es/workbench-beta/select-device';
const PRINT_REQUEST_TIMEOUT_MS = 60 * 1000;
const BUSY_RETRY_MIN_MS = 10 * 60 * 1000;
const BUSY_RETRY_MAX_MS = 3 * 60 * 60 * 1000;
const BUSY_RETRY_MARGIN_MS = 2 * 60 * 1000;

// Telemetry "state" attribute: 1 = printing, 5 = paused (see finishPrintStatus).
// Starting a new task on a busy printer cancels the running print (it ends in
// printState 3), so the scheduled task must wait for it to finish.
export function printerBusyFromTelemetry(attributesPayload, timeseriesPayload, now = new Date()) {
  const attributes = Object.fromEntries((Array.isArray(attributesPayload?.result) ? attributesPayload.result : [])
    .filter((record) => record && record.key)
    .map((record) => [String(record.key), record.value]));
  const state = Number(attributes.state);
  if (Number(attributes.connect) === 0) return null;
  if (![1, 5].includes(state)) return null;
  const samples = timeseriesPayload?.result?.printLeftTime;
  const latest = Array.isArray(samples) && samples.length
    ? samples.reduce((best, sample) => Number(sample?.ts || 0) > Number(best?.ts || 0) ? sample : best, samples[0])
    : null;
  const remainingSeconds = Math.max(0, Number(latest?.value) || 0);
  const delayMs = Math.min(BUSY_RETRY_MAX_MS, Math.max(BUSY_RETRY_MIN_MS, remainingSeconds * 1000 + BUSY_RETRY_MARGIN_MS));
  const fileName = String(attributes.filename || attributes.print || '').trim();
  return {
    state,
    paused: state === 5,
    printId: String(attributes.printId || '').trim(),
    fileName,
    remainingSeconds,
    retryAt: new Date(now.getTime() + delayMs).toISOString()
  };
}

export function buildPrintCheckPayload({ deviceName, gcodeId }) {
  return {
    dn: String(deviceName || '').trim(),
    selectedGcodeId: String(gcodeId || '').trim()
  };
}

export function buildPrintTaskPayload({ deviceName, gcodeId, fileName }) {
  return {
    taskName: String(fileName || '').trim(),
    deviceName: String(deviceName || '').trim(),
    printCount: 1,
    gcodeId: String(gcodeId || '').trim()
  };
}

export function buildSelectDeviceUrl(gcodeId) {
  return `${SELECT_DEVICE_BASE_URL}/${encodeURIComponent(String(gcodeId || '').trim())}?type=1`;
}

export function validatePrintCheck(response, context = {}) {
  if (response?.code !== 0) {
    throw printCheckError(
      'FINISH_PRINT_CHECK_REJECTED',
      response?.msg || 'Creality Cloud rechazó la validación del G-code.',
      response,
      context
    );
  }
  if (Number(response?.result?.printable) !== 1) {
    throw printCheckError(
      'FINISH_PRINT_NOT_PRINTABLE',
      'El G-code seleccionado no se puede imprimir en la impresora.',
      response,
      context
    );
  }
  return response.result;
}

export function validatePrintTask(response) {
  const result = response?.result || {};
  if (response?.code !== 0 || Number(result.errCode || 0) !== 0 || !result.printInfo || !result.taskInfo) {
    throw executionError('FINISH_PRINT_TASK_REJECTED', response?.msg || 'Creality Cloud no aceptó el trabajo de impresión.');
  }
  return {
    printId: String(result.printInfo.id || '').trim(),
    taskId: String(result.taskInfo.taskId || '').trim(),
    taskName: String(result.taskInfo.taskName || result.gcodeInfo?.name || '').trim()
  };
}

export function parsePrintRecord(response) {
  if (response?.code !== 0 || !response?.result) {
    throw executionError(
      'FINISH_PRINT_STATUS_REJECTED',
      response?.msg || 'Creality Cloud no devolvió el estado de la impresión.'
    );
  }
  const record = response.result;
  const printState = Number(record.printState);
  const printError = Number(record.printErr || 0);
  const printErrorDetail = [
    record.errorMessage,
    record.errorMsg,
    record.errMsg,
    record.errorDesc,
    record.errDesc,
    record.failReason
  ].map((value) => String(value || '').trim()).find(Boolean) || '';
  const printStartTime = Number(record.printStartTime || 0);
  const printEndTime = Number(record.printEndTime || 0);
  const failed = [3, 4].includes(printState) || printError > 0;
  const completed = !failed && printEndTime > 0 && printEndTime >= printStartTime && ![1, 5].includes(printState);
  return {
    printId: String(record.id || '').trim(),
    gcodeId: String(record.gcodeId || '').trim(),
    name: String(record.name || record.gcodeInfo?.name || '').trim(),
    printState,
    printError,
    printErrorDetail,
    printJobTime: Number(record.printJobTime || 0),
    printStartTime,
    printEndTime,
    completed,
    failed,
    active: [1, 5].includes(printState),
    paused: printState === 5,
    ...(printState === 2 && printError > 0 ? { completionConflict: true } : {}),
    stateLabel: printState === 2 && printError > 0 ? 'Finalizada con error comunicado' : ({ 0: 'En reposo', 1: 'Imprimiendo', 2: 'Finalizada', 3: 'Error', 4: 'Detenida', 5: 'Pausada' })[printState]
      || `Estado ${Number.isFinite(printState) ? printState : 'desconocido'}`,
    diagnostics: {
      printState,
      printError,
      printErrorDetail,
      printStartTime,
      printEndTime,
      printJobTime: Number(record.printJobTime || 0),
      deviceName: String(record.deviceName || record.dn || '').trim(),
      deviceType: record.deviceType ?? null,
      model: String(record.model || '').trim()
    }
  };
}

export function executeVirtualPrint({
  printerName,
  deviceId,
  deviceName,
  printerInterName,
  printerModel,
  deviceType,
  telemetryId = '',
  file,
  timezone = 'Europe/Madrid',
  signal
}) {
  if (String(file?.kind || '').toLowerCase() === '3mf' || /^3mf:/i.test(String(file?.id || '')) || !/\.gcode$/i.test(String(file?.name || '').trim())) {
    throw executionError('FINISH_PRINT_GCODE_REQUIRED', 'Solo se permite imprimir archivos G-code.');
  }
  const gcodeId = String(file?.id || '').trim();
  const fileName = String(file?.name || '').trim();
  const normalizedDeviceName = String(deviceName || '').trim();
  if (!normalizedDeviceName) {
    throw executionError('FINISH_PRINT_DEVICE_REQUIRED', 'Actualiza las impresoras y vuelve a guardar la impresora.');
  }
  if (!gcodeId || !fileName) {
    throw executionError('FINISH_PRINT_GCODE_ID_REQUIRED', 'Actualiza los archivos G-code y vuelve a guardar la selección.');
  }

  return (async () => {
    const userId = String((await readConfig()).crealityProfile?.userId || '');
    if ((await listFlowPrintIntents()).some(item => item.payload.deviceName === normalizedDeviceName))
      throw executionError('FLOW_PENDING', 'FlowSlicer mantiene una reserva de impresión en esta máquina. Espera a que se confirme el resultado.');
    return withPrintSubmission(userId, normalizedDeviceName, async reservation => {
      const payload = buildPrintTaskPayload({ deviceName: normalizedDeviceName, gcodeId, fileName });
      const api = await startApiPrint(payload, { userId, deviceId, signal, reservation, validateCheck: validatePrintCheck, validateTask: validatePrintTask, busyFromTelemetry: printerBusyFromTelemetry });
      if (api) return api;
  return withAutomationBrowser({}, async (context) => {
    const page = context.pages()[0] || await context.newPage();
    const observer = observeCrealityPage(page, 'finishPrint');
    try {
      const incentiveBefore = await readIncentiveProgress(page, observer, FINISH_PRINT_INCENTIVE_TITLE, {
        timezone,
        includePoints: false,
        requireTaskList: true
      });
      if (incentiveBefore.completed) {
        return { skipped: true, message: 'La recompensa diaria de impresiones ya está completada.',
          rewardVerification: { status: 'already_completed', before: incentiveBefore, after: incentiveBefore } };
      }
      const devicesResponse = page.waitForResponse((response) => response.url().includes(LIMIT_DEVICE_LIST_PATH), { timeout: 15000 })
        .then((response) => response.json()).catch(() => null);
      const authenticationHeaders = await workbenchAuthenticationHeaders(page);
      const devices = parsePrinterResponse(await devicesResponse);
      const currentPrinter = devices.find((printer) => deviceId
        ? String(printer.deviceId) === String(deviceId)
        : printer.deviceName === normalizedDeviceName);
      if (currentPrinter?.connectionState === 0) {
        throw executionError('FINISH_PRINT_PRINTER_OFFLINE', 'La impresora está desconectada. Actualiza su estado antes de imprimir.');
      }
      const busy = await readPrinterBusy(page, telemetryId, authenticationHeaders);
      if (busy) {
        const minutes = Math.max(1, Math.round((new Date(busy.retryAt).getTime() - Date.now()) / 60000));
        return {
          skipped: true,
          printerBusy: true,
          busy,
          retryAt: busy.retryAt,
          message: `La impresora está ${busy.paused ? 'en pausa' : 'imprimiendo'}${busy.fileName ? ` (${busy.fileName})` : ''}; `
            + `no se interrumpe y se reintentará en ${minutes} min.`
        };
      }
      const checkPayload = buildPrintCheckPayload({ deviceName: normalizedDeviceName, gcodeId });
      const check = await requestJson(
        page,
        CHECK_PRINT_PATH,
        checkPayload,
        authenticationHeaders
      );
      validatePrintCheck(check, {
        endpoint: CHECK_PRINT_PATH,
        request: checkPayload,
        printer: {
          name: String(printerName || '').trim(),
          deviceId: String(deviceId || '').trim(),
          deviceName: normalizedDeviceName,
          printerInterName: String(printerInterName || '').trim(),
          deviceType: Number.isFinite(Number(deviceType)) ? Number(deviceType) : null
        },
        gcode: {
          id: gcodeId,
          name: fileName,
          printTime: Math.max(0, Number(file?.printTime) || 0)
        },
        selectDeviceUrl: buildSelectDeviceUrl(gcodeId)
      });
      signal?.throwIfAborted();
      if (String((await readConfig()).crealityProfile?.userId || '') !== userId) throw printSubmissionError();
      await reservation.reserve();
      const task = await requestJson(
        page,
        ADD_PRINT_TASK_PATH,
        buildPrintTaskPayload({ deviceName: normalizedDeviceName, gcodeId, fileName }),
        authenticationHeaders
      );
      if (task?.code != null && Number(task.code) !== 0 || task?.result?.errCode != null && Number(task.result.errCode) !== 0) {
        await reservation.rejected();
      }
      const accepted = validatePrintTask(task);
      if (!accepted.printId || !accepted.taskId) throw printSubmissionError();
      const result = {
        ...accepted,
        deviceName: normalizedDeviceName,
        execution: { channel: 'browser', label: 'Chromium (respaldo)', fallbackUsed: true },
        file: { id: gcodeId, name: fileName },
        rewardVerification: {
          status: incentiveBefore.found ? 'pending' : 'unverified',
          before: incentiveBefore
        }
      };
      await reservation.accepted(result);
      return result;
    } finally {
      observer.stop();
    }
  });
    }, undefined, async previous => {
      const result = await verifyApiPrint({ userId, deviceName: normalizedDeviceName, printId: previous.accepted.printId, gcodeId: previous.accepted.file?.id, startedAt: previous.startedAt, signal }, { parseRecord: parsePrintRecord });
      return Boolean(result?.printRecord?.completed || result?.printRecord?.failed);
    });
  })();
}

// Best effort: if the telemetry cannot be read, keep the previous behaviour.
async function readPrinterBusy(page, telemetryId, authenticationHeaders) {
  const id = String(telemetryId || '').trim();
  if (!id) return null;
  const encoded = encodeURIComponent(id);
  const [attributes, timeseries] = await page.evaluate(async ({ paths, headers, timeoutMs }) => {
    const read = async (endpoint) => {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), timeoutMs);
      try {
        const result = await fetch(endpoint, { method: 'GET', credentials: 'include', headers, signal: controller.signal });
        return result.ok ? JSON.parse(await result.text() || '{}') : null;
      } catch {
        return null;
      } finally {
        clearTimeout(timeout);
      }
    };
    return Promise.all(paths.map(read));
  }, {
    paths: [
      `/api/rest/iotrouter/plugins/telemetry/${encoded}/values/attributes`,
      `/api/rest/iotrouter/${encoded}/values/timeseries`
    ],
    headers: authenticationHeaders,
    timeoutMs: PRINT_REQUEST_TIMEOUT_MS
  }).catch(() => [null, null]);
  if ((attributes?.result || []).some((record) => record.key === 'connect' && Number(record.value) === 0)) {
    throw executionError('FINISH_PRINT_PRINTER_OFFLINE', 'La impresora está desconectada.');
  }
  return printerBusyFromTelemetry(attributes, timeseries);
}

export function verifyVirtualPrint({ printId, taskId, deviceName, gcodeId, startedAt, rewardBefore, timezone = 'Europe/Madrid', signal }) {
  let normalizedPrintId = String(printId || '').trim();
  if (!normalizedPrintId && !taskId) {
    throw executionError('FINISH_PRINT_ID_REQUIRED', 'No se guardó el identificador de la impresión pendiente.');
  }

  return (async () => {
    const userId = String((await readConfig()).crealityProfile?.userId || '');
    const api = await verifyApiPrint({ userId, printId: normalizedPrintId, deviceName, gcodeId, startedAt, rewardBefore, signal }, { parseRecord: parsePrintRecord });
    const finish = async result => {
      if (result.printRecord?.completed || result.printRecord?.failed) await finishPrintIntent(userId, deviceName, result.printRecord.printId);
      return result;
    };
    if (api) return finish(api);
    const result = await withAutomationBrowser({}, async (context) => {
    const page = context.pages()[0] || await context.newPage();
    const observer = observeCrealityPage(page, 'finishPrintVerification');
    try {
      const authenticationHeaders = await workbenchAuthenticationHeaders(page, gcodeId);
      if (!normalizedPrintId) {
        normalizedPrintId = await readPrintIdForTask(page, authenticationHeaders, deviceName, taskId);
        if (!normalizedPrintId) return { status: 'printing', preparing: true };
      }
      const response = await requestJson(
        page,
        PRINT_RECORD_DETAIL_PATH,
        { id: normalizedPrintId },
        authenticationHeaders
      );
      const printRecord = await readPrintLifecycle(parsePrintRecord(response), {
        printId: normalizedPrintId, gcodeId, deviceName, startedAt
      }, { post: async (endpoint, payload) => {
        const detail = await requestJson(page, endpoint, payload, authenticationHeaders);
        return { ok: detail?.code === 0, result: detail?.result };
      } });
      if (printRecord.printId !== normalizedPrintId || (gcodeId && printRecord.gcodeId !== gcodeId)) throw executionError('FINISH_PRINT_RECORD_IDENTITY_MISMATCH', 'El registro no corresponde a la impresión pendiente.');
      if (printRecord.failed) {
        const after = printRecord.completionConflict && rewardBefore?.found ? await readRewardProgressSafely(page, observer, timezone) : null;
        return { status: 'failed', printRecord, rewardVerification: { status: 'unverified', before: rewardBefore, after } };
      }
      if (!printRecord.completed) {
        return { status: 'printing', printRecord };
      }

      if (!rewardBefore?.found) {
        const after = await readRewardProgressSafely(page, observer, timezone);
        return {
          status: 'unverified',
          printRecord,
          rewardVerification: { status: 'unverified', before: rewardBefore, after }
        };
      }

      let after;
      try {
        after = await waitForIncentiveProgress(
          page,
          observer,
          FINISH_PRINT_INCENTIVE_TITLE,
          rewardBefore,
          [0, 10000, 15000, 20000],
          { timezone }
        );
      } catch (error) {
        return {
          status: 'unverified',
          printRecord,
          rewardVerification: {
            status: 'unverified',
            before: rewardBefore,
            error: error.code || error.message || String(error)
          }
        };
      }
      const rewardVerification = compareIncentiveProgress(rewardBefore, after);
      return { status: rewardVerification.status, printRecord, rewardVerification };
    } finally {
      observer.stop();
    }
  });
    return finish(result);
  })();
}

async function readRewardProgressSafely(page, observer, timezone) {
  try {
    return await readIncentiveProgress(page, observer, FINISH_PRINT_INCENTIVE_TITLE, { timezone });
  } catch (error) {
    return {
      found: false,
      title: FINISH_PRINT_INCENTIVE_TITLE,
      error: error.code || error.message || String(error),
      checkedAt: new Date().toISOString()
    };
  }
}

async function workbenchAuthenticationHeaders(page, gcodeId = '') {
  const authenticationHeaders = waitForAuthenticationHeaders(page);
  const targetUrl = String(gcodeId || '').trim()
    ? buildSelectDeviceUrl(gcodeId)
    : WORKBENCH_URL;
  await page.goto(targetUrl, { waitUntil: 'domcontentloaded' });
  const headers = await authenticationHeaders;
  if (!headers) {
    const error = executionError(
      'FINISH_PRINT_AUTH_REQUEST_NOT_OBSERVED',
      'Creality Cloud no realizó la consulta autenticada del Banco de trabajo.'
    );
    error.silentRetry = true;
    throw error;
  }
  return headers;
}

async function requestJson(page, path, body, authenticationHeaders) {
  const response = await page.evaluate(async ({ path: endpoint, body: payload, headers, timeoutMs }) => {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const result = await fetch(endpoint, {
        method: 'POST',
        credentials: 'include',
        headers: { ...headers, 'content-type': 'application/json' },
        body: JSON.stringify(payload),
        signal: controller.signal
      });
      return { status: result.status, text: await result.text() };
    } catch (error) {
      return {
        status: 0,
        text: '',
        error: error?.message || String(error),
        timedOut: error?.name === 'AbortError'
      };
    } finally {
      clearTimeout(timeout);
    }
  }, { path, body, headers: authenticationHeaders, timeoutMs: PRINT_REQUEST_TIMEOUT_MS });

  if (!response.status) {
    if (response.timedOut) {
      throw executionError(
        'FINISH_PRINT_REQUEST_TIMEOUT',
        'Creality Cloud tardó demasiado en responder al consultar la impresión.'
      );
    }
    throw executionError('FINISH_PRINT_NETWORK_FAILURE', `No se pudo contactar con Creality Cloud: ${response.error || 'error de red'}.`);
  }
  if (response.status === 404 && path === PRINT_RECORD_DETAIL_PATH) {
    throw executionError('FINISH_PRINT_RECORD_NOT_FOUND', 'Creality Cloud ya no encuentra el registro de esta impresión.');
  }
  if (response.status < 200 || response.status >= 300) {
    throw executionError('FINISH_PRINT_HTTP_ERROR', `Creality Cloud respondió con HTTP ${response.status}.`);
  }
  try {
    return JSON.parse(response.text || '{}');
  } catch {
    throw executionError('FINISH_PRINT_INVALID_RESPONSE', 'Creality Cloud devolvió una respuesta no válida.');
  }
}

function executionError(code, message) {
  return Object.assign(new Error(message), { code });
}

function printCheckError(code, message, response, context = {}) {
  const error = executionError(code, message);
  error.technical = JSON.stringify({
    stage: 'checkGcodePrintDevice',
    endpoint: context.endpoint || CHECK_PRINT_PATH,
    request: context.request || null,
    printer: context.printer || null,
    gcode: context.gcode || null,
    selectDeviceUrl: context.selectDeviceUrl || '',
    response: response || null
  });
  return error;
}
