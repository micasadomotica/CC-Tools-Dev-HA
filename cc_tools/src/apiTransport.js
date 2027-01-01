import { buildApiDiagnostic } from './apiDiagnostics.js';
import crypto from 'node:crypto';
import { isSecurityChallengeResponse, securityChallengeProvider } from './crealityDiagnostics.js';

const ORIGINS = new Set(['https://api.crealitycloud.com', 'https://id.creality.com']);
// Explicit web POST operations used by FlowSlicer, Make and individual follows.
const webPrintPaths = new Set([
  '/api/cxy/account/v2/getAliyunInfo',
  '/api/cxy/comment/modelFeedList',
  '/api/cxy/comment/postComment',
  '/api/cxy/v2/common/getOssInfo',
  '/api/cxy/v2/gcodev2/detail',
  '/api/cxy/v2/slice/profile/official/printer/defaultConfig',
  '/api/cxy/v2/task/taskResponse',
  '/api/cxy/v2/user/getOtherInfo',
  '/api/cxy/v3/model/3mfDetail',
  '/api/cxy/v3/model/3mfDownload',
  '/api/cxy/v3/model/flowSlicerConfig',
  '/api/cxy/v3/model/generalSlice',
  '/api/cxy/v3/model/generalSliceDetail',
  '/api/cxy/v3/model/listSharePage',
  '/api/cxy/v3/model/listTrend',
  '/api/cxy/v3/model/modelGroupDetail',
  '/api/cxy/v3/print/record/detail',
  '/api/cxy/v3/user/getInfo',
  '/api/rest/print/cluster/ctl/createConvenientPrint',
  '/api/rest/print/cluster/ctl/queryPrintTask',
  '/api/rest/print/cluster/devices/getDeviceDetail',
  '/api/rest/print/cluster/devices/getDevices',
  '/api/rest/print/cluster/devices/getLimitDeviceList',
  '/api/user/follow'
]);
const webPaths = new Set([
  '/api/cxy/v2/task/getLastCheckin', '/api/cxy/v2/task/checkinV2', '/api/cxy/v2/task/checkinV2History',
  '/api/rest/lottery/annualGala/info', '/api/rest/lottery/annualGala/awards',
  '/api/rest/lottery/annualGala/vote/myTodayVotes', '/api/rest/lottery/annualGala/vote/nominees',
  '/api/rest/lottery/annualGala/vote/submit', '/api/rest/lottery/tLottery/getBoostLottery',
  '/api/rest/lottery/tLottery/myPrize', '/api/rest/lottery/tLottery/getMyLotteryTimes', '/api/rest/lottery/tLottery/lottery'
]);
const MESSAGES = {
  SECURITY_CHALLENGE: 'Creality Cloud requiere una verificación de seguridad.',
  RATE_LIMITED: 'Creality Cloud ha limitado temporalmente las solicitudes.',
  LOGIN_REQUIRED: 'La sesión de Creality Cloud ha caducado.',
  API_TIMEOUT: 'Creality Cloud no respondió dentro del tiempo de espera.',
  REQUEST_ABORTED: 'La consulta de Creality Cloud se ha cancelado.',
  NETWORK_ERROR: 'No se pudo contactar con Creality Cloud.',
  INVALID_RESPONSE: 'Creality Cloud devolvió una respuesta no reconocida.',
  HTTP_ERROR: 'Creality Cloud no pudo completar la solicitud.',
  API_ERROR: 'Creality Cloud rechazó la solicitud.'
};

// One request only. Callers must reconcile an uncertain mutation before retrying it.
export async function requestCrealityJson(url, { method = 'POST', headers = {}, body, signal,
  web = false, timeoutMs = 15000, fetcher = globalThis.fetch } = {}) {
  let endpoint;
  try { endpoint = new URL(url); } catch { return { ok: false, reason: 'INVALID_ENDPOINT' }; }
  const webAllowed = endpoint.origin === 'https://www.crealitycloud.com' && (webPaths.has(endpoint.pathname)
    || (web && method === 'POST' && webPrintPaths.has(endpoint.pathname)));
  const shareDraw = endpoint.origin === 'https://share.crealitycloud.com' &&
    method === 'GET' && endpoint.pathname === '/api/rest/lottery/tLottery/lottery';
  if ((!ORIGINS.has(endpoint.origin) && !webAllowed && !shareDraw) || endpoint.username || endpoint.password || !endpoint.pathname.startsWith('/api/')) {
    return { ok: false, reason: 'INVALID_ENDPOINT' };
  }
  const timeout = AbortSignal.timeout(timeoutMs);
  const combined = signal ? AbortSignal.any([signal, timeout]) : timeout;
  const diagnostic = { url: `${endpoint.origin}${endpoint.pathname}`, method,
    detectedAt: new Date().toISOString(), headers: {} };
  let sent = false;
  const fail = (reason, extra = {}) => ({ ok: false, reason, ...extra,
    uncertain: sent && method !== 'GET' && !['API_ERROR', 'LOGIN_REQUIRED', 'SECURITY_CHALLENGE', 'RATE_LIMITED'].includes(reason),
    diagnostic: { ...diagnostic, code: reason, category: reason === 'SECURITY_CHALLENGE' ? 'security'
      : reason === 'LOGIN_REQUIRED' ? 'session' : reason === 'RATE_LIMITED' ? 'rate_limit' : 'network',
    systemic: reason !== 'API_ERROR', message: MESSAGES[reason] || 'La consulta no se pudo completar.' } });
  try {
    combined.throwIfAborted();
    sent = true;
    const response = await fetcher(endpoint, { method, headers: { ...headers,
      __cxy_requestid_: crypto.randomUUID(), 'content-type': 'application/json; charset=utf-8' },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }), redirect: 'error', signal: combined });
    diagnostic.httpStatus = response.status;
    for (const name of ['cf-mitigated', 'cf-ray', 'retry-after', 'content-type', 'server',
      'x-dd-b', 'x-datadomeresponse', 'x-datadome-traffic-rule-response']) {
      const value = response.headers.get(name);
      if (value) diagnostic.headers[name] = value.slice(0, 200);
    }
    const challenge = () => {
      diagnostic.challengeProvider = securityChallengeProvider({ url: endpoint.href, headers: diagnostic.headers }) || 'cloudflare';
      return fail('SECURITY_CHALLENGE', { httpStatus: response.status });
    };
    if (isSecurityChallengeResponse({ status: response.status, url: endpoint.href, resourceType: 'fetch', headers: diagnostic.headers })) {
      await response.body?.cancel().catch(() => {});
      return challenge();
    }
    const text = await response.text();
    // Never return or log challenge HTML, OAuth payloads, headers containing tokens, or fetch errors.
    if (/html/i.test(diagnostic.headers['content-type'] || '') || /^\s*</.test(text)) {
      if (/cf-chl|challenge-platform|cf-challenge|enable javascript and cookies to continue|verify you are human|checking your browser/i.test(text)) return challenge();
    }
    if (response.status === 429) return fail('RATE_LIMITED', { httpStatus: response.status });
    if (response.status === 401) return fail('LOGIN_REQUIRED', { httpStatus: response.status });
    if (!response.ok) return fail('HTTP_ERROR', { httpStatus: response.status });
    let payload;
    try { payload = JSON.parse(text); } catch { return fail('INVALID_RESPONSE', { httpStatus: response.status }); }
    if (!/oauth|login/i.test(endpoint.pathname)) Object.assign(diagnostic, buildApiDiagnostic({ endpoint: endpoint.href, method, httpStatus: response.status, payload }, { headers, body }));
    if (payload?.code === 4) return fail('LOGIN_REQUIRED', { code: 4, httpStatus: response.status });
    if (typeof payload?.code !== 'number') return fail('INVALID_RESPONSE', { httpStatus: response.status });
    if (payload.code !== 0) return fail('API_ERROR', { code: payload.code, httpStatus: response.status });
    if (!Object.hasOwn(payload, 'result') && !(method === 'POST' && endpoint.pathname === '/api/cxy/v3/model/downloadSuccess')) return fail('INVALID_RESPONSE', { httpStatus: response.status });
    return { ok: true, result: payload.result, diagnostic };
  } catch {
    return fail(signal?.aborted ? 'REQUEST_ABORTED' : timeout.aborted ? 'API_TIMEOUT' : 'NETWORK_ERROR');
  }
}

export function apiResultError(result) {
  const diagnostic = result.diagnostic || { code: result.reason, message: MESSAGES[result.reason] || 'No se pudo confirmar la sesión API.', systemic: false };
  return Object.assign(new Error(diagnostic.message), { code: result.reason, systemic: diagnostic.systemic,
    diagnostic, execution: { channel: 'api', label: 'API', fallbackUsed: false } });
}
