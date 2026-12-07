import { apiReadPost } from './apiRead.js';
import { apiAccountMatches, excludedApiDesign } from './apiDesignCommon.js';
import { pendingDesignIntent, reserveDesignIntent, completeDesignIntent, pendingDesignResult } from './apiDesignIntents.js';
import { apiProgress, apiRewardAfter } from './apiDesignCommon.js';
import { readCatalogCategoryFilter, catalogCategoryForModel } from './catalogCategories.js';
import { hasApiCategoryMetadata, matchesApiFavorite as matchesFavorite, resolveApiDiscoveryFavorites } from './apiFavoriteResolution.js';

export async function discoverApiDesigns({ limit, ownUserId, categories, previous, excluded, favorites = [], saveFiles, recordDesign, quarantine, signal,
  post = apiReadPost, pending = pendingDesignIntent, reserve = reserveDesignIntent, complete = completeDesignIntent,
  progress = apiProgress, reward = apiRewardAfter, canUse = async () => true, minIntervalMs = 0, sleep = ms => new Promise(resolve => setTimeout(resolve, ms)) }) {
  const outstanding = await pending(ownUserId, 'download');
  if (outstanding) return { result: await recoverPendingDownload(outstanding, { ownUserId, post, signal, recordDesign, complete }) };
  const request = (path, body = {}, options = {}) => post(path, body, { ...options, signal: signal || options.signal, expectedUserId: ownUserId });
  if (!await apiAccountMatches(ownUserId, request)) return { fallbackReason: 'API_SESSION_UNAVAILABLE' };
  if (!ownUserId) return { fallbackReason: 'API_OWNER_UNKNOWN' };
  const execution = { channel: 'api', label: 'API', fallbackUsed: false };
  const before = await progress('Download Models', request);
  if (!before) return { fallbackReason: 'API_TASK_PROGRESS_UNAVAILABLE' };
  if (before.completed) return { result: { success: true, skipped: true, message: 'La recompensa diaria de descargas ya estaba completada.', screenshots: [], details: { execution, downloaded: [], rewardVerification: { status: 'already_completed', before, after: before } } } };
  limit = Math.min(limit, Math.max(0, Math.min(10, before.valid) - before.done));
  const categoryFilter = await readCatalogCategoryFilter(categories, request);
  if (categories.length && !categoryFilter) return { fallbackReason: 'API_CATALOG_CATEGORIES_UNAVAILABLE' };
  const response = await request('/api/cxy/v3/model/recommendv4', { limit: 100, isFree: true });
  if (!response.ok || !Array.isArray(response.result?.list)) return { fallbackReason: `API_CATALOG_${response.reason || 'INVALID'}` };
  const seenIds = new Set([...previous.filter((item) => item.indexedOnly !== true), ...excluded].map((item) => String(item.modelGroupId || '')).filter(Boolean));
  const seenUrls = new Set([...previous.filter((item) => item.indexedOnly !== true), ...excluded].map((item) => String(item.url || '').split('?')[0]));
  const pendingFavorites = favorites.filter((item) => !seenUrls.has(String(item.url || '').split('?')[0]) && !seenIds.has(String(item.modelGroupId || '')));
  const pool = response.result.list.map((item) => item?.model || item);
  const cloudUsed = [];
  let historyComplete = false;
  const historyPages = new Set();
  for (let page = 1; page <= 50; page++) {
    const used = await request('/api/cxy/v3/model/listUsed', { page, pageSize: 100, keyword: '' });
    if (!used.ok || !Array.isArray(used.result?.list)) return { fallbackReason: 'API_DOWNLOAD_HISTORY_UNAVAILABLE' };
    const signature = JSON.stringify(used.result.list);
    if (used.result.list.length && historyPages.has(signature)) return { fallbackReason: 'API_DOWNLOAD_HISTORY_INCOMPLETE' };
    historyPages.add(signature);
    cloudUsed.push(...used.result.list.map((item) => item?.model || item));
    const count = Number(used.result.count ?? Number.NaN);
    if (Number.isFinite(count) && (count < cloudUsed.length || (cloudUsed.length < count && used.result.list.length < 100))) return { fallbackReason: 'API_DOWNLOAD_HISTORY_INCOMPLETE' };
    if (used.result.list.length < 100 || (Number.isFinite(count) && cloudUsed.length >= count)) { historyComplete = true; break; }
  }
  if (!historyComplete) return { fallbackReason: 'API_DOWNLOAD_HISTORY_INCOMPLETE' };
  pool.push(...cloudUsed.filter((model) => pendingFavorites.some((favorite) => matchesFavorite(model, favorite))));
  const cloudUsedIds = new Set(cloudUsed.filter(Boolean).map((item) => String(item.id)));
  const alreadyApplied = [];
  const resolution = await resolveApiDiscoveryFavorites(pool, pendingFavorites, { requireCategory: categories.length > 0, post: request });
  if (resolution.unresolved.length) return { fallbackReason: 'API_FAVORITES_REQUIRE_RESOLUTION', fallbackContext: { reason: resolution.reason, unresolvedFavorites: resolution.unresolved.length } };
  const ordered = orderApiDiscoveryModels(resolution.models, pendingFavorites);
  for (const favorite of pendingFavorites) {
    const model = ordered.models.find((item) => matchesFavorite(item, favorite));
    if (!model?.userInfo?.userId && !model?.userId) return { fallbackReason: 'API_FAVORITE_OWNER_UNKNOWN' };
    if (typeof model.isPay !== 'boolean' || typeof model.isCommercial !== 'boolean') return { fallbackReason: 'API_FAVORITE_LICENSE_UNKNOWN' };
    if (categories.length && !hasApiCategoryMetadata(model)) return { fallbackReason: 'API_FAVORITE_CATEGORY_UNKNOWN' };
  }
  const downloaded = [];
  let lastReward = null;
  let waitBeforeNext = false;
  for (const item of ordered.models) {
    signal?.throwIfAborted();
    if (waitBeforeNext && minIntervalMs) await sleep(minIntervalMs);
    waitBeforeNext = false;
    signal?.throwIfAborted();
    const model = item.model || item;
    const id = String(model.id || '');
    const owner = String(model.userInfo?.userId || model.userId || '');
    const category = categoryFilter ? catalogCategoryForModel(model, categoryFilter) : String(model.category?.name || model.categoryName || '');
    if (!/^[a-f0-9]{24}$/i.test(id) || !owner || owner === String(ownUserId) || model.isPay !== false || model.isCommercial !== false || seenIds.has(id) || excludedApiDesign(model, [...previous.filter(item => item.indexedOnly !== true), ...excluded])) continue;
    if (categories.length && !category) continue;
    const alias = String(model.urlAlias || id);
    const url = `https://www.crealitycloud.com/es/model-detail/${encodeURIComponent(alias)}`;
    if (seenUrls.has(url)) continue;
    const favorite = pendingFavorites.find((item) => matchesFavorite(model, item));
    const candidate = { ...(favorite || {}), modelGroupId: id, title: String(model.groupName || model.name || id), url, ownerUserId: owner, author: String(model.userInfo?.nickName || ''), category, source: favorite ? 'favorite' : 'random', indexedOnly: false };
    if (cloudUsedIds.has(id)) {
      const record = await recordDesign({ ...candidate, downloadVerified: true, downloadMethod: 'cloud-history', rewardStatus: 'unverified', previouslyDownloaded: true });
      alreadyApplied.push({ ...record, previousAction: 'download' });
      seenIds.add(id);
      continue;
    }
    const files = await request('/api/cxy/v3/model/fileListPage', { modelId: id, page: 1, pageSize: 100 });
    const list = files.ok && Array.isArray(files.result?.list) ? files.result.list : [];
    if (!list.length || list.length >= 100 || (files.result.count != null && Number(files.result.count) !== list.length) || list.some((file) => !/^[a-f0-9]{24}$/i.test(String(file.id || '')))) continue;
    const currentProgress = downloaded.length ? await progress('Download Models', request) : before;
    if (!currentProgress || currentProgress.completed) break;
    if (!(await canUse(candidate))) continue;
    const intent = await reserve(ownUserId, 'download', id);
    if (!intent) return { result: pendingDesignResult('download') };
    try {
      const sent = await request('/api/cxy/v3/model/memberDownload', { modelId: id, trailType: 2, fileIds: list.map((file) => file.id) });
      if (!sent.ok) throw new Error(`Solicitud no confirmada: ${sent.reason}`);
      const urls = sent.result?.downloadUrls;
      if (!Array.isArray(urls) || urls.length !== list.length || urls.some((file) => !file?.url)) throw new Error('Enlaces de descarga incompletos.');
      const saved = await saveFiles(urls, candidate.title);
      const confirmation = await request('/api/cxy/v3/model/downloadSuccess', { modelId: id, status: 2 });
      if (!confirmation.ok) throw new Error('No se pudo confirmar la descarga guardada.');
      const recorded = await recordDesign({ ...candidate, fileName: saved.name, fileSize: saved.size, downloadVerified: true, downloadMethod: 'api', rewardStatus: 'unverified' });
      if (!recorded?.id) throw new Error('No se pudo guardar la descarga confirmada.');
      try { lastReward = await reward('Download Models', currentProgress, { post: request, signal }); }
      catch (error) { lastReward = { status: 'unverified', before: currentProgress, ...(error.diagnostic ? { diagnostic: error.diagnostic } : {}) }; }
      const record = await recordDesign({ ...candidate, fileName: saved.name, fileSize: saved.size, downloadVerified: true, downloadMethod: 'api', rewardStatus: lastReward.status, rewardVerification: lastReward });
      if (!record?.id) throw new Error('No se pudo guardar el registro de la descarga.');
      downloaded.push(record);
      await complete(intent);
      seenIds.add(id);
      if (lastReward.status !== 'credited' || downloaded.length >= limit) break;
      waitBeforeNext = true;
    } catch (error) {
      await quarantine(candidate);
      return { result: { success: false, message: 'Descarga API sin confirmar; no se repetirá automáticamente.', screenshots: [], details: { execution, downloaded, ...(error.diagnostic ? { incident: error.diagnostic } : {}), failures: [{ ...candidate, error: error.code || 'API_DOWNLOAD_UNCONFIRMED', technical: String(error.message || 'Error desconocido').slice(0, 500) }], rewardVerification: { status: 'unverified', before: currentProgress } } } };
    }
  }
  if (!downloaded.length && alreadyApplied.length) return { result: { success: true, skipped: true, message: 'Los diseños verificables ya estaban descargados. Se registraron y se omitieron sin repetir la descarga.', screenshots: [], details: { execution, downloaded: [], alreadyApplied, failures: [] } } };
  if (!downloaded.length) return { fallbackReason: 'API_NO_VERIFIABLE_CANDIDATES' };
  return { result: { success: lastReward?.status === 'credited', message: `Diseños descargados por API: ${downloaded.length}/${limit}.`, screenshots: [], details: { execution, downloaded, alreadyApplied, failures: [], rewardVerification: lastReward } } };
}

export function orderApiDiscoveryModels(models, favorites) {
  const selected = [];
  const seen = new Set();
  const unresolved = [];
  for (const favorite of favorites) {
    const model = models.find((item) => matchesFavorite(item, favorite));
    if (!model) { unresolved.push(favorite); continue; }
    if (!seen.has(String(model.id))) { selected.push(model); seen.add(String(model.id)); }
  }
  for (const model of models) {
    if (!seen.has(String(model.id))) { selected.push(model); seen.add(String(model.id)); }
  }
  return { models: selected, unresolved };
}

// Recovery only reads remote history. Absence is never permission to resend.
export async function recoverPendingDownload(intent, { ownUserId, post = apiReadPost, signal, recordDesign, complete = completeDesignIntent }) {
  const blocked = () => ({ ...pendingDesignResult('download'), message: 'Descarga pendiente: no se ha podido confirmar en el historial remoto. No se repite el envío.' });
  if (intent.unreadable || String(intent.userId) !== String(ownUserId) || !/^[a-f0-9]{24}$/i.test(intent.modelId || '')) return blocked();
  const request = (path, body = {}) => post(path, body, { signal, expectedUserId: ownUserId });
  try {
    if (!await apiAccountMatches(ownUserId, request)) return blocked();
    const pages = new Set();
    for (let page = 1; page <= 50; page++) {
      const response = await request('/api/cxy/v3/model/listUsed', { page, pageSize: 100, keyword: '' });
      if (!response.ok || !Array.isArray(response.result?.list)) return blocked();
      const list = response.result.list.map(item => item?.model || item);
      const found = list.find(item => String(item?.id) === intent.modelId);
      if (found) {
        const record = await recordDesign({ modelGroupId: intent.modelId, title: String(found.groupName || found.name || intent.modelId), url: 'https://www.crealitycloud.com/es/model-detail/' + encodeURIComponent(found.urlAlias || intent.modelId), downloadVerified: true, downloadMethod: 'cloud-history', rewardStatus: 'unverified', previouslyDownloaded: true, indexedOnly: false });
        if (!record?.id) return blocked();
        await complete(intent);
        return { success: true, skipped: true, message: 'Descarga previa confirmada en el historial remoto. Recuperada sin repetir el envío ni sumar recompensas.', screenshots: [], details: { execution: {channel:'api',label:'API',fallbackUsed:false}, downloaded: [], alreadyApplied: [record], recovered: true, rewardVerification: {status:'unverified'} } };
      }
      const signature = JSON.stringify(list);
      if (pages.has(signature) || list.length < 100) return blocked();
      pages.add(signature);
    }
  } catch (error) { if (signal?.aborted || ['SECURITY_CHALLENGE','RATE_LIMITED','SESSION_CHANGED'].includes(error.code)) throw error; }
  return blocked();
}
