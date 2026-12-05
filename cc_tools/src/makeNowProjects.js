import { randomUUID } from 'node:crypto';
import { readConfig, writeConfig } from './storage.js';
import { navigateToCrealityPage } from './crealityNavigation.js';
import { inspectApiMakeNowTool, createApiMakeNowProject, assertNoPendingMakeNow,
  reserveMakeNowIntent, finishMakeNowIntent } from './apiMakeNow.js';

export const MAKENOW_HOME = 'https://www.crealitycloud.com/es/makenow/ModelingTools/Home';
export const MAKENOW_TEMPLATES = 'https://www.crealitycloud.com/es/makenow/ModelingTools/Templates';
// Only tools whose project-list workflow has been inspected. New tools are not opted in automatically.
export const MAKENOW_TOOLS = Object.freeze([
  { id: '17', name: 'Lampshade Generator' }, { id: '13', name: 'FrameStudio' },
  { id: '19', name: 'ClickerMaker' }, { id: '14', name: 'FlexiWeave' },
  { id: '1001', name: 'CubeMe' }, { id: '10', name: 'SnapForm' },
  { id: '12', name: 'MagicRelief' }, { id: '8', name: 'SignForge' }
]);
export const MAKENOW_EXCLUDED = Object.freeze(['AI Create Lab', 'Fanforge-Football', 'FlexiToys']);

export function parseProjectCapacity(text) {
  const match = String(text || '').match(/(?:My Projects|Mis proyectos|My Works|Mis trabajos)\s*\(\s*(\d+)\s*\/\s*(\d+)\s*\)/i);
  if (!match) return null;
  const used = Number(match[1]);
  const limit = Number(match[2]);
  return Number.isSafeInteger(used) && Number.isSafeInteger(limit) && limit > 0 ? { used, limit } : null;
}

export function availableMakeNowTools(inventory) {
  return inventory.filter(tool => MAKENOW_TOOLS.some(allowed => allowed.id === tool.id && allowed.name === tool.name)
    && tool.status === 'available' && Number.isInteger(tool.used) && tool.used >= 0 && tool.used < tool.limit)
    .sort((a, b) => a.used - b.used || MAKENOW_TOOLS.findIndex(tool => tool.id === a.id) - MAKENOW_TOOLS.findIndex(tool => tool.id === b.id));
}

export function projectIdentity(url, toolId) {
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== 'https:' || !['www.crealitycloud.com', 'makenow.crealitycloud.com'].includes(parsed.hostname)) return null;
    const match = parsed.pathname.match(/\/makenow\/ModelingTools\/ProjectEdit\/([^/]+)\/([a-zA-Z0-9_-]+)\/?$/);
    if (!match || match[1] !== toolId || ['-1', '0', 'undefined', 'null'].includes(match[2])) return null;
    return { projectId: match[2], projectUrl: `https://www.crealitycloud.com/es/makenow/ModelingTools/ProjectEdit/${toolId}/${match[2]}` };
  } catch { return null; }
}

export async function acceptMakeNowFeatureNotice(page, { signal, record } = {}) {
  const titlePattern = /^(?:AI Feature Notice|Aviso de (?:la )?funci[oó]n (?:de )?IA)$/i;
  const controls = 'button, [role="button"], .el-button, .van-button, .ant-btn, .cus-button';
  // The notice may belong to the wrapper or the MakeNow iframe. Never accept a generic dialog.
  for (const root of [page, page.frameLocator('#makenowIframe')]) {
    const titles = root.getByText(titlePattern, { exact: true });
    for (let index = 0; index < await titles.count(); index++) {
      const title = titles.nth(index);
      if (!await title.isVisible()) continue;
      signal?.throwIfAborted();
      record?.('MakeNow: detectado el aviso de primer uso AI Feature Notice.');
      let container = title;
      try {
        for (let depth = 0; depth < 6; depth++) {
          container = container.locator('..');
          const agree = container.locator(controls).filter({ hasText: /^\s*(?:Agree|Aceptar|Acepto)\s*$/i });
          const refuse = container.locator(controls).filter({ hasText: /^\s*(?:Refuse|Rechazar)\s*$/i });
          if (await agree.count() !== 1 || await refuse.count() !== 1) continue;
          if (!await agree.isVisible() || !await refuse.isVisible()) continue;
          signal?.throwIfAborted();
          await agree.click({ timeout: 3000 });
          await title.waitFor({ state: 'hidden', timeout: 5000 });
          record?.('MakeNow: aceptado el aviso de primer uso con Agree.');
          return true;
        }
      } catch (error) {
        signal?.throwIfAborted();
        throw Object.assign(projectError('MAKENOW_AI_NOTICE_BLOCKED', 'MakeNow: no se pudo cerrar el aviso AI Feature Notice. Revisa el aviso de primer uso en la web.'), { cause: error });
      }
      throw projectError('MAKENOW_AI_NOTICE_BLOCKED', 'MakeNow: el aviso AI Feature Notice no tiene los controles esperados. Revisa el aviso de primer uso en la web.');
    }
  }
  return false;
}

async function enterMakeNowTool(page, frame, tool, options) {
  const link = frame.getByText(tool.name, { exact: true });
  await link.waitFor({ state: 'visible', timeout: 15000 });
  const deadline = Date.now() + 15000;
  let clicked = false;
  while (Date.now() < deadline) {
    options.signal?.throwIfAborted();
    if (await acceptMakeNowFeatureNotice(page, options)) clicked = false;
    if (await capacityLocator(frame).isVisible() || await worksButton(frame).isVisible()) return;
    if (!clicked) {
      try {
        await link.click({ timeout: 750 });
        clicked = true;
      } catch (error) {
        // A delayed notice can cover the catalogue before the click is dispatched.
        if (error.name !== 'TimeoutError') throw error;
      }
    }
    await page.waitForTimeout(200);
  }
  throw projectError('MAKENOW_CAPACITY_UNKNOWN', `No se pudo abrir la lista de proyectos de ${tool.name}.`);
}

const NEW_PROJECT = /^(?:plus\s+|\+\s*)?(?:New Project|Nuevo proyecto)$/i;
const CUSTOM_PROJECT = /^(?:plus\s+|\+\s*)?(?:Create Custom|Crear personalizado)$/i;

function capacityLocator(frame) {
  // Current markup nests title/count under project-num-main; older pages use project-num.
  return frame.locator('.project-num-main, .project-num:not(:has(.project-num-main))').first();
}

function worksButton(frame) {
  return frame.getByRole('button', { name: /^(?:(?:folder|folder-open)\s+)?(?:My Works|Mis trabajos)\s*\(\d+\)$/i });
}

function toolContentFrame(page, tool) {
  return page.frames().find(item => {
    try {
      const url = new URL(item.url());
      return url.hostname === 'makenow.crealitycloud.com'
        && [`/makenow/ModelingTools/ProjectInfoManage/${tool.id}`, `/makenow/ModelingTools/ProjectEdit/${tool.id}/-1`].includes(url.pathname);
    } catch { return false; }
  });
}

export async function inspectMakeNowTool(page, tool, options = {}) {
  const state = await inspectApiMakeNowTool(tool, options);
  if (state) return state;
  return inspectMakeNowToolBrowser(page, tool, options);
}

export async function inspectMakeNowToolBrowser(page, tool, options = {}) {
  const { signal } = options;
  tool = { ...tool, capacitySource: 'browser' };
  signal?.throwIfAborted();
  // Direct wrapper URLs can leave the iframe at Home: enter through the catalogue.
  await navigateToCrealityPage(page, MAKENOW_HOME, { timeout: 20000, attempts: 1 });
  const frame = page.frameLocator('#makenowIframe');
  await enterMakeNowTool(page, frame, tool, options);
  const contentFrame = toolContentFrame(page, tool);
  if (!contentFrame) throw projectError('MAKENOW_CAPACITY_UNKNOWN', `No se pudo identificar la lista de ${tool.name}.`);
  // The page initially renders 0/30 while its saved projects are still loading.
  await contentFrame.waitForLoadState('networkidle', { timeout: 15000 });
  await frame.locator('.container-Loading').waitFor({ state: 'hidden', timeout: 10000 });
  const custom = await worksButton(frame).isVisible();
  if (custom) {
    // The template landing page only shows a count. Read the actual shared limit in My Works.
    await worksButton(frame).click({ timeout: 5000 });
    await capacityLocator(frame).waitFor({ state: 'visible', timeout: 15000 });
    await contentFrame.waitForLoadState('networkidle', { timeout: 15000 });
    await frame.locator('.container-Loading').waitFor({ state: 'hidden', timeout: 10000 });
    if (!toolContentFrame(page, tool)) throw projectError('MAKENOW_CAPACITY_UNKNOWN', `La lista no corresponde a ${tool.name}.`);
  }
  signal?.throwIfAborted();
  const body = await frame.locator('body').innerText({ timeout: 5000 });
  if (/upgrade to commercial access|commercial access required|mejorar.*acceso comercial/i.test(body)) {
    return { ...tool, status: 'restricted', checkedAt: new Date().toISOString() };
  }
  const capacity = parseProjectCapacity(await capacityLocator(frame).innerText({ timeout: 5000 }));
  if (!capacity) throw projectError('MAKENOW_CAPACITY_UNKNOWN', `No se pudo leer el cupo de ${tool.name}.`);
  if (capacity.used >= capacity.limit) return { ...tool, ...capacity, status: 'full', checkedAt: new Date().toISOString() };
  if (custom) {
    const escaped = tool.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    await frame.getByRole('button', { name: new RegExp(`^(?:arrow-left\\s+)?${escaped}$`, 'i') }).click({ timeout: 5000 });
  }
  const newProject = frame.getByRole('button', { name: custom ? CUSTOM_PROJECT : NEW_PROJECT });
  await newProject.waitFor({ state: 'visible', timeout: 10000 });
  await contentFrame.waitForLoadState('networkidle', { timeout: 15000 });
  signal?.throwIfAborted();
  if (!await newProject.isEnabled()) return { ...tool, ...capacity, status: 'restricted', checkedAt: new Date().toISOString() };
  return { ...tool, ...capacity, creationAction: custom ? 'custom' : 'new', status: 'available', checkedAt: new Date().toISOString() };
}

export async function createMakeNowProject(page, tool, options) {
  const project = await createApiMakeNowProject(tool, options);
  if (project) return project;
  // API scans do not navigate. Re-check the actual browser tool and capacity before a fallback click.
  if (tool.capacitySource === 'api') {
    tool = await inspectMakeNowToolBrowser(page, tool, options);
    if (tool.status !== 'available') throw projectError('MAKENOW_CREATE_UNAVAILABLE', 'La herramienta ya no tiene espacio y acceso confirmados en Chromium.');
  }
  return createMakeNowProjectBrowser(page, tool, options);
}

export async function createMakeNowProjectBrowser(page, tool, { reserveAttempt, updateAttempt, record, signal, expectedUserId }) {
  signal?.throwIfAborted();
  await assertNoPendingMakeNow(expectedUserId);
  await acceptMakeNowFeatureNotice(page, { signal, record });
  if (!toolContentFrame(page, tool)) throw projectError('MAKENOW_TOOL_CHANGED', 'La herramienta abierta ha cambiado; se cancela la creación.');
  const button = page.frameLocator('#makenowIframe').getByRole('button', { name: tool.creationAction === 'custom' ? CUSTOM_PROJECT : NEW_PROJECT });
  if (!await button.isVisible() || !await button.isEnabled()) throw projectError('MAKENOW_CREATE_UNAVAILABLE', 'No está disponible el botón para abrir un proyecto vacío.');
  const attempt = await reserveAttempt(tool);
  const intent = await reserveMakeNowIntent(expectedUserId, tool);
  signal?.throwIfAborted();
  // No retries after this point: even a timeout may mean the server created it.
  await button.click({ timeout: 15000 });
  record(`Pulsado ${tool.creationAction === 'custom' ? 'Create Custom' : 'New Project'} en ${tool.name}. No se genera ni finaliza el proyecto.`);
  await updateAttempt?.(attempt, { status: 'clicked', clickedAt: new Date().toISOString() });
  let identity = null;
  for (let index = 0; index < 10; index++) {
    signal?.throwIfAborted();
    identity = [page.url(), ...page.frames().map(frame => frame.url())].map(url => projectIdentity(url, tool.id)).find(Boolean);
    if (identity) break;
    await page.waitForTimeout(500);
  }
  const project = { ...attempt, ...(identity || {}), status: identity ? 'created' : 'clicked' };
  await updateAttempt?.(attempt, project);
  if (identity) await finishMakeNowIntent(intent);
  record(identity ? `Editor abierto con identificador ${identity.projectId}. La recompensa todavía no está confirmada.` : 'Clic registrado; no se detectó el identificador del editor. La recompensa todavía no está confirmada.');
  return project;
}

// Stored capacities are used between full scans: a run only re-checks the tool
// it is about to use. All tools are scanned again when there is no stored data,
// it is older than this, no stored tool has room, or the user asks for it.
export const MAKENOW_FULL_SCAN_MAX_AGE_DAYS = 7;

export function needsFullMakeNowScan(stored = [], fullScanAt = '', now = new Date(), force = false) {
  if (force) return true;
  if (!Array.isArray(stored) || !MAKENOW_TOOLS.every(tool => stored.some(entry => entry?.id === tool.id))) return true;
  const at = Date.parse(fullScanAt);
  if (!Number.isFinite(at)) return true;
  return now.getTime() - at > MAKENOW_FULL_SCAN_MAX_AGE_DAYS * 24 * 60 * 60 * 1000;
}

/** Tools that are full now and were not full (or not known) before. */
export function newlyFullMakeNowTools(previous = [], next = []) {
  return next.filter(tool => tool?.status === 'full'
    && (Array.isArray(previous) ? previous : []).find(entry => entry?.id === tool.id)?.status !== 'full')
    .map(tool => ({ id: tool.id, name: tool.name, used: tool.used, limit: tool.limit }));
}

export async function scanMakeNowInventory(page, options, dependencies = {}) {
  const inspect = dependencies.inspectTool || inspectMakeNowTool;
  const inventory = [];
  for (const tool of MAKENOW_TOOLS) {
    options.signal?.throwIfAborted();
    try {
      const state = await inspect(page, tool, options);
      inventory.push(state);
      options.record(`${tool.name}: ${state.used === undefined ? 'acceso restringido' : `${state.used}/${state.limit} proyectos`}.`);
    } catch (error) {
      options.signal?.throwIfAborted();
      if (error.systemic || error.silentRetry || error.code === 'MAKENOW_AI_NOTICE_BLOCKED') throw error;
      inventory.push({ ...tool, status: 'unknown', checkedAt: new Date().toISOString() });
      options.record(`${tool.name}: no se pudo comprobar el cupo; se omite.`);
    }
  }
  await options.saveInventory?.(inventory, { fullScan: true });
  return inventory;
}

export async function selectAndCreateMakeNowProject(page, options, dependencies = {}) {
  await assertNoPendingMakeNow(options.expectedUserId);
  const inspect = dependencies.inspectTool || inspectMakeNowTool;
  const create = dependencies.createProject || createMakeNowProject;
  const previous = Array.isArray(options.storedInventory) ? options.storedInventory : [];
  let inventory;
  let fullScan = false;
  if (needsFullMakeNowScan(previous, options.fullScanAt, dependencies.now || new Date(), options.forceFullScan)) {
    inventory = await scanMakeNowInventory(page, options, { inspectTool: inspect });
    fullScan = true;
  } else {
    inventory = previous.map(tool => ({ ...tool }));
    options.record('Se usan los cupos guardados; solo se comprueba la herramienta elegida antes de crear el proyecto.');
  }

  const tryCreate = async () => {
    for (const candidate of availableMakeNowTools(inventory)) {
      // The stored count may be outdated: always re-check the tool that will be used.
      let current;
      try { current = await inspect(page, candidate, options); }
      catch (error) {
        options.signal?.throwIfAborted();
        if (error.systemic || error.silentRetry || error.code === 'MAKENOW_AI_NOTICE_BLOCKED') throw error;
        current = { ...candidate, status: 'unknown', checkedAt: new Date().toISOString() };
      }
      const index = inventory.findIndex(tool => tool.id === candidate.id);
      inventory[index] = current;
      await options.saveInventory?.(inventory);
      if (!availableMakeNowTools([current]).length) {
        options.record(`${current.name}: ${current.used === undefined ? 'no disponible' : `${current.used}/${current.limit} proyectos`}; se prueba otra.`);
        continue;
      }
      options.record(`Seleccionada ${current.name}: ${current.used}/${current.limit} proyectos.`);
      const project = await create(page, current, options);
      // Opening the template editor (-1) does not prove a project was saved.
      const confirmed = Boolean(project?.projectId && !['-1', '0', 'null', 'undefined'].includes(project.projectId));
      const capacityBefore = project?.capacityBefore || { used: current.used, limit: current.limit };
      const used = capacityBefore.used + (confirmed ? 1 : 0);
      inventory[index] = { ...current, limit: capacityBefore.limit, used, status: !confirmed ? 'unknown' : used >= capacityBefore.limit ? 'full' : 'available', checkedAt: new Date().toISOString() };
      await options.saveInventory?.(inventory);
      return { tool: current.name, toolId: current.id, capacityBefore, project };
    }
    return null;
  };

  let created = await tryCreate();
  if (!created && !fullScan) {
    options.record('Ninguna herramienta tiene espacio según los cupos guardados; se consultan todas.');
    inventory = await scanMakeNowInventory(page, options, { inspectTool: inspect });
    fullScan = true;
    created = await tryCreate();
  }
  const newlyFull = newlyFullMakeNowTools(previous, inventory);
  if (created) return { ...created, inventory, fullScan, newlyFullTools: newlyFull };

  const full = inventory.every(tool => tool.status === 'full');
  const counts = inventory.filter(tool => tool.used !== undefined).map(tool => `${tool.name}: ${tool.used}/${tool.limit}`).join('; ');
  const message = full
    ? `MakeNow: todas las herramientas permitidas están llenas. Libera espacio en una de ellas. ${counts}`
    : `MakeNow: no hay una herramienta con espacio y acceso confirmados. Revisa los cupos y el acceso en la web. ${counts}`;
  throw Object.assign(projectError(full ? 'MAKENOW_ALL_TOOLS_FULL' : 'MAKENOW_NO_AVAILABLE_TOOL', message),
    { inventory, newlyFullTools: newlyFull });
}

export function lastProfileAttempt(task, profileId) {
  const attempts = task.projectAccounts?.[profileId]?.attempts || [];
  const latest = attempts.map(attempt => attempt.attemptedAt).filter(Boolean).sort().at(-1);
  if (latest) return latest;
  return !task.lastAttemptProfileId || task.lastAttemptProfileId === profileId ? task.lastAttemptAt : '';
}

export function canRetryMakeNowManually({ source, progress } = {}) {
  return source === 'manual' && progress?.found === true && progress.done === 0
    && progress.valid === 1 && progress.completed === false;
}

export function createMakeNowJournal(profile, storage = { readConfig, writeConfig }) {
  const profileId = String(profile?.userId || '').trim();
  const access = async () => {
    if (!profileId || !/^[a-zA-Z0-9_-]+$/.test(profileId) || ['__proto__', 'constructor', 'prototype'].includes(profileId)) throw projectError('MAKENOW_PROFILE_REQUIRED', 'Actualiza el perfil CC antes de crear un proyecto para registrar a qué cuenta pertenece.');
    const config = await storage.readConfig();
    if (String(config.crealityProfile?.userId || '') !== profileId) throw projectError('MAKENOW_PROFILE_CHANGED', 'El perfil CC ha cambiado. Se cancela la creación del proyecto.');
    const task = config.tasks.makeNow;
    task.projectAccounts ||= {};
    task.projectAccounts[profileId] ||= { attempts: [], inventory: [] };
    const account = task.projectAccounts[profileId];
    account.profileName = String(profile.name || '');
    return { config, task, account };
  };
  return {
    async saveInventory(inventory, { fullScan = false } = {}) {
      const { config, account } = await access();
      account.inventory = inventory;
      account.checkedAt = new Date().toISOString();
      if (fullScan) account.fullScanAt = account.checkedAt;
      await storage.writeConfig(config);
    },
    async reserveAttempt(tool, options = {}) {
      const { config, task, account } = await access();
      const now = new Date();
      const day = value => new Intl.DateTimeFormat('en-CA', { timeZone: task.timezone || 'Europe/Madrid' }).format(new Date(value));
      const previous = lastProfileAttempt(task, profileId);
      const attemptedToday = Boolean(previous && Number.isFinite(Date.parse(previous)) && day(previous) === day(now));
      const manualRetry = canRetryMakeNowManually(options) && previous === options.previousAttemptAt;
      if (attemptedToday && !manualRetry) throw projectError('MAKENOW_ALREADY_ATTEMPTED', 'Ya se intentó crear un proyecto hoy para este perfil CC. Un reintento manual requiere volver a comprobar que la recompensa sigue en 0/1.');
      const attempt = { attemptId: randomUUID(), profileId, profileName: account.profileName, toolId: tool.id, tool: tool.name,
        attemptedAt: now.toISOString(), capacityBefore: { used: tool.used, limit: tool.limit }, status: 'reserved', rewardStatus: 'unverified',
        source: options.source || 'unknown', manualRetry: attemptedToday && manualRetry };
      account.attempts.push(attempt);
      task.lastAttemptAt = attempt.attemptedAt;
      task.lastAttemptProfileId = profileId;
      await storage.writeConfig(config);
      return attempt;
    },
    async updateAttempt(attempt, patch) {
      if (!attempt?.attemptId) return;
      const { config, account } = await access();
      const stored = account.attempts.find(item => item.attemptId === attempt.attemptId);
      if (!stored) throw projectError('MAKENOW_JOURNAL_MISSING', 'No se encontró el registro del proyecto.');
      Object.assign(stored, patch, { attemptId: stored.attemptId, profileId });
      await storage.writeConfig(config);
    }
  };
}

function projectError(code, message) {
  return Object.assign(new Error(message), { code, category: 'action', systemic: false });
}
