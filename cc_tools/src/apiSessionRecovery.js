import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { rememberApiSession, apiSessionRevision } from './apiSession.js';
import { requestCrealityJson, apiResultError } from './apiTransport.js';

import { selectApiClientMetadata, completeApiClientMetadata } from './apiClientMetadata.js';

const CLIENT_ID = 'f9c302ecc29c59a0a6e921ff39a073ca';
const REDIRECT = 'https://www.crealitycloud.com/es/workbench-beta/?type=1';
const authPath = () => path.join(process.env.CCTOOLS_DATA_DIR || path.resolve('data'), 'api-remembered-account.json');
let recovery = null;
let permissionRevision = 0;
let captureQueue = Promise.resolve();

export function selectRememberedApiAccount(accounts, expectedUserId = '') {
  const valid = (Array.isArray(accounts) ? accounts : []).filter((item) =>
    /^\d+$/.test(String(item?.userId || '')) && typeof item.token === 'string' && item.token.length > 0
    && item.isNeedBindPhone !== true && item.isNeedBindPhone !== 'true');
  const matching = expectedUserId ? valid.filter(item => String(item.userId) === String(expectedUserId)) : valid;
  const selected = matching.length === 1 ? matching[0] : null;
  return selected ? { userId: String(selected.userId), token: selected.token } : null;
}

// Only the credentials already remembered by the identity site are retained.
// This file stays in the private add-on data directory, never config/status/logs.
export async function captureRememberedApiAccount(state, enabled, expectedUserId = '', file = authPath(), canCapture = async () => true, options = {}) {
  if (!enabled) { permissionRevision++; recovery?.controller.abort(); }
  const permission = permissionRevision;
  const operation = captureQueue.then(() => captureAccount(state, enabled, expectedUserId, file,
    async () => (await canCapture()) && permission === permissionRevision, options));
  captureQueue = operation.catch(() => {});
  return operation;
}

async function captureAccount(state, enabled, expectedUserId, file, canCapture, { requestHeaders = {}, timezone, now }) {
  if (!enabled) { await fs.rm(file, { force: true }); return false; }
  if (!(await canCapture())) return false;
  const identity = state?.origins?.find((item) => item.origin === 'https://id.creality.com');
  const stored = identity?.localStorage?.find((item) => item.name === 'id-application-user')?.value;
  let accounts;
  try { accounts = JSON.parse(stored || 'null'); } catch { accounts = null; }
  const account = selectRememberedApiAccount(accounts, expectedUserId);
  if (!account) { await fs.rm(file, { force: true }); return false; }
  const uuidCookie = state?.cookies?.find((item) => item.name === 'id-uuid' && ['id.creality.com', '.creality.com'].includes(item.domain));
  let previous;
  try { previous = JSON.parse(await fs.readFile(file, 'utf8')); } catch { /* First capture. */ }
  const sameAccount = String(previous?.userId || '') === account.userId;
  const normalized = Object.fromEntries(Object.entries(requestHeaders).map(([name, value]) => [name.toLowerCase(), value]));
  const verifiedMetadata = String(normalized.__cxy_uid_ || '') === account.userId ? selectApiClientMetadata(normalized) : {};
  const clientMetadata = completeApiClientMetadata({ ...(sameAccount ? selectApiClientMetadata(previous.clientMetadata) : {}), ...verifiedMetadata }, {
    duid: (sameAccount ? previous.duid : '') || uuidCookie?.value,
    timezone: timezone || (sameAccount ? previous.timezone : '') || undefined, now
  });
  return writeAccount(file, { ...account, duid: clientMetadata.__cxy_duid_, clientMetadata,
    timezone: timezone || (sameAccount && previous.timezone) || process.env.TZ || 'Europe/Madrid' }, canCapture);
}

async function writeAccount(file, data, canCapture) {
  await fs.mkdir(path.dirname(file), { recursive: true, mode: 0o700 });
  const temporary = `${file}.${crypto.randomUUID()}.tmp`;
  try {
    await fs.writeFile(temporary, JSON.stringify(data), { mode: 0o600, flag: 'wx' });
    if (!(await canCapture())) return false;
    await fs.rename(temporary, file);
  } finally { await fs.rm(temporary, { force: true }).catch(() => {}); }
  return true;
}

export async function recoverApiSession({ enabled, expectedUserId = '', file = authPath(), fetcher = globalThis.fetch, signal, timezone, now, canRecover = async () => true } = {}) {
  if (enabled !== true) return { authenticated: false, reason: 'AUTO_LOGIN_DISABLED' };
  // Recovery is shared only for the same account; never return another account's result.
  if (recovery) return recovery.userId === String(expectedUserId) && recovery.file === file ? recovery.promise : { authenticated: false, reason: 'LOGIN_IN_PROGRESS' };
  const controller = new AbortController();
  const permission = permissionRevision, session = apiSessionRevision();
  const combined = signal ? AbortSignal.any([signal, controller.signal]) : controller.signal;
  const allowed = async () => (await canRecover()) && !combined.aborted && permission === permissionRevision
    && session === apiSessionRevision();
  const promise = recover({ expectedUserId, file, fetcher, signal: combined, allowed, timezone, now });
  recovery = { userId: String(expectedUserId), file, controller, promise };
  try { return await promise; } finally { if (recovery?.promise === promise) recovery = null; }
}

async function recover({ expectedUserId, file, fetcher, signal, allowed, timezone, now }) {
  let saved;
  try { saved = JSON.parse(await fs.readFile(file, 'utf8')); } catch { return { authenticated: false, reason: 'REMEMBERED_ACCOUNT_NOT_FOUND' }; }
  const account = selectRememberedApiAccount([saved], expectedUserId);
  if (!account) return { authenticated: false, reason: 'REMEMBERED_ACCOUNT_MISMATCH' };
  const clientTimezone = timezone || saved.timezone || process.env.TZ || 'Europe/Madrid';
  const metadata = completeApiClientMetadata(saved.clientMetadata, { duid: saved.duid, timezone: clientTimezone, now });
  async function request(url, options, headers = metadata) {
    const response = await requestCrealityJson(url, { method: options.method,
      ...(options.body === undefined ? {} : { body: JSON.parse(options.body) }), headers, signal, fetcher });
    if (!response.ok) throw apiResultError(response);
    return response.result;
  }
  try {
    if (!(await allowed())) return { authenticated: false, reason: 'RECOVERY_CANCELLED' };
    const url = new URL('https://id.creality.com/api/cxy/oauth2/authorize');
    url.search = new URLSearchParams({ lang: 'es-ES', client_id: CLIENT_ID, app_id: 'cxy-gen2', redirect_uri: REDIRECT, platform: '-100', back_url: 'https://www.crealitycloud.com/oauth', response_type: 'code', timestamp: String(Date.now()), uid: crypto.randomUUID() }).toString();
    const authorized = await request(url, { method: 'GET' }, { ...metadata, __cxy_token_: account.token, __cxy_uid_: account.userId });
    if (!authorized?.location || authorized.error) return { authenticated: false, reason: 'MANUAL_LOGIN_REQUIRED' };
    const location = new URL(authorized.location);
    const expected = new URL(REDIRECT);
    const code = location.searchParams.get('code');
    if (location.origin !== expected.origin || location.pathname !== expected.pathname || location.username || location.password || !code) return { authenticated: false, reason: 'OAUTH_RESPONSE_UNRECOGNIZED' };
    const login = await request('https://api.crealitycloud.com/api/cxy/account/v2/oauthLogin', { method: 'POST', body: JSON.stringify({ code, clientId: CLIENT_ID, redirecturi: REDIRECT }) });
    if (!login?.token || String(login.userId || '') !== account.userId || login.isNeedBindPhone === true || login.isNeedBindPhone === 'true') return { authenticated: false, reason: 'OAUTH_ACCOUNT_UNVERIFIED' };
    const headers = { ...metadata, __cxy_token_: login.token, __cxy_uid_: account.userId };
    const profile = await request('https://api.crealitycloud.com/api/cxy/v3/user/getInfo', { method: 'POST', body: '{}' }, headers);
    if (String(profile?.profileUserInfo?.base?.userId || '') !== account.userId) return { authenticated: false, reason: 'OAUTH_ACCOUNT_UNVERIFIED' };
    if (!(await allowed())) return { authenticated: false, reason: 'RECOVERY_CANCELLED' };
    const upgrade = captureQueue.then(async () => {
      if (!(await allowed())) return false;
      const current = JSON.parse(await fs.readFile(file, 'utf8'));
      if (current.userId !== saved.userId || current.token !== saved.token) return false;
      return writeAccount(file, { ...account, duid: metadata.__cxy_duid_, clientMetadata: metadata, timezone: clientTimezone }, allowed);
    });
    captureQueue = upgrade.catch(() => {});
    if (!(await upgrade) || !(await allowed())) return { authenticated: false, reason: 'RECOVERY_CANCELLED' };
    rememberApiSession(headers, account.userId);
    return { attempted: true, authenticated: true, userId: account.userId, channel: 'api' };
  } catch (error) { return { authenticated: false, reason: error.code || 'API_LOGIN_UNAVAILABLE',
    ...(error.diagnostic ? { diagnostic: error.diagnostic } : {}) }; }
}
