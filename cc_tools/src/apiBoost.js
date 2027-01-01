import { createApiModelIdentityResolver } from './apiModelIdentity.js';
import { updateDesignMetadata } from './storage.js';
import { summarizeApiResponse, diagnosticDesign } from './apiDiagnostics.js';
import { apiReadPost } from './apiRead.js';
import { apiAccountMatches, apiExecution, apiProgress, excludedApiDesign, matchesDesign } from './apiDesignCommon.js';
import { pendingDesignIntent, reserveDesignIntent, completeDesignIntent, pendingDesignResult } from './apiDesignIntents.js';

export async function tryApiBoost(candidates, ownUserId, { excluded = [], canUse = async () => true, markBoosted, raffle, verify,
  trace = {}, post = apiReadPost, signal, pending = pendingDesignIntent, reserve = reserveDesignIntent, complete = completeDesignIntent } = {}) {
  if (await pending(ownUserId, 'boost')) return pendingDesignResult('boost');
  const request = async (path, body = {}, options = {}) => {
    const response = await post(path, body, { ...options, signal: signal && options.signal ? AbortSignal.any([signal, options.signal]) : signal || options.signal, expectedUserId: ownUserId });
    trace.api = summarizeApiResponse(response, path);
    return response;
  };
  const resolveIdentity = createApiModelIdentityResolver({ post: request, persistIdentity: (id, metadata) => updateDesignMetadata(id, metadata, ownUserId) });
  if (!await apiAccountMatches(ownUserId, request)) return null;
  const progress = await apiProgress('Model Boost', request);
  if (!progress) return null;
  if (progress.done >= 1) return { success: true, skipped: true, message: 'El boost diario ya está completado.', screenshots: [],
    details: { execution: apiExecution, alreadyUsedToday: true, rewardVerification: { before: progress } } };
  const stock = await request('/api/cxy/v2/boost/list', { page: 1, pageSize: 1, state: 1 });
  const count = stock.result?.count;
  if (!stock.ok || count == null || !Number.isInteger(Number(count)) || Number(count) < 0) return null;
  if (!Number(count)) return { success: true, skipped: true, message: 'No hay boosts disponibles.', screenshots: [], details: { execution: apiExecution, ticketsAvailable: 0, availabilityCheckedAt: new Date().toISOString() } };
  for (const design of candidates) {
    trace.design = diagnosticDesign(design);
    const identity = await resolveIdentity(design);
    if (!identity.id) { trace.identity = identity.diagnostic; continue; }
    const response = await request('/api/cxy/v3/model/modelGroupDetail', { id: identity.id });
    const model = response.result?.groupItem;
    if (!response.ok || !model || !matchesDesign(model, design)) return null;
    const owner = String(model.userInfo?.userId || model.userId || '');
    if (!owner || !/^[a-f0-9]{24}$/i.test(String(model.id || ''))) return null;
    if (design.ownerUserId && String(design.ownerUserId) !== owner) continue;
    if (owner === String(ownUserId) || excludedApiDesign(model, excluded)) continue;
    if (design.favoriteProfileId && String(design.favoriteProfileId) !== owner) return null;
    const permission = await request('/api/cxy/v2/boost/checkPermission', { modelGroupId: model.id });
    if (!permission.ok || permission.result?.failType == null) return null;
    if (Number(permission.result.failType) !== 0) continue;
    const text = '¡Gran diseño!';
    const validation = await request('/api/cxy/v2/green/content', { sourceType: 'comment', contents: [{ dataId: 'modelCommentDesc', content: text }] });
    if (!validation.ok || (validation.result?.list != null && !Array.isArray(validation.result.list))) return null;
    if ((validation.result?.list || []).some(item => !item || item.error || item.isPorn || (item.riskLevel && !['pass', 'none'].includes(String(item.riskLevel).toLowerCase())))) return null;
    signal?.throwIfAborted();
    if (!await canUse(design)) continue;
    const intent = await reserve(ownUserId, 'boost', model.id);
    if (!intent) return pendingDesignResult('boost');
    const details = { execution: apiExecution, acted: [], boosted: [], failures: [], ticketsAvailable: Number(count), availabilityCheckedAt: new Date().toISOString() };
    try {
      const sent = await request('/api/cxy/v2/boost/boost', { modelId: model.id });
      if (!sent.ok) return pendingDesignResult('boost');
      details.boostConsumed = true;
      details.selectionReason = design.selectionReason;
      const updated = await markBoosted(design.id);
      if (!updated) return pendingDesignResult('boost');
      details.acted = details.boosted = [{ ...updated, modelGroupId: model.id }];
      // The persisted timestamp now enforces Dev's daily boost limit even if the
      // special comment or lottery fails. Neither is permission to boost again.
      const comment = await request('/api/cxy/comment/postComment', { item: { type: 1,
        contentItems: [{ text, label: '[!有创意/创新]Creativo', type: 104 }], isBoost: true, targetId: model.id } });
      if (!comment.ok) details.failures.push({ error: 'Comentario especial del boost sin confirmar.' });
      details.raffle = await raffle();
      if (details.raffle?.channel === 'browser') details.execution = { channel: 'mixed', label: 'API + Chromium', fallbackUsed: true };
      details.rewardVerification = verify(details.raffle);
      details.acted[0].rewardVerification = details.rewardVerification;
      await complete(intent);
      const success = comment.ok && details.rewardVerification.status === 'lottery_completed';
      return { success, message: success ? 'Boost aplicado y lotería completada.' : 'Boost aplicado; hay pasos posteriores sin confirmar.', screenshots: details.raffle?.screenshots || [], details };
    } catch (error) {
      if (error.diagnostic) details.incident = error.diagnostic;
      details.failures.push({ title: design.title, url: design.url, error: error.code || 'API_BOOST_UNCONFIRMED' });
      return { success: false, message: 'Boost o pasos posteriores sin confirmar. No se repetirá el boost.', screenshots: [], details };
    }
  }
  return null;
}
