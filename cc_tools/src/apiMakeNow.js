import crypto from 'node:crypto';
import { apiReadPost } from './apiRead.js';
import { apiResultError } from './apiTransport.js';
import { pendingDesignIntent, reserveDesignIntent, completeDesignIntent } from './apiDesignIntents.js';
import { makeNowDefaults } from './makeNowDefaults.js';

// Contracts: public MakeNow mainStore-Zh9oHyDo.js / main-DWy1w2-k.js, 2026-12-05.
// Quotas are defined by the web client, not returned by listWidgetProject.
const titles = { 17: 'LampshadeGeneratorProject', 13: 'FrameStudio Project', 19: 'ClickerMaker Project',
  14: 'FlexiWeave Project', 1001: 'CubeMe Project', 10: 'SnapForm Project', 12: 'MagicRelief Project', 8: 'SignMaker Project' };
export const makeNowLimit = id => ['10', '12', '13', '19'].includes(String(id)) ? 50 : 30;
const endpoint = name => `/api/cxy/v2/widget/user/${name}`;
const validId = id => typeof id === 'string' && /^[a-zA-Z0-9_-]+$/.test(id) && !['-1', '0', 'null', 'undefined'].includes(id);
const error = (code, message) => Object.assign(new Error(message), { code, category: 'action', systemic: false });
const pendingError = () => error('MAKENOW_PENDING_PROJECT', 'Hay un proyecto MakeNow pendiente de comprobar. Revisa y resuelve ese intento antes de crear otro; no se repetirá por API ni por Chromium.');

export async function assertNoPendingMakeNow(userId, dependencies = {}) {
  if (userId && await (dependencies.pending || pendingDesignIntent)(userId, 'makenow')) throw pendingError();
}

export async function reserveMakeNowIntent(userId, tool, dependencies = {}) {
  if (!userId) return null;
  const intent = await (dependencies.reserve || reserveDesignIntent)(userId, 'makenow', tool.id);
  if (!intent) throw pendingError();
  return intent;
}

export async function finishMakeNowIntent(intent, dependencies = {}) {
  if (intent) await (dependencies.complete || completeDesignIntent)(intent);
}

export async function listApiMakeNowProjects(tool, options = {}, dependencies = {}) {
  if (!options.expectedUserId || !Object.hasOwn(titles, tool.id)) return null;
  const post = dependencies.post || apiReadPost;
  const list = [], ids = new Set();
  // The official page requests 50. Paginate defensively instead of assuming a truncated list is complete.
  for (let page = 1; page <= 20; page++) {
    options.signal?.throwIfAborted();
    const response = await post(endpoint('listWidgetProject'), { page, pageSize: 50, widgetType: Number(tool.id) }, options);
    if (!response.ok) return null;
    const rows = response.result?.list;
    if (!Array.isArray(rows) || rows.length > 50) return null;
    for (const row of rows) {
      const id = String(row?.id ?? '');
      if (!validId(id) || ids.has(id) || (row.widgetType != null && String(row.widgetType) !== String(tool.id))
        || (row.userId != null && String(row.userId) !== String(options.expectedUserId))) return null;
      ids.add(id); list.push(row);
    }
    const total = response.result.total;
    if (total != null && (!Number.isSafeInteger(total) || total < list.length)) return null;
    if (rows.length < 50) return total == null || total === list.length ? list : null;
    if (total === list.length) return list;
  }
  return null;
}

export async function inspectApiMakeNowTool(tool, options = {}, dependencies = {}) {
  const list = await listApiMakeNowProjects(tool, options, dependencies);
  if (!list) return null;
  const limit = makeNowLimit(tool.id), used = list.length;
  return { ...tool, used, limit, status: used >= limit ? 'full' : 'available',
    checkedAt: new Date().toISOString(), capacitySource: 'api', limitSource: 'makenow-web-2026-12-05' };
}

export function makeNowDraft(tool, list, uuid = crypto.randomUUID()) {
  if (!Object.hasOwn(makeNowDefaults, tool.id)) return null;
  const document = structuredClone(makeNowDefaults[tool.id]);
  document.id = uuid;
  const names = new Set(list.map(item => item.title));
  const base = titles[tool.id];
  let title = base, suffix = 0;
  while (names.has(title)) title = `${base}(${++suffix})`;
  const content = JSON.stringify(document);
  return { content, body: { md5: crypto.createHash('md5').update(content).digest('hex'),
    public: true, title, thumbnail: '/images/common/thumbnail.jpg', widgetType: Number(tool.id) } };
}

export function validateMakeNowUploadPolicy(policy) {
  try {
    if (!policy || !['OSSAccessKeyId', 'Host', 'Signature', 'Policy', 'Key', 'Callback'].every(key => typeof policy[key] === 'string' && policy[key])) return false;
    const url = new URL(policy.Host);
    // Signed authorization only goes to an OSS bucket, never to an arbitrary host or redirect.
    return url.protocol === 'https:' && !url.username && !url.password && !url.port
      && /^[a-z0-9-]+\.oss-[a-z0-9-]+\.aliyuncs\.com$/.test(url.hostname)
      && url.pathname === '/' && !url.search && !url.hash;
  } catch { return false; }
}

export async function uploadMakeNowDocument(policy, content, options = {}, dependencies = {}) {
  if (!validateMakeNowUploadPolicy(policy)) throw error('MAKENOW_UPLOAD_POLICY_UNKNOWN', 'MakeNow devolvió una autorización de subida no reconocida. El proyecto queda pendiente de revisión.');
  options.signal?.throwIfAborted();
  const body = new FormData();
  for (const key of ['OSSAccessKeyId', 'Signature', 'Policy', 'Key', 'Callback']) body.append(key, policy[key]);
  body.append('File', new Blob([content], { type: 'application/json' }), 'file.json');
  const signal = options.signal ? AbortSignal.any([options.signal, AbortSignal.timeout(60000)]) : AbortSignal.timeout(60000);
  let response;
  try { response = await (dependencies.fetch || globalThis.fetch)(policy.Host, { method: 'POST', body, signal, redirect: 'error' }); }
  catch { options.signal?.throwIfAborted(); throw error('MAKENOW_UPLOAD_UNCERTAIN', 'No se pudo confirmar la subida del proyecto. Se conserva el intento para evitar duplicados.'); }
  await response.body?.cancel().catch(() => {});
  if (response.status !== 200) throw error('MAKENOW_UPLOAD_UNCERTAIN', 'MakeNow no confirmó la subida del proyecto. Se conserva el intento para evitar duplicados.');
}

// Null means no mutation was attempted and Chromium may take over. After reserve/send, never fall back.
export async function createApiMakeNowProject(tool, options = {}, dependencies = {}) {
  const post = dependencies.post || apiReadPost;
  await assertNoPendingMakeNow(options.expectedUserId, dependencies);
  const list = await listApiMakeNowProjects(tool, options, dependencies);
  if (!list) return null;
  if (list.length >= makeNowLimit(tool.id)) throw error('MAKENOW_TOOL_FULL', `${tool.name}: el cupo se ha llenado antes de crear.`);
  const draft = makeNowDraft(tool, list);
  if (!draft) return null;
  const profile = await post('/api/cxy/v3/user/getInfo', {}, options);
  if (!profile.ok || String(profile.result?.profileUserInfo?.base?.userId || '') !== String(options.expectedUserId)) return null;
  options.signal?.throwIfAborted();
  const current = { ...tool, used: list.length, limit: makeNowLimit(tool.id) };
  const attempt = await options.reserveAttempt(current);
  const intent = await reserveMakeNowIntent(options.expectedUserId, tool, dependencies);
  await options.updateAttempt?.(attempt, { status: 'sending', channel: 'api' });
  options.signal?.throwIfAborted();
  const response = await post(endpoint('createProject'), draft.body, options);
  if (!response.ok) {
    if (response.reason === 'API_ERROR' && response.uncertain !== true) {
      await options.updateAttempt?.(attempt, { status: 'rejected' });
      await finishMakeNowIntent(intent, dependencies);
    }
    throw apiResultError(response);
  }
  const id = String(response.result?.id ?? '');
  if (!validId(id) || list.some(item => String(item.id) === id)) throw error('MAKENOW_CREATE_UNCERTAIN', 'MakeNow no devolvió un identificador nuevo válido. El intento queda pendiente de revisión.');
  const identity = { projectId: id, projectUrl: `https://www.crealitycloud.com/es/makenow/ModelingTools/ProjectEdit/${tool.id}/${id}` };
  await options.updateAttempt?.(attempt, { ...identity, status: 'upload_pending' });
  await (dependencies.upload || uploadMakeNowDocument)(response.result.uploadPolicy, draft.content, options);
  const verification = await post(endpoint('widgetProjectDetail'), { id }, options);
  const detail = verification.result;
  if (!verification.ok || String(detail?.id) !== id || String(detail?.widgetType) !== String(tool.id)
    || detail?.title !== draft.body.title || (detail?.userId != null && String(detail.userId) !== String(options.expectedUserId))) {
    throw error('MAKENOW_CREATE_UNCERTAIN', 'El proyecto se envió, pero no se pudo verificar su identidad. No se creará otro hasta revisar el intento.');
  }
  const project = { ...attempt, ...identity, status: 'created', channel: 'api' };
  await options.updateAttempt?.(attempt, project);
  await finishMakeNowIntent(intent, dependencies);
  options.record?.(`Proyecto vacío creado y verificado por API en ${tool.name}. No se genera ni finaliza; la recompensa se comprueba por separado.`);
  return project;
}
