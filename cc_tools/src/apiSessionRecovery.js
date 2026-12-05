import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { rememberApiSession, apiSessionRevision } from './apiSession.js';
import { requestCrealityJson, apiResultError } from './apiTransport.js';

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
export async function captureRememberedApiAccount(state, enabled, expectedUserId = '', file = authPath(), canCapture = async () => true) {
  if (!enabled) { permissionRevision++; recovery?.controller.abort(); }
  const permission = permissionRevision;
  const operation = captureQueue.then(() => captureAccount(state, enabled, expectedUserId, file,
    async () => (await canCapture()) && permission === permissionRevision));
  captureQueue = operation.catch(() => {});
  return operation;
}

async function captureAccount(state, enabled, expectedUserId, file, canCapture) {
  if (!enabled) { await fs.rm(file, { force: true }); return false; }
  if (!(await canCapture())) return false;
  const identity = state?.origins?.find((item) => item.origin === 'https://id.creality.com');
  const stored = identity?.localStorage?.find((item) => item.name === 'id-application-user')?.value;
  let accounts;
  try { accounts = JSON.parse(stored || 'null'); } catch { accounts = null; }
  const account = selectRememberedApiAccount(accounts, expectedUserId);
  if (!account) { await fs.rm(file, { force: true }); return false; }
  const uuidCookie = state?.cookies?.find((item) => item.name === 'id-uuid' && ['id.creality.com', '.creality.com'].includes(item.domain));
  await fs.mkdir(path.dirname(file), { recursive: true, mode: 0o700 });
  const temporary = `${file}.${crypto.randomUUID()}.tmp`;
  try {
    await fs.writeFile(temporary, JSON.stringify({ ...account, duid: uuidCookie?.value || crypto.randomUUID() }), { mode: 0o600, flag: 'wx' });
    if (!(await canCapture())) return false;
    await fs.rename(temporary, file);
  } finally { await fs.rm(temporary, { force: true }).catch(() => {}); }
  return true;
}

export async function recoverApiSession({ enabled, expectedUserId = '', file = authPath(), fetcher = globalThis.fetch, signal, canRecover = async () => true } = {}) {
  if (enabled !== true) return { authenticated: false, reason: 'AUTO_LOGIN_DISABLED' };
  // Recovery is shared only for the same account; never return another account's result.
  if (recovery) return recovery.userId === String(expectedUserId) && recovery.file === file ? recovery.promise : { authenticated: false, reason: 'LOGIN_IN_PROGRESS' };
  const controller = new AbortController();
  const permission = permissionRevision, session = apiSessionRevision();
  const combined = signal ? AbortSignal.any([signal, controller.signal]) : controller.signal;
  const allowed = async () => (await canRecover()) && !combined.aborted && permission === permissionRevision
    && session === apiSessionRevision();
  const promise = recover({ expectedUserId, file, fetcher, signal: combined, allowed });
  recovery = { userId: String(expectedUserId), file, controller, promise };
  try { return await promise; } finally { if (recovery?.promise === promise) recovery = null; }
}

async function recover({ expectedUserId, file, fetcher, signal, allowed }) {
  let saved;
  try { saved = JSON.parse(await fs.readFile(file, 'utf8')); } catch { return { authenticated: false, reason: 'REMEMBERED_ACCOUNT_NOT_FOUND' }; }
  const account = selectRememberedApiAccount([saved], expectedUserId);
  if (!account) return { authenticated: false, reason: 'REMEMBERED_ACCOUNT_MISMATCH' };
  const metadata = { __cxy_app_id_: 'cxy-gen2', __cxy_app_ver_: '0.0.1', __cxy_platform_: '2', __cxy_duid_: saved.duid || crypto.randomUUID(), __cxy_os_lang_: '7' };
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
    rememberApiSession(headers, account.userId);
    return { attempted: true, authenticated: true, userId: account.userId, channel: 'api' };
  } catch (error) { return { authenticated: false, reason: error.code || 'API_LOGIN_UNAVAILABLE',
    ...(error.diagnostic ? { diagnostic: error.diagnostic } : {}) }; }
}
