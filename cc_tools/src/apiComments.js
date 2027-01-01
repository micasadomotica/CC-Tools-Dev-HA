import { readApiPointsSummary } from './pointsCounter.js';
import { summarizeApiResponse } from './apiDiagnostics.js';
import { apiReadPost } from './apiRead.js';
import { apiAccountMatches, apiExecution, apiProgress, apiRewardAfter, excludedApiDesign, matchesDesign, criticalApiError } from './apiDesignCommon.js';
import { pendingDesignIntent, reserveDesignIntent, completeDesignIntent, pendingDesignResult } from './apiDesignIntents.js';
import { uploadCommentImage, assertCommentValidation } from './apiCommentImage.js';
import { modelSlugFromUrl } from './modelIdentity.js';

// A complete history is required before publishing; partial or repeated pages
// cannot establish the absence of an existing comment.
export async function readApiCommentHistory(modelId, userId, { post, findExisting }) {
  let checked = 0, expected = null;
  const pages = new Set();
  for (let page = 1; page <= 50; page++) {
    const response = await post('/api/cxy/comment/modelFeedList', { modelGroupId: modelId, page, pageSize: 100, sortBy: 'time' });
    const list = response.result?.list, count = response.result?.count;
    if (!response.ok || !Array.isArray(list) || count == null || !Number.isInteger(Number(count)) || Number(count) < 0) return null;
    if (list.some(item => !item || !(item.comment?.userId || item.comment?.userInfo?.userId || item.userId || item.userInfo?.userId))) return null;
    const existing = findExisting({ result: response.result }, userId);
    if (existing) return { existing };
    if (expected !== null && expected !== Number(count)) return null;
    expected = Number(count);
    const signature = JSON.stringify(list);
    if (list.length && pages.has(signature)) return null;
    pages.add(signature);
    checked += list.length;
    if (checked > expected || (list.length < 100 && checked < expected)) return null;
    if (checked === expected) return { existing: null };
  }
  return null;
}

// The pre-1.0.86 browser and API paths shared one account-wide reservation.
// A browser reservation may contain the local design ID instead of the model ID.
export async function reconcileCommentIntent(designs, userId, {
  source, runs = [], signal, post = apiReadPost, pending = pendingDesignIntent,
  complete = completeDesignIntent, markCommented, findExisting
}) {
  const intent = await pending(userId, 'comments');
  if (!intent) return null;
  const blocked = message => {
    const result = pendingDesignResult('comments');
    result.message = message;
    return result;
  };
  if (!intent.nonce || !intent.modelId || intent.action !== 'comments' || String(intent.userId) !== String(userId))
    return blocked('No se puede identificar el comentario pendiente. Se conserva el bloqueo para evitar duplicados.');
  const matches = designs.filter(item => intent.designId ? item.id === intent.designId
    : item.id === intent.modelId || item.modelGroupId === intent.modelId);
  const design = matches.length === 1 ? matches[0]
    : matches.find(item => item.commentActionState === 'ambiguous' && item.id === intent.modelId);
  const title = design?.title || 'el diseño anterior';
  if (!design) return blocked('No se encuentra el diseño del comentario pendiente. No se ha vuelto a publicar.');
  if (design.commentActionState === 'rejected' || design.commentCompleted && ['published', 'already_applied'].includes(design.commentActionState)) {
    await complete(intent);
    return null;
  }
  const created = Date.parse(intent.createdAt);
  if (!Number.isFinite(created) || Date.now() - created < 60000)
    return blocked('El comentario de «' + title + '» está pendiente de confirmación. Vuelve a comprobarlo en un minuto.');
  const loginRedirect = !intent.channel && runs.some(run =>
    run.taskId === 'comments' && run.details?.execution?.channel === 'browser' &&
    Date.parse(run.startedAt) <= created && created <= Date.parse(run.finishedAt) &&
    run.details.failures?.some(f => f.code === 'LOGIN_REQUIRED' && f.url === design.url));
  const request = (path, body) => post(path, body, { signal, expectedUserId: userId });
  let history;
  if (await apiAccountMatches(userId, request)) {
    let modelId = design.modelGroupId || (intent.modelId !== design.id ? intent.modelId : '');
    if (!/^[a-f0-9]{24}$/i.test(modelId)) {
      const detail = await request('/api/cxy/v3/model/modelGroupDetail', { id: modelSlugFromUrl(design.url) });
      const model = detail.result?.groupItem;
      modelId = detail.ok && matchesDesign(model, design) ? model?.id : '';
    }
    if (/^[a-f0-9]{24}$/i.test(modelId))
      history = await readApiCommentHistory(modelId, userId, { post: request, findExisting });
  }
  if (history?.existing) {
    const existing = history.existing;
    const updated = await markCommented(design.id, { kind: existing.kind, publicationId: existing.id,
      actionState: 'already_applied', completedAt: existing.createdAt });
    if (!updated) return blocked('No se pudo guardar la confirmación del comentario de «' + title + '».');
    Object.assign(design, updated);
    await complete(intent);
    return { success: true, skipped: true, screenshots: [],
      message: 'El comentario de «' + title + '» ya figura en Creality. No se ha repetido.',
      details: { execution: apiExecution, acted: [], alreadyApplied: [updated], failures: [],
        rewardVerification: { status: 'unverified' } } };
  }
  if (source !== 'manual' || design.commentActionState !== 'ambiguous' || (!history && !loginRedirect)) {
    return blocked('Comentario pendiente en «' + title + '». ' + (!history
      ? 'No se pudo comprobar el historial. Revisa la sesión de Creality y ejecuta manualmente.'
      : 'Ejecuta manualmente para continuar sin repetir el envío pendiente.'));
  }
  // An empty history alone cannot rule out delayed publication. Only reopen the
  // same design for a verified legacy login redirect. Otherwise keep it excluded.
  if (history && loginRedirect) {
    const updated = await markCommented(design.id, { kind: design.commentKind, actionState: 'rejected' });
    if (!updated) return blocked('No se pudo actualizar el estado de «' + title + '».');
    Object.assign(design, updated);
  }
  await complete(intent);
  return null;
}

export async function tryApiComment(candidates, entry, kind, ownUserId, {
  excluded = [], canUse = async () => true, markCommented, findExisting, imageDirectory, timezone,
  post = apiReadPost, signal, pending = pendingDesignIntent, reserve = reserveDesignIntent,
  complete = completeDesignIntent, reward = apiRewardAfter, uploadImage = uploadCommentImage
} = {}) {
  const lane = 'comments';
  if (await pending(ownUserId, lane)) return pendingDesignResult(lane);
  const request = (path, body = {}) => post(path, body, { signal, expectedUserId: ownUserId });
  if (!await apiAccountMatches(ownUserId, request)) return null;
  const title = kind === 'image' ? 'Image comments' : 'Comment on models';
  const before = await apiProgress(title, request);
  if (!before) return null;
  const details = { execution: apiExecution, commentKind: kind, acted: [], commented: [], alreadyApplied: [], failures: [] };
  const result = (success, message, extra = {}) => ({ success, message, screenshots: [], details, ...extra });
  if (before.completed) {
    details.rewardVerification = { status: 'already_completed', before, after: before };
    return result(true, 'La recompensa diaria de comentarios ya estaba completada.', { skipped: true });
  }
  for (const design of candidates) {
    const response = await request('/api/cxy/v3/model/modelGroupDetail', { id: design.modelGroupId || modelSlugFromUrl(design.url) });
    const model = response.result?.groupItem;
    if (!response.ok || !matchesDesign(model, design) || !/^[a-f0-9]{24}$/i.test(String(model?.id || ''))) return null;
    const owner = String(model.userInfo?.userId || model.userId || '');
    if (!owner || (design.favoriteProfileId && owner !== String(design.favoriteProfileId))) return null;
    if (owner === String(ownUserId) || excludedApiDesign(model, excluded)) continue;
    const history = await readApiCommentHistory(model.id, ownUserId, { post: request, findExisting });
    if (!history) return null; // Preserve favorite priority instead of trying a random model.
    if (history.existing) {
      const updated = await markCommented(design.id, { kind: history.existing.kind, actionState: 'already_applied', completedAt: history.existing.createdAt });
      if (!updated) return result(false, 'No se pudo guardar el comentario previo.');
      // The caller uses the same candidate objects for Chromium fallback.
      Object.assign(design, updated);
      details.alreadyApplied.push(updated);
      continue;
    }
    let pictures = [];
    try {
      const validation = await request('/api/cxy/v2/green/content', { sourceType: 'comment', contents: [{ dataId: 'modelCommentDesc', content: entry.text }] });
      if (!validation.ok && validation.diagnostic) {
        details.incident = validation.diagnostic;
        return result(false, 'La API no pudo validar el comentario.');
      }
      if (!validation.ok) return null;
      assertCommentValidation(validation, 'texto');
      if (kind === 'image') pictures = [await uploadImage(entry.image, imageDirectory, { post: request, signal })];
    } catch (error) {
      if (criticalApiError(error) || signal?.aborted) throw error;
      if (['COMMENT_IMAGE_API_UNAVAILABLE', 'COMMENT_VALIDATION_UNAVAILABLE', 'COMMENT_VALIDATION_FORMAT_UNKNOWN'].includes(error.code)) return null;
      details.failures.push({ error: error.code || 'COMMENT_IMAGE_UPLOAD_FAILED', technical: error.technical });
      return result(false, 'No se pudo preparar o validar el comentario. No se ha publicado.');
    }
    signal?.throwIfAborted();
    if (!await canUse(design)) continue;
    const movements = async () => {
      if (!timezone) return null;
      try {
        const deadline = AbortSignal.timeout(8000);
        const limit = signal ? AbortSignal.any([signal, deadline]) : deadline;
        const summary = await readApiPointsSummary({timezone,signal:limit},
          (endpoint,body) => post(endpoint,body,{signal:limit,expectedUserId:ownUserId}));
        if (!summary?.transactions) return null;
        return {day:summary.date, count:summary.transactions.filter(item => item.date === summary.date &&
          item.amount > 0 && item.type === 'Comentarios').length};
      } catch (error) { if (criticalApiError(error) && error.code !== 'REQUEST_ABORTED') throw error; return null; }
    };
    const prior = await movements();
    signal?.throwIfAborted();
    const intent = await reserve(ownUserId, lane, model.id, undefined, { id: design.id, channel: 'api' });
    if (!intent) return pendingDesignResult(lane);
    let published = false;
    try {
      if (!await markCommented(design.id, { kind, actionState: 'ambiguous' })) {
        await complete(intent);
        return result(false, 'No se pudo guardar el intento. No se ha enviado el comentario.');
      }
      const sent = await request('/api/cxy/comment/postComment', { item: { targetId: model.id, content: entry.text, atUserIds: [], type: 1, pictures, parentId: '', replyId: '' } });
      if (!sent.ok && ['API_ERROR', 'NO_SESSION', 'ACCOUNT_UNVERIFIED', 'LOGIN_REQUIRED'].includes(sent.reason)) {
        const api = summarizeApiResponse(sent, '/api/cxy/comment/postComment');
        details.incident = { code:'COMMENT_API_REJECTED', category:'action', systemic:false,
          message: 'Creality rechazó la publicación.', technical: { ...api,
            serverMessage: api.serverMessage.replaceAll(entry.text || '\\u0000','[redactado]') } };
        await markCommented(design.id, { kind, actionState: 'rejected' });
        await complete(intent);
        return result(false, 'La API rechazó el comentario. No se ha repetido mediante Chromium.');
      }
      if (!sent.ok || !sent.result?.id) return pendingDesignResult(lane);
      published = true;
      details.commentUsage = { id: entry.id, increment: 1 };
      const updated = await markCommented(design.id, { kind, publicationId: String(sent.result.id), actionState: 'published' });
      if (!updated) return result(false, 'Comentario publicado; no se pudo guardar su confirmación.');
      details.commented = [{ ...updated, commentKind: kind, commentText: entry.text }];
      await complete(intent);
      const verification = await reward(title, before, { post: request, signal });
      details.rewardVerification = verification;
      if (verification.status !== 'credited') {
        const after = verification.after;
        const current = await movements();
        const complete = Boolean(current && prior && current.day === prior.day && current.count >= prior.count);
        const added = complete ? current.count-prior.count : null;
        details.incident = {code:'COMMENT_REWARD_UNVERIFIED', category:'reward', systemic:false,
          message: complete ? (added ? 'Hay movimientos de comentarios sin atribución confirmada.' : 'No se observan movimientos nuevos de comentarios.') : 'Comprobación de puntos incompleta. La publicación está confirmada.',
          technical: {before:before.done, after:after?.done ?? null, dailyHistoryAvailable:complete,newCommentMovements:added} };
      }
      details.commented[0].rewardVerification = verification;
      if (verification.status === 'credited') {
        details.acted = details.commented;
        details.pointsAwarded = kind === 'image' ? 2 : 1;
      }
      return result(verification.status === 'credited', verification.status === 'credited'
        ? 'Comentario publicado por API y recompensa acreditada.' : 'Comentario publicado por API; recompensa sin confirmar.');
    } catch (error) {
      details.rewardVerification = { status: 'unverified', before };
      details.failures.push({ error: error.code || 'COMMENT_PUBLICATION_UNCERTAIN', url: design.url });
      if (error.diagnostic) details.incident = error.diagnostic;
      return result(false, published ? 'Comentario publicado. No se pudo comprobar la recompensa.' : 'Publicación sin confirmar. No se repetirá mediante Chromium.');
    }
  }
  return result(true, 'No quedan diseños aptos; los comentarios previos se han registrado sin repetirlos.', { skipped: true });
}
