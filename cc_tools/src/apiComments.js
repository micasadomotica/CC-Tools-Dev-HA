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

export async function tryApiComment(candidates, entry, kind, ownUserId, {
  excluded = [], canUse = async () => true, markCommented, findExisting, imageDirectory,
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
    const intent = await reserve(ownUserId, lane, model.id);
    if (!intent) return pendingDesignResult(lane);
    let published = false;
    try {
      if (!await markCommented(design.id, { kind, actionState: 'ambiguous' })) return pendingDesignResult(lane);
      const sent = await request('/api/cxy/comment/postComment', { item: { targetId: model.id, content: entry.text, atUserIds: [], type: 1, pictures, parentId: '', replyId: '' } });
      if (!sent.ok && ['API_ERROR', 'NO_SESSION', 'ACCOUNT_UNVERIFIED', 'LOGIN_REQUIRED'].includes(sent.reason)) {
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
      const verification = await reward(title, before, { post: request, signal });
      details.rewardVerification = verification;
      details.commented[0].rewardVerification = verification;
      if (verification.status === 'credited') {
        details.acted = details.commented;
        details.pointsAwarded = kind === 'image' ? 2 : 1;
      }
      await complete(intent);
      return result(verification.status === 'credited', verification.status === 'credited'
        ? 'Comentario publicado por API y recompensa acreditada.' : 'Comentario publicado por API; recompensa sin confirmar.');
    } catch (error) {
      details.rewardVerification = { status: 'unverified', before };
      details.failures.push({ error: error.code || 'COMMENT_PUBLICATION_UNCERTAIN', url: design.url });
      if (error.diagnostic) details.incident = error.diagnostic;
      return result(false, published ? 'Comentario publicado; comprobación pendiente. No se repetirá.' : 'Publicación sin confirmar. No se repetirá mediante Chromium.');
    }
  }
  return result(true, 'No quedan diseños aptos; los comentarios previos se han registrado sin repetirlos.', { skipped: true });
}
