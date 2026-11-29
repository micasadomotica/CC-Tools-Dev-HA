// Browser steps of «Valorar perfil impresión» (see docs/valorar-perfil-api.md).
//
// Launch: FlowSlicer prepares and uploads the 3MF adapted to the printer inside its
// Flutter app (iframe /flow-slicer/...), so the print is launched through the page:
// model page on ?profileId= → «Cortar» → «Send Print» → plate_1 → «Start Printing»
// → «Confirm». Flutter draws on a canvas; its accessibility layer (the hidden
// «Enable accessibility» placeholder) exposes the buttons with their names, which is
// how Playwright finds them. The responses of createConvenientPrint and
// queryPrintTask give the taskId and the printId.
//
// Rating: POST /api/cxy/comment/postComment with the printId of the finished print.
import { WORKBENCH_URL, waitForAuthenticationHeaders } from './finishPrintDiscovery.js';
import { parsePrintRecord } from './finishPrintExecution.js';
import { navigateToCrealityPage } from './crealityNavigation.js';

export const CREATE_CONVENIENT_PRINT_PATH = '/api/rest/print/cluster/ctl/createConvenientPrint';
export const QUERY_PRINT_TASK_PATH = '/api/rest/print/cluster/ctl/queryPrintTask';
export const USER_SLICE_RIGHT_PATH = '/api/cxy/v3/model/getUserSliceRight';
export const PRINT_RECORD_DETAIL_PATH = '/api/cxy/v3/print/record/detail';
export const POST_COMMENT_PATH = '/api/cxy/comment/postComment';

const FRAME_TIMEOUT_MS = 60_000;
const EDITOR_READY_TIMEOUT_MS = 90_000;
const LAUNCH_TIMEOUT_MS = 5 * 60_000;
const REQUEST_TIMEOUT_MS = 60_000;

export function rateProfileError(code, message, extra = {}) {
  return Object.assign(new Error(message), { code, ...extra });
}

// ---------- Launch ----------

export async function launchProfilePrint(page, { modelUrl, projectId, printerAlias, plateIndex = 1 }) {
  const alias = String(printerAlias || '').trim();
  if (!alias) throw rateProfileError('RATE_PROFILE_PRINTER_REQUIRED', 'Falta el nombre de la impresora.');

  let frame;
  if (projectId) {
    await navigateToCrealityPage(page, buildProjectPrintUrl(projectId));
    frame = await waitForFlowSlicerFrame(page);
    await waitForEditor(frame);
  } else {
    frame = await openFlowSlicer(page, modelUrl);
  }
  if (await flowSlicerDownloadFailed(frame)) {
    // «Retry» does not always recover; reloading the page does.
    await page.reload({ waitUntil: 'domcontentloaded' });
    frame = await waitForFlowSlicerFrame(page);
    await waitForEditor(frame);
    if (await flowSlicerDownloadFailed(frame)) {
      throw rateProfileError('RATE_PROFILE_MODEL_DOWNLOAD_FAILED', 'FlowSlicer no pudo descargar el modelo del perfil.', { skipProfile: true });
    }
  }

  await ensurePrinterSelected(frame, alias, { allowSelection: Boolean(projectId) });

  const sliceRight = projectId ? Promise.resolve(null)
    : waitForJson(page, USER_SLICE_RIGHT_PATH, LAUNCH_TIMEOUT_MS).catch(() => null);
  const created = waitForJson(page, CREATE_CONVENIENT_PRINT_PATH, LAUNCH_TIMEOUT_MS).catch(() => null);
  const printTask = waitForJson(page, QUERY_PRINT_TASK_PATH, projectId ? 15_000 : LAUNCH_TIMEOUT_MS + 60_000).catch(() => null);

  await clickFlutterButton(frame, /Send Print/i, { timeoutMs: 30_000 });
  await choosePlateIfAsked(frame, plateIndex);
  await clickFlutterButton(frame, /Start Printing/i, { timeoutMs: 60_000 });
  await clickFlutterButton(frame, /^\s*Confirm\s*$/i, { timeoutMs: 15_000, optional: true });

  const createdResponse = await created.catch(() => null);
  const taskId = String(createdResponse?.result?.taskInfo?.taskId || '').trim();
  if (!taskId) {
    throw rateProfileError('RATE_PROFILE_PRINT_NOT_CREATED', 'Creality Cloud no confirmó la creación de la impresión del perfil.');
  }
  const observedTask = await printTask;
  const taskResponse = String(observedTask?.result?.taskInfo?.taskId || '') === taskId ? observedTask : null;
  const printInfo = taskResponse?.result?.printInfo || {};
  const taskInfo = taskResponse?.result?.taskInfo || {};
  const right = (await sliceRight)?.result || null;
  return {
    taskId,
    printId: String(printInfo.id || '').trim(),
    profileSummary: String(taskInfo.secondName || createdResponse?.result?.taskInfo?.secondName || '').trim(),
    sliceRight: right ? {
      isVip: right.isVip === true,
      remainingSpeedUpCount: Number(right.sliceUserRight?.remainingSpeedUpCount) || 0,
      usedSpeedUpCount: Number(right.sliceUserRight?.usedSpeedUpCount) || 0
    } : null
  };
}

// Private projects use saveProjectId; community profiles use print3mfId.
// Observed in the project gallery, 2026-11-29.
export function buildProjectPrintUrl(projectId) {
  const id = String(projectId || '').trim();
  if (!id) throw rateProfileError('FINISH_PRINT_PROJECT_REQUIRED', 'Falta el identificador del proyecto 3MF.');
  return `https://www.crealitycloud.com/es/flowslicer/slice/edit?saveProjectId=${encodeURIComponent(id)}`;
}

async function openFlowSlicer(page, modelUrl) {
  await navigateToCrealityPage(page, modelUrl);
  await page.waitForTimeout(2500);
  const slice = page.locator('button, [role="button"], a, .el-button, [class*="btn"], [class*="button"]')
    .filter({ hasText: /^\s*(Cortar|Slice)\b/i }).first();
  if (!(await slice.isVisible().catch(() => false))) {
    throw rateProfileError('RATE_PROFILE_SLICE_BUTTON_MISSING', 'La página del modelo no muestra el botón «Cortar».', { skipProfile: true });
  }
  await slice.scrollIntoViewIfNeeded().catch(() => {});
  await slice.click({ timeout: 10_000 });
  const frame = await waitForFlowSlicerFrame(page);
  await waitForEditor(frame);
  return frame;
}

async function waitForFlowSlicerFrame(page) {
  const deadline = Date.now() + FRAME_TIMEOUT_MS;
  while (Date.now() < deadline) {
    const frame = page.frames().find((item) => /\/flow-slicer\//.test(item.url()));
    if (frame) return frame;
    await page.waitForTimeout(500);
  }
  throw rateProfileError('RATE_PROFILE_FLOWSLICER_NOT_LOADED', 'FlowSlicer no se abrió al pulsar «Cortar».');
}

async function enableFlutterSemantics(frame) {
  const placeholder = frame.locator('flt-semantics-placeholder');
  if (await placeholder.count().catch(() => 0)) {
    await placeholder.first().evaluate((node) => node.click()).catch(() => {});
  }
}

async function waitForEditor(frame) {
  const deadline = Date.now() + EDITOR_READY_TIMEOUT_MS;
  while (Date.now() < deadline) {
    await enableFlutterSemantics(frame);
    if (await flutterButton(frame, /Send Print/i).count().catch(() => 0)) return;
    if (await flowSlicerDownloadFailed(frame)) return;
    await frame.page().waitForTimeout(1000);
  }
  throw rateProfileError('RATE_PROFILE_EDITOR_NOT_READY', 'El editor de FlowSlicer no terminó de cargar.');
}

function flutterButton(frame, name) {
  return frame.getByRole('button', { name });
}

async function flowSlicerDownloadFailed(frame) {
  return (await frame.getByText(/Model download failed/i).count().catch(() => 0)) > 0;
}

export async function clickFlutterButton(frame, name, { timeoutMs = 20_000, optional = false } = {}) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    await enableFlutterSemantics(frame);
    const button = flutterButton(frame, name).first();
    if (await button.count().catch(() => 0)) {
      await button.click({ timeout: 5_000 }).catch(() => button.evaluate((node) => node.click()));
      await frame.page().waitForTimeout(800);
      return true;
    }
    await frame.page().waitForTimeout(700);
  }
  if (optional) return false;
  throw rateProfileError('RATE_PROFILE_BUTTON_MISSING', `FlowSlicer no mostró el botón «${String(name.source || name).replace(/[\^$\\]/g, '')}».`);
}

export async function ensurePrinterSelected(frame, alias, { allowSelection = false } = {}) {
  await enableFlutterSemantics(frame);
  // Require the full alias, so "Taller" cannot select "Taller 2".
  const name = new RegExp(`(?:^|\\n)${escapeRegExp(alias)}(?=\\s*(?:$|\\n|Idle\\b|Offline\\b|Printing\\b|Paused\\b))`, 'i');
  let printer = flutterButton(frame, name).first();
  if (allowSelection && !(await printer.count().catch(() => 0))) {
    const current = flutterButton(frame, /\n(?:Idle|Offline|Printing|Paused)\b/i);
    if (await current.count().catch(() => 0) === 1) {
      await current.click({ timeout: 5000 });
      await enableFlutterSemantics(frame);
      const target = flutterButton(frame, name);
      if (await target.count().catch(() => 0) === 1) {
        const label = String(await target.getAttribute('aria-label') || await target.textContent() || '');
        if (!/\bIdle\b/i.test(label)) throw rateProfileError('RATE_PROFILE_PRINTER_BUSY',
          `La impresora «${alias}» no está libre en FlowSlicer.`, { printerBusy: true });
        await target.click({ timeout: 5000 });
        await clickFlutterButton(frame, /^\s*Confirm\s*$/i, { timeoutMs: 3000, optional: true });
      }
      printer = flutterButton(frame, name).first();
    }
  }
  if (!(await printer.count().catch(() => 0))) {
    throw rateProfileError('RATE_PROFILE_PRINTER_NOT_SELECTED',
      `FlowSlicer no tiene seleccionada la impresora «${alias}». Ábrela una vez a mano en FlowSlicer para que la recuerde.`);
  }
  const label = String(await printer.getAttribute('aria-label').catch(() => '') || await printer.textContent().catch(() => '') || '');
  if (!/\bIdle\b/i.test(label)) {
    throw rateProfileError('RATE_PROFILE_PRINTER_BUSY', `La impresora «${alias}» no está libre en FlowSlicer.`, { printerBusy: true });
  }
}

async function choosePlateIfAsked(frame, plateIndex) {
  const deadline = Date.now() + 15_000;
  while (Date.now() < deadline) {
    if (await frame.getByText(/Select Plate/i).count().catch(() => 0)) {
      await clickFlutterButton(frame, new RegExp(`plate_${plateIndex}\\b`, 'i'), { timeoutMs: 10_000 });
      await clickFlutterButton(frame, /^\s*Confirm\s*$/i, { timeoutMs: 10_000 });
      return;
    }
    if (await frame.getByText(/Ready to Print/i).count().catch(() => 0)) return;
    await enableFlutterSemantics(frame);
    await frame.page().waitForTimeout(700);
  }
}

function waitForJson(page, path, timeoutMs) {
  return page.waitForResponse((response) => response.url().includes(path), { timeout: timeoutMs })
    .then(async (response) => JSON.parse((await response.body()).toString('utf8') || '{}'));
}

function escapeRegExp(value) {
  return String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

// ---------- API (status and rating) ----------

export async function crealityApiHeaders(page) {
  const headers = waitForAuthenticationHeaders(page);
  await page.goto(WORKBENCH_URL, { waitUntil: 'domcontentloaded' });
  const result = await headers;
  if (!result) {
    throw rateProfileError('RATE_PROFILE_AUTH_REQUEST_NOT_OBSERVED', 'Creality Cloud no realizó la consulta autenticada del Banco de trabajo.', { silentRetry: true });
  }
  return result;
}

export async function postCrealityJson(page, path, body, headers) {
  const response = await page.evaluate(async ({ endpoint, payload, authHeaders, timeoutMs }) => {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const result = await fetch(endpoint, {
        method: 'POST',
        credentials: 'include',
        headers: { ...authHeaders, 'content-type': 'application/json' },
        body: JSON.stringify(payload),
        signal: controller.signal
      });
      return { status: result.status, text: await result.text() };
    } catch (error) {
      return { status: 0, text: '', error: error?.message || String(error) };
    } finally {
      clearTimeout(timeout);
    }
  }, { endpoint: path, payload: body, authHeaders: headers, timeoutMs: REQUEST_TIMEOUT_MS });
  if (!response.status) throw rateProfileError('RATE_PROFILE_NETWORK_FAILURE', `No se pudo contactar con Creality Cloud: ${response.error || 'error de red'}.`);
  if (response.status < 200 || response.status >= 300) throw rateProfileError('RATE_PROFILE_HTTP_ERROR', `Creality Cloud respondió con HTTP ${response.status}.`);
  try {
    return JSON.parse(response.text || '{}');
  } catch {
    throw rateProfileError('RATE_PROFILE_INVALID_RESPONSE', 'Creality Cloud devolvió una respuesta no válida.');
  }
}

export async function readProfilePrintRecord(page, headers, printId) {
  return parsePrintRecord(await postCrealityJson(page, PRINT_RECORD_DETAIL_PATH, { id: printId }, headers));
}

export async function readPrintIdForTask(page, headers, deviceName, taskId) {
  const response = await postCrealityJson(page, QUERY_PRINT_TASK_PATH, { deviceName }, headers);
  const result = response?.result || {};
  if (taskId && String(result.taskInfo?.taskId || '') !== String(taskId)) return '';
  return String(result.printInfo?.id || '').trim();
}

// «Impresiones y puntuación» (/user/<id>/print-record) lists the print records. A record
// shows the green «Calificaciones» button when it printed a published print profile
// (cxy-gen2 with id3mf), finished (printState 2) and has no rating yet (commentId "").
export const PRINT_RECORD_LIST_PATH = '/api/cxy/v3/print/record/list';
const RECORD_PAGE_SIZE = 20;
const RECORD_MAX_PAGES = 3;

export function unratedProfileRecords(records = []) {
  return records
    .filter((record) => record?.displayVersion === 'cxy-gen2'
      && String(record.id3mf || '').trim()
      && Number(record.printState) === 2
      && !String(record.commentId || '').trim()
      && String(record.modelGroupId || '').trim())
    .map((record) => ({
      printId: String(record.id),
      profileId: String(record.id3mf),
      modelGroupId: String(record.modelGroupId),
      title: String(record.modelGroupName || record.name || ''),
      profileSummary: String(record.model3mfInfo?.model3mfName || ''),
      profilePrinterInternalName: String(record.model3mfInfo?.printerInternalName || ''),
      printEndTime: Number(record.printEndTime) || 0
    }))
    .sort((left, right) => right.printEndTime - left.printEndTime);
}

export async function readUnratedProfileRecords(page, headers) {
  const records = [];
  for (let pageNumber = 1; pageNumber <= RECORD_MAX_PAGES; pageNumber += 1) {
    const response = await postCrealityJson(page, PRINT_RECORD_LIST_PATH, { page: pageNumber, pageSize: RECORD_PAGE_SIZE }, headers);
    if (response?.code !== 0) throw rateProfileError('RATE_PROFILE_RECORDS_FAILED', `Creality Cloud no devolvió las impresiones: ${response?.msg || 'respuesta inesperada'}.`);
    const list = Array.isArray(response.result?.list) ? response.result.list : [];
    records.push(...list);
    if (list.length < RECORD_PAGE_SIZE) break;
  }
  return unratedProfileRecords(records);
}

// Same body FlowSlicer sends; with a comment, the text goes in `content` and
// `contentItems` like the «Calificaciones» dialog of «Impresiones y puntuación».
export function buildProfileRatingPayload({ printId, modelGroupId, printerInternalName, score = 5, comment = '' }) {
  const text = String(comment || '').trim();
  return {
    item: {
      avgScore: score,
      content: text,
      pictures: [],
      targetId: String(modelGroupId || ''),
      type: 1,
      contentItems: text ? [{ type: -1, label: '', text }] : [],
      printerInfo: { id: 0, name: '', internalName: String(printerInternalName || ''), wikiUrl: '', workbenchEntries: [] },
      topScore: 0
    },
    printId: String(printId || '')
  };
}

export async function rateProfilePrint(page, headers, rating) {
  const response = await postCrealityJson(page, POST_COMMENT_PATH, buildProfileRatingPayload(rating), headers);
  if (response?.code !== 0 || !response?.result?.id) {
    throw rateProfileError('RATE_PROFILE_RATING_REJECTED', `Creality Cloud no aceptó la valoración: ${response?.msg || 'respuesta inesperada'}.`);
  }
  return { commentId: String(response.result.id), id3mf: String(response.result.id3mf || ''), avgScore: Number(response.result.avgScore) || 0 };
}
