import { readConfig } from './storage.js';
import { apiPost, apiSessionUserId, clearApiSession, rememberApiSession } from './apiSession.js';
import { captureRememberedApiAccount, recoverApiSession } from './apiSessionRecovery.js';

const profilePath = '/api/cxy/v3/user/getInfo';
export const securitySessionPaused = config => config.automationHealth?.state === 'paused'
  && /SECURITY_CHALLENGE|CAPTCHA/.test(config.automationHealth.reasonCode || '');

// Used only while the shared browser is idle. A successful API profile must not
// release a security pause belonging to a browser page that is still challenged.
export async function tryApiSession({ expectedUserId = '', requireAutoLogin = false,
  loadConfig = readConfig, post = apiPost, recover = recoverApiSession, signal } = {}) {
  const config = await loadConfig();
  const configuredId = String(config.crealityProfile?.userId || '');
  const userId = expectedUserId || configuredId;
  if (requireAutoLogin && config.crealitySession?.autoLoginEnabled !== true) {
    return { authenticated: false, reason: 'AUTO_LOGIN_DISABLED' };
  }
  if (securitySessionPaused(config)) return { authenticated: false, reason: 'BROWSER_VERIFICATION_REQUIRED', expectedUserId: userId };
  if (!userId || (configuredId && configuredId !== userId)) {
    clearApiSession();
    return { authenticated: false, reason: 'ACCOUNT_UNVERIFIED', expectedUserId: userId };
  }
  if (apiSessionUserId() && apiSessionUserId() !== userId) clearApiSession();
  const result = await post(profilePath, {}, { signal });
  const allowed = async () => {
    const current = await loadConfig();
    return current.crealitySession?.autoLoginEnabled === true && !securitySessionPaused(current)
      && String(current.crealityProfile?.userId || '') === configuredId;
  };
  if (!result.ok) {
    if (requireAutoLogin && !(await allowed())) return { authenticated: false, reason: 'RECOVERY_CANCELLED' };
    if (['NO_SESSION', 'LOGIN_REQUIRED'].includes(result.reason) && config.crealitySession?.autoLoginEnabled === true) {
      const restored = await recover({ enabled: true, expectedUserId: userId, signal, timezone: config.timezone, canRecover: allowed });
      return { ...restored, expectedUserId: userId };
    }
    return { ...result, authenticated: false, expectedUserId: userId };
  }
  const actual = String(result.result?.profileUserInfo?.base?.userId || '');
  const latest = await loadConfig();
  if (actual !== userId || String(latest.crealityProfile?.userId || '') !== configuredId) {
    clearApiSession();
    return { authenticated: false, reason: 'ACCOUNT_UNVERIFIED', expectedUserId: userId };
  }
  if (securitySessionPaused(latest)) return { authenticated: false, reason: 'BROWSER_VERIFICATION_REQUIRED', expectedUserId: userId };
  if (requireAutoLogin && latest.crealitySession?.autoLoginEnabled !== true) return { authenticated: false, reason: 'AUTO_LOGIN_DISABLED' };
  return { authenticated: true, userId, channel: 'api', expectedUserId: userId };
}

export async function captureBrowserApiSession(context, response, payload, { loadConfig = readConfig,
  captureAccount = captureRememberedApiAccount } = {}) {
  let url;
  try { url = new URL(response.url()); } catch { return false; }
  if (url.protocol !== 'https:' || !['www.crealitycloud.com', 'api.crealitycloud.com'].includes(url.hostname)
    || url.port || url.username || url.password || url.pathname !== profilePath) return false;
  const userId = String(payload?.result?.profileUserInfo?.base?.userId || '');
  if (payload?.code !== 0 || !userId) return false;
  const headers = await response.request().allHeaders();
  const config = await loadConfig();
  if (config.crealityProfile?.userId && String(config.crealityProfile.userId) !== userId) {
    clearApiSession();
    return false;
  }
  if (!rememberApiSession(headers, userId)) return false;
  if (config.crealitySession?.autoLoginEnabled !== true) {
    await captureAccount(null, false);
    return true;
  }
  let timer;
  try {
    const state = await Promise.race([context.storageState(), new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error('Account snapshot timed out')), 3000);
    })]);
    const latest = await loadConfig();
    const sameAccount = !latest.crealityProfile?.userId || String(latest.crealityProfile.userId) === userId;
    await captureAccount(state, latest.crealitySession?.autoLoginEnabled === true && sameAccount, userId, undefined, async () => {
      const current = await loadConfig();
      return current.crealitySession?.autoLoginEnabled === true
        && (!current.crealityProfile?.userId || String(current.crealityProfile.userId) === userId);
    }, { requestHeaders: headers, timezone: latest.timezone });
  } finally { clearTimeout(timer); }
  return true;
}
