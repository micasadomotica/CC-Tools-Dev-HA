import { apiPost, apiGet, apiSessionUserId, clearApiSession } from './apiSession.js';
import { apiResultError } from './apiTransport.js';
import { readConfig } from './storage.js';
import { browserChallengeState } from './browserChallenge.js';
import { securitySessionPaused } from './apiSessionBridge.js';

// Guard account and security state for shared requests. Read-only callers may
// fall back; mutation callers must persist an intent and never retry uncertainty.
export async function apiRead(path, body, { method = 'POST', signal, expectedUserId, post = apiPost,
  get = apiGet, loadConfig = readConfig, sessionUser = apiSessionUserId,
  challengeState = browserChallengeState, web = false, annualGala = false, shineDraw = false, timeoutMs } = {}) {
  signal?.throwIfAborted();
  const userId = sessionUser();
  if (!userId) return { ok: false, reason: 'NO_SESSION' };
  if (expectedUserId != null && String(expectedUserId) !== userId) return { ok: false, reason: 'ACCOUNT_UNVERIFIED' };
  const config = await loadConfig();
  if (String(config.crealityProfile?.userId || '') !== userId) {
    clearApiSession();
    return { ok: false, reason: 'ACCOUNT_UNVERIFIED' };
  }
  if (challengeState().active || securitySessionPaused(config)) {
    throw apiResultError({ reason: 'SECURITY_CHALLENGE' });
  }
  const request = method === 'GET' ? get : post;
  const result = await request(path, body, { signal, ...(web && {web}), ...(annualGala && { annualGala }), ...(shineDraw && { shineDraw }), ...(timeoutMs && { timeoutMs }) });
  if (['SECURITY_CHALLENGE', 'RATE_LIMITED', 'REQUEST_ABORTED', 'SESSION_CHANGED'].includes(result.reason)) {
    throw apiResultError(result);
  }
  if (result.ok) {
    if (path === '/api/cxy/v3/user/getInfo'
      && String(result.result?.profileUserInfo?.base?.userId || '') !== userId) {
      clearApiSession();
      throw apiResultError({ reason: 'SESSION_CHANGED' });
    }
    const current = await loadConfig();
    if (sessionUser() !== userId || String(current.crealityProfile?.userId || '') !== userId) {
      throw apiResultError({ reason: 'SESSION_CHANGED' });
    }
    if (challengeState().active || securitySessionPaused(current)) throw apiResultError({ reason: 'SECURITY_CHALLENGE' });
  }
  return result;
}

export const apiReadPost = (path, body = {}, options = {}) => apiRead(path, body, options);
export const apiReadGet = (path, params = {}, options = {}) => apiRead(path, params, { ...options, method: 'GET' });
