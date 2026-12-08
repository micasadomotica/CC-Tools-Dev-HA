import { apiReadPost } from './apiRead.js';
import { modelSlugFromUrl } from './modelIdentity.js';
import { readApiIncentiveProgress, compareIncentiveProgress } from './incentiveTasks.js';
export const apiExecution = { channel: 'api', label: 'API', fallbackUsed: false };
export function browserFallbackResult(result) {
  const mixed = result.details?.raffle?.channel === 'api';
  const execution = { channel: mixed ? 'mixed' : 'browser', label: mixed ? 'API + Chromium' : 'Chromium (respaldo)', fallbackUsed: true };
  return { ...result, details: { ...result.details, execution } };
}
export const criticalApiError = error => ['SECURITY_CHALLENGE', 'RATE_LIMITED', 'REQUEST_ABORTED', 'SESSION_CHANGED', 'LOGIN_REQUIRED'].includes(error?.code);
export async function apiAccountMatches(userId, post = apiReadPost) {
  if (!userId) return false;
  const response = await post('/api/cxy/v3/user/getInfo', {});
  return response.ok && String(response.result?.profileUserInfo?.base?.userId || '') === String(userId);
}
export function matchesDesign(model, design) {
  const id = String(design.modelGroupId || modelSlugFromUrl(design.url));
  return /^[a-f0-9]{24}$/i.test(id) ? id.toLowerCase() === String(model?.id || '').toLowerCase()
    : Boolean(id && id === String(model?.urlAlias || '').toLowerCase());
}
export function excludedApiDesign(model, excluded = []) {
  const slug = String(model.urlAlias || modelSlugFromUrl(model.url) || model.id || '').toLowerCase();
  return excluded.some(item => matchesDesign(model, item)
    || [item.modelSlug, String(item.modelKey || '').split('::')[0], modelSlugFromUrl(item.url)].filter(Boolean).includes(slug));
}
export async function apiProgress(title, post = apiReadPost) {
  return (await readApiIncentiveProgress([title], { post }))?.[title] || null;
}
export async function apiRewardAfter(title, before, { post = apiReadPost, sleep = ms => new Promise(resolve => setTimeout(resolve, ms)), signal } = {}) {
  let after = null;
  for (const delay of [0, 3000, 5000]) {
    signal?.throwIfAborted();
    if (delay) await sleep(delay);
    after = await apiProgress(title, post);
    if (after?.done > before.done) break;
  }
  return compareIncentiveProgress(before, after);
}
