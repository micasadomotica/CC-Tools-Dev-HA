import { requestCrealityJson } from './apiTransport.js';

import { completeApiClientMetadata } from './apiClientMetadata.js';

const allowed = /^__cxy_(?:token|uid|session|duid|app_id|app_ver|platform|os_ver|brand|app_ch|timezone|os_lang)_$/i;
let headers = null;
let revision = 0;

export function apiSessionRevision() { return revision; }
export function apiSessionUserId() { return headers?.__cxy_uid_ || ''; }
export function clearApiSession() { headers = null; revision++; }

// Only call with a verified browser profile or verified OAuth exchange.
export function rememberApiSession(requestHeaders = {}, expectedUserId = '') {
  const selected = Object.fromEntries(Object.entries(requestHeaders)
    .filter(([key, value]) => allowed.test(key) && value)
    .map(([key, value]) => [key.toLowerCase(), String(value)]));
  if (!selected.__cxy_token_ || !selected.__cxy_uid_
    || (expectedUserId && selected.__cxy_uid_ !== String(expectedUserId))) return false;
  // Chromium can report the same authenticated profile while an API request is in flight.
  const sameSession = headers && ['__cxy_uid_', '__cxy_token_', '__cxy_session_']
    .every(key => headers[key] === selected[key]);
  headers = { ...selected, ...completeApiClientMetadata(selected, {duid: sameSession ? headers.__cxy_duid_ : undefined}) };
  if (!sameSession) revision++;
  return true;
}

async function request(path, method, body, params, options = {}) {
  if (typeof path !== 'string' || !path.startsWith('/api/') || path.includes('\\')) return { ok: false, reason: 'INVALID_ENDPOINT' };
  const webCheckin = ['/api/cxy/v2/task/getLastCheckin', '/api/cxy/v2/task/checkinV2', '/api/cxy/v2/task/checkinV2History'].includes(path);
  const web = options.web === true || webCheckin || options.annualGala === true;
  const draw = options.shineDraw === true && method === 'GET' && path === '/api/rest/lottery/tLottery/lottery';
  const origin = draw ? 'https://share.crealitycloud.com' : web ? 'https://www.crealitycloud.com' : 'https://api.crealitycloud.com';
  const url = new URL(path, origin);
  if (url.origin !== origin || !url.pathname.startsWith('/api/')) return { ok: false, reason: 'INVALID_ENDPOINT' };
  if (!headers) return { ok: false, reason: 'NO_SESSION' };
  const session = headers;
  const version = revision;
  for (const [key, value] of Object.entries(params || {})) {
    if (value !== '' && value !== null && value !== undefined) url.searchParams.set(key, String(value));
  }
  const result = await requestCrealityJson(url, { ...options, method, body,
    headers: draw ? { ...session, __cxy_platform_: '4', __cxy_app_id_: 'creality_model', __cxy_app_ch_: '7', __lottery_ch_: '1' }
      : options.web ? { ...session, origin, __cxy_app_id_: 'cxy-gen2', __cxy_app_ver_: '7.4.0', __cxy_platform_: '2', __cxy_app_ch_: 'creality' }
      : web ? { ...session, origin } : method === 'GET' && url.pathname.startsWith('/api/rest/lottery/') ? { ...session, __cxy_platform_: '4', __lottery_ch_: '1' } : session });
  if (version !== revision) return { ok: false, reason: 'SESSION_CHANGED', uncertain: method !== 'GET' };
  if (result.reason === 'LOGIN_REQUIRED') clearApiSession();
  return result;
}

export const apiPost = (path, body = {}, options = {}) => request(path, 'POST', body, null, options);
export const apiGet = (path, params = {}, options = {}) => request(path, 'GET', undefined, params, options);
