import { apiReadPost } from './apiRead.js';
import { apiAccountMatches, excludedApiDesign } from './apiDesignCommon.js';
import { pendingDesignIntent, reserveDesignIntent, completeDesignIntent, pendingDesignResult } from './apiDesignIntents.js';
import { apiProgress, apiRewardAfter } from './apiDesignCommon.js';
import { readCatalogCategoryFilter, catalogCategoryForModel } from './catalogCategories.js';
import { hasApiCategoryMetadata, matchesApiFavorite as matchesFavorite, resolveApiDiscoveryFavorites } from './apiFavoriteResolution.js';

export async function discoverApiDesigns({ limit, ownUserId, categories, previous, excluded, favorites = [], saveFiles, recordDesign, quarantine, signal,
  post = apiReadPost, pending = pendingDesignIntent, reserve = reserveDesignIntent, complete = completeDesignIntent,
  findPreviousDownload, restoreSession, progress = apiProgress, reward = apiRewardAfter, canUse = async () => true, minIntervalMs = 0, sleep = ms => new Promise(resolve => setTimeout(resolve, ms)) }) {
  const outstanding = await pending(ownUserId, 'download');
  if (outstanding) {
    const prior = !outstanding.title && outstanding.modelId && await findPreviousDownload?.(outstanding.modelId);
    const namedIntent = prior?.title ? { ...outstanding, title: prior.title, url: prior.url } : outstanding;
    const recover = () => recoverPendingDownload(namedIntent, { ownUserId, post, signal, recordDesign, complete, quarantine });
    let result = await recover();
    if (restoreSession && ['NO_SESSION', 'LOGIN_REQUIRED'].includes(result.details.recovery?.apiReason)) {
      signal?.throwIfAborted();
      if (await restoreSession()) result = await recover();
    }
    return { result };
  }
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
    const intent = await reserve(ownUserId, 'download', id, undefined, { title: candidate.title, url: candidate.url });
    if (!intent) return { result: pendingDesignResult('download') };
    let phase = 'request-download';
    try {
      const sent = await request('/api/cxy/v3/model/memberDownload', { modelId: id, trailType: 2, fileIds: list.map((file) => file.id) });
      if (!sent.ok) throw new Error(`Solicitud no confirmada: ${sent.reason}`);
      const urls = sent.result?.downloadUrls;
      if (!Array.isArray(urls) || urls.length !== list.length || urls.some((file) => !file?.url)) throw new Error('Enlaces de descarga incompletos.');
      phase = 'save-files';
      const saved = await saveFiles(urls, candidate.title);
      phase = 'confirm-download';
      const confirmation = await request('/api/cxy/v3/model/downloadSuccess', { modelId: id, status: 2 });
      if (!confirmation.ok) {
        const recovered = await recoverPendingDownload(intent, {
          ownUserId, post, signal, complete, quarantine,
          recordDesign: (observed, options) => recordDesign({ ...candidate, ...observed, fileName: saved.name, fileSize: saved.size }, options)
        });
        recovered.details.confirmation = { reason: confirmation.reason, httpStatus: confirmation.httpStatus, code: confirmation.code };
        recovered.details.downloaded = downloaded;
        return { result: recovered };
      }
      phase = 'local-save';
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
      return { result: { success: false, message: 'Descarga de «' + candidate.title + '» sin confirmar. No se repetirá automáticamente.', screenshots: [], details: { execution, downloaded, ...(error.diagnostic ? { incident: error.diagnostic } : {}), failures: [{ ...candidate, error: error.code || 'API_DOWNLOAD_UNCONFIRMED', phase, technical: String(error.message || 'Error desconocido').slice(0, 500) }], rewardVerification: { status: 'unverified', before: currentProgress } } } };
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
export async function recoverPendingDownload(intent, { ownUserId, post = apiReadPost, signal, recordDesign, quarantine, complete = completeDesignIntent }) {
  const diagnostic = { modelId: /^[a-f0-9]{24}$/i.test(intent.modelId || '') ? intent.modelId : '', createdAt: intent.createdAt || '', phase: 'reservation', pagesRead: 0, recordsRead: 0 };
  if (intent.title) Object.assign(diagnostic, { title: intent.title, url: intent.url });
  const label = intent.title ? '«' + intent.title + '»' : diagnostic.modelId;
  const labels = {
    INVALID_INTENT: 'la reserva está dañada o no identifica el diseño',
    ACCOUNT_MISMATCH: 'la cuenta no coincide con la reserva',
    PROFILE_UNAVAILABLE: 'no se pudo verificar la sesión API',
    HISTORY_UNAVAILABLE: 'falló la consulta del historial remoto',
    INVALID_HISTORY: 'el historial tiene un formato inesperado',
    REPEATED_PAGE: 'el historial repite una página',
    HISTORY_TRUNCATED: 'el historial quedó incompleto',
    NOT_IN_HISTORY: 'el diseño no aparece en el historial consultado',
    LOCAL_SAVE_FAILED: 'el diseño está confirmado, pero falló el registro local',
    RESERVATION_CLOSE_FAILED: 'el diseño está confirmado, pero no se pudo cerrar la reserva',
    EXCLUSION_FAILED: 'no se pudo guardar la exclusión del diseño',
    RECOVERY_ERROR: 'falló la comprobación'
  };
  const blocked = (reason, apiReason) => ({ ...pendingDesignResult('download'),
    message: 'Descarga pendiente' + (label ? ' de ' + label : '') + ': ' + labels[reason] + '. No se repite el envío.',
    details: { ...pendingDesignResult('download').details, recovery: { ...diagnostic, reason,
      ...(typeof apiReason === 'string' && /^[A-Z0-9_]{1,80}$/.test(apiReason) ? { apiReason } : {}) } }
  });
  if (intent.unreadable || !/^[a-f0-9]{24}$/i.test(intent.modelId || '')) return blocked('INVALID_INTENT');
  if (!ownUserId || String(intent.userId) !== String(ownUserId)) return blocked('ACCOUNT_MISMATCH');
  const request = (path, body = {}) => post(path, body, { signal, expectedUserId: ownUserId });
  try {
    diagnostic.phase = 'profile';
    const profile = await request('/api/cxy/v3/user/getInfo');
    if (!profile.ok) return blocked('PROFILE_UNAVAILABLE', profile.reason);
    if (String(profile.result?.profileUserInfo?.base?.userId || '') !== String(ownUserId)) return blocked('ACCOUNT_MISMATCH');
    diagnostic.phase = 'history';
    const pages = new Set();
    const seenIds = new Set();
    let expectedCount = null;
    for (let page = 1; page <= 50; page++) {
      signal?.throwIfAborted();
      const response = await request('/api/cxy/v3/model/listUsed', { page, pageSize: 100, keyword: '' });
      if (!response.ok) return blocked('HISTORY_UNAVAILABLE', response.reason);
      if (!Array.isArray(response.result?.list)) return blocked('INVALID_HISTORY');
      const list = response.result.list.map(item => item?.model || item);
      diagnostic.pagesRead++;
      diagnostic.recordsRead += list.length;
      const found = list.find(item => String(item?.id || '').toLowerCase() === intent.modelId.toLowerCase());
      if (found) {
        diagnostic.phase = 'local-save';
        const title = String(found.groupName || found.name || intent.modelId);
        const url = 'https://www.crealitycloud.com/es/model-detail/' + encodeURIComponent(found.urlAlias || intent.modelId);
        diagnostic.title ||= title;
        diagnostic.url ||= url;
        const record = await recordDesign({ modelGroupId: intent.modelId, title, url, downloadVerified: true, downloadMethod: 'cloud-history', rewardStatus: 'unverified', previouslyDownloaded: true, indexedOnly: false }, { recovery: true });
        // An intentional exclusion must remain excluded. Remote confirmation is
        // sufficient to close the reservation without adding it back to the library.
        if (!record?.id && record?.excluded !== true) return blocked('LOCAL_SAVE_FAILED');
        diagnostic.phase = 'close-reservation';
        await complete(intent);
        return { success: true, skipped: true, message: 'Descarga previa de «' + (intent.title || found.groupName || found.name || intent.modelId) + '» confirmada en el historial remoto. Recuperada sin repetir el envío ni sumar recompensas.', screenshots: [], details: { execution: {channel:'api',label:'API',fallbackUsed:false}, downloaded: [], alreadyApplied: [record], recovered: true, recovery: { ...diagnostic, reason: 'CONFIRMED', exclusionPreserved: record.excluded === true }, rewardVerification: {status:'unverified'} } };
      }
      const signature = JSON.stringify(list.map(item => item?.id));
      if (pages.has(signature)) return blocked('REPEATED_PAGE');
      pages.add(signature);
      const total = response.result.count == null ? null : Number(response.result.count);
      for (const item of list) {
        const id = String(item?.id || '').toLowerCase();
        if (!/^[a-f0-9]{24}$/.test(id)) return blocked('INVALID_HISTORY');
        if (seenIds.has(id)) return blocked('HISTORY_TRUNCATED');
        seenIds.add(id);
      }
      if (total != null) {
        if (!Number.isSafeInteger(total) || total < seenIds.size) return blocked('INVALID_HISTORY');
        if (expectedCount !== null && total !== expectedCount) return blocked('HISTORY_TRUNCATED');
        expectedCount = total;
      }
      if (expectedCount !== null && seenIds.size < expectedCount && !list.length) return blocked('HISTORY_TRUNCATED');
      if (list.length && seenIds.size !== expectedCount) continue;

      // Persist both identities before releasing: the API selects by ID, Chromium by URL.
      if (!quarantine) return blocked('NOT_IN_HISTORY');
      diagnostic.phase = 'exclude-design';
      let url = intent.url;
      if (!url) {
        const detail = await request('/api/cxy/v3/model/modelGroupDetail', { id: intent.modelId });
        const model = detail.result?.groupItem;
        if (!detail.ok || model?.id !== intent.modelId || !model.urlAlias) return blocked('EXCLUSION_FAILED', detail.reason);
        url = 'https://www.crealitycloud.com/es/model-detail/' + encodeURIComponent(model.urlAlias);
        diagnostic.title ||= model.groupName || model.name;
      }
      signal?.throwIfAborted();
      diagnostic.url = url;
      const saved = await quarantine({ modelGroupId: intent.modelId, title: diagnostic.title || intent.modelId, url }, 'api_download_not_in_history');
      if (saved?.record?.modelGroupId !== intent.modelId || !saved.record.url) return blocked('EXCLUSION_FAILED');
      diagnostic.phase = 'close-reservation';
      await complete(intent);
      return { success: true, skipped: true, screenshots: [],
        message: 'El diseño ' + label + ' no aparece en el historial. Se ha excluido y se ha cerrado su descarga pendiente.',
        details: { execution: { channel: 'api', label: 'API', fallbackUsed: false }, downloaded: [],
          recovery: { ...diagnostic, reason: 'EXCLUDED_NOT_IN_HISTORY' }, rewardVerification: { status: 'unverified' } } };
    }
    return blocked('HISTORY_TRUNCATED');
  } catch (error) {
    if (signal?.aborted || ['SECURITY_CHALLENGE','RATE_LIMITED','SESSION_CHANGED','REQUEST_ABORTED'].includes(error.code)) throw error;
    if (diagnostic.phase === 'exclude-design') return blocked('EXCLUSION_FAILED', error.code);
    return blocked(diagnostic.phase === 'local-save' ? 'LOCAL_SAVE_FAILED' : diagnostic.phase === 'close-reservation' ? 'RESERVATION_CLOSE_FAILED' : 'RECOVERY_ERROR', error.code);
  }
}
