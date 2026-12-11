import { createApiModelIdentityResolver } from './apiModelIdentity.js';
import { updateDesignMetadata } from './storage.js';
import { summarizeApiResponse, diagnosticDesign } from './apiDiagnostics.js';
import { apiReadPost } from './apiRead.js';
import { modelSlugFromUrl } from './modelIdentity.js';
import { apiAccountMatches, apiExecution, apiProgress, apiRewardAfter, excludedApiDesign, matchesDesign } from './apiDesignCommon.js';
import { pendingDesignIntent, reserveDesignIntent, completeDesignIntent, pendingDesignResult } from './apiDesignIntents.js';

export async function tryApiModelAction(actionKey, candidates, ownUserId, {
  excluded = [], knownDesigns = candidates, canUse = async () => true, markAction, recordDesign, trace = {}, post = apiReadPost, signal,
  pending = pendingDesignIntent, reserve = reserveDesignIntent, complete = completeDesignIntent,
  reward = apiRewardAfter
} = {}) {
  if (await pending(ownUserId, actionKey)) return pendingDesignResult(actionKey);
  const request = async (path, body = {}, options = {}) => {
    const response = await post(path, body, { ...options, signal: signal && options.signal ? AbortSignal.any([signal, options.signal]) : signal || options.signal, expectedUserId: ownUserId });
    trace.api = summarizeApiResponse(response, path);
    return response;
  };
  const resolveIdentity = createApiModelIdentityResolver({ post: request, persistIdentity: (id, metadata) => updateDesignMetadata(id, metadata, ownUserId) });
  if (!await apiAccountMatches(ownUserId, request)) return null;
  const like = actionKey === 'like_model';
  const title = like ? 'Like 3D Model' : 'Collection Models';
  const before = await apiProgress(title, request);
  if (!before) return null;
  const details = { execution: apiExecution, acted: [], alreadyApplied: [], failures: [] };
  const result = (success, message, extra = {}) => ({ success, message, screenshots: [], details, ...extra });
  if (before.completed) {
    details.rewardVerification = { status: 'already_completed', before, after: before };
    return result(true, 'La recompensa diaria ya estaba completada.', { skipped: true });
  }
  const pool = [...candidates];
  let catalogLoaded = false;
  for (let index = 0; ; index++) {
    if (index >= pool.length) {
      if (catalogLoaded) break;
      catalogLoaded = true;
      const catalog = await request('/api/cxy/v3/model/recommendv4', { limit: 100, isFree: true });
      if (!catalog.ok || !Array.isArray(catalog.result?.list)) return null;
      for (const entry of catalog.result.list) {
        const model = entry?.model || entry;
        if (!model || !/^[a-f0-9]{24}$/i.test(String(model.id || '')) || excludedApiDesign(model, excluded)
          || pool.some(item => matchesDesign(model, item)) || knownDesigns.some(item => matchesDesign(model, item))) continue;
        // The freshly fetched detail below verifies the owner, free status and action state.
        pool.push({ modelGroupId: model.id, url: `https://www.crealitycloud.com/es/model-detail/${encodeURIComponent(model.urlAlias || model.id)}`,
          title: String(model.groupName || model.name || model.id), source: 'catalog', indexedOnly: true });
      }
      if (index >= pool.length) break;
    }
    let design = pool[index];
    trace.design = diagnosticDesign(design);
    const identity = like ? { id: design.modelGroupId || modelSlugFromUrl(design.url) } : await resolveIdentity(design);
    if (!identity.id) { trace.identity = identity.diagnostic; continue; }
    const response = await request('/api/cxy/v3/model/modelGroupDetail', { id: identity.id });
    const model = response.result?.groupItem;
    if (!response.ok || !model || !matchesDesign(model, design)) return null;
    const owner = String(model.userInfo?.userId || model.userId || '');
    if (!owner || !/^[a-f0-9]{24}$/i.test(String(model.id || ''))) return null;
    if (design.ownerUserId && String(design.ownerUserId) !== owner) continue;
    if (owner === String(ownUserId) || excludedApiDesign(model, excluded) || model.isPay === true || model.isCommercial === true) continue;
    if (design.favoriteProfileId && String(design.favoriteProfileId) !== owner) return null;
    const applied = like ? model.isLike : model.isCollection;
    if (typeof applied !== 'boolean') return null;
    if (!design.id) design = await recordDesign({ ...design, ownerUserId: owner });
    if (!design?.id) continue; // An exclusion added during discovery stays authoritative.
    if (applied) {
      const updated = await markAction(design.id, actionKey, 'already_applied', { status: 'already_applied' });
      details.alreadyApplied.push(updated || design);
      continue;
    }
    signal?.throwIfAborted();
    if (!await canUse(design)) continue;
    const intent = await reserve(ownUserId, actionKey, model.id);
    if (!intent) return pendingDesignResult(actionKey);
    // Both the task-level intent and the design state survive loss of the response.
    if (!await markAction(design.id, actionKey, 'ambiguous', { status: 'unverified', before })) return pendingDesignResult(actionKey);
    let accepted = false;
    try {
      const sent = await request(like ? '/api/cxy/v3/model/modelGroupLike' : '/api/cxy/v3/model/modelGroupCollection',
        { id: model.id, action: true, ...(like ? { version: 1 } : {}) });
      if (!sent.ok) {
        // An explicit rejection did not apply the action. Never fall back in this run.
        if (['API_ERROR', 'LOGIN_REQUIRED', 'NO_SESSION', 'ACCOUNT_UNVERIFIED'].includes(sent.reason)) {
          await markAction(design.id, actionKey, 'pending', { status: 'unverified', before });
          await complete(intent);
          return result(false, 'La API rechazó la acción. No se ha usado Chromium para repetir el envío.');
        }
        return pendingDesignResult(actionKey);
      }
      accepted = true;
      if (!await markAction(design.id, actionKey, 'applied_uncredited', { status: 'unverified', before })) return pendingDesignResult(actionKey);
      const verification = await reward(title, before, { post: request, signal });
      const updated = await markAction(design.id, actionKey, verification.status === 'credited' ? 'credited' : 'applied_uncredited', verification);
      if (!updated) return pendingDesignResult(actionKey);
      details.rewardVerification = verification;
      if (verification.status === 'credited') details.acted.push({ ...updated, rewardVerification: verification });
      else details.actionAttempt = { ...updated, rewardVerification: verification };
      await complete(intent);
      return result(verification.status === 'credited', verification.status === 'credited'
        ? 'Acción aplicada por API. Recompensa acreditada.' : 'Acción aplicada por API; recompensa sin confirmar. No se repetirá el envío.');
    } catch (error) {
      details.rewardVerification = { status: 'unverified', before };
      details.failures.push({ title: design.title, url: design.url, error: error.code || 'API_ACTION_UNCONFIRMED' });
      if (error.diagnostic) details.incident = error.diagnostic;
      return result(false, accepted ? 'Acción aceptada; verificación pendiente. No se repetirá.' : 'Envío sin confirmar. No se repetirá mediante Chromium.');
    }
  }
  if (details.alreadyApplied.length) return result(true, 'Las acciones encontradas en Creality Cloud se han registrado sin repetirlas.', { skipped: true });
  return null;
}
