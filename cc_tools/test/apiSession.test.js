import test from 'node:test';
import assert from 'node:assert/strict';
import { apiGet, apiPost, rememberApiSession, clearApiSession, apiSessionUserId } from '../src/apiSession.js';
import { requestCrealityJson } from '../src/apiTransport.js';

const login = (user = '123') => rememberApiSession({ __CXY_TOKEN_: 'TEST_TOKEN', __CXY_UID_: user,
  Cookie: 'PRIVATE_COOKIE', Authorization: 'PRIVATE_AUTH', arbitrary: 'discard' });
const json = (payload, status = 200, headers = {}) => new Response(JSON.stringify(payload), {
  status, headers: { 'content-type': 'application/json', ...headers }
});

test.afterEach(() => clearApiSession());

test('no session, strict destination, allowlisted headers and distinct request IDs', async () => {
  clearApiSession();
  assert.equal((await apiPost('/api/read')).reason, 'NO_SESSION');
  login();
  const ids = new Set();
  const fetcher = async (url, options) => {
    assert.equal(url.origin, 'https://api.crealitycloud.com');
    assert.equal(options.headers.__cxy_token_, 'TEST_TOKEN');
    for (const key of ['Cookie', 'Authorization', 'arbitrary']) assert.equal(options.headers[key], undefined);
    assert.equal(options.redirect, 'error');
    ids.add(options.headers.__cxy_requestid_);
    return json({ code: 0, result: { value: 1 } });
  };
  for (const path of ['https://evil.test/api/x', '//evil.test/api/x', '/api/../../outside', '/api/\\evil']) {
    assert.equal((await apiPost(path, {}, { fetcher })).reason, 'INVALID_ENDPOINT');
  }
  assert.equal((await apiPost('/api/read', {}, { fetcher })).ok, true);
  assert.equal((await apiGet('/api/read', { a: 1 }, { fetcher })).ok, true);
  assert.equal(ids.size, 2);
});

for (const status of [200, 403, 429]) {
  test(`Cloudflare HTTP ${status} precedes login/rate-limit and retains session`, async () => {
    login();
    const result = await apiPost('/api/read?code=PRIVATE_QUERY', {}, { fetcher: async () =>
      new Response('<html>PRIVATE_HTML_TOKEN</html>', { status,
        headers: { 'cf-mitigated': 'challenge', 'cf-ray': 'fixture-ray', 'content-type': 'text/html' } }) });
    assert.equal(result.reason, 'SECURITY_CHALLENGE');
    assert.equal(result.diagnostic.challengeProvider, 'cloudflare');
    assert.equal(result.diagnostic.headers['cf-ray'], 'fixture-ray');
    assert.equal(apiSessionUserId(), '123');
    assert.doesNotMatch(JSON.stringify(result), /PRIVATE_|TEST_TOKEN/);
  });
}

test('HTML challenge without the mitigation header and DataDome remain security incidents', async () => {
  login();
  const html = await apiPost('/api/read', {}, { fetcher: async () => new Response('<html>cf-chl PRIVATE_TOKEN</html>', { headers: { 'content-type': 'text/html' } }) });
  assert.equal(html.reason, 'SECURITY_CHALLENGE');
  const datadome = await apiPost('/api/read', {}, { fetcher: async () => json({ code: 4 }, 403, { 'x-dd-b': '1' }) });
  assert.equal(datadome.diagnostic.challengeProvider, 'datadome');
});

test('rate limit, forbidden, malformed and server errors do not invalidate authentication', async () => {
  login();
  for (const [status, reason] of [[429, 'RATE_LIMITED'], [403, 'HTTP_ERROR'], [503, 'HTTP_ERROR']]) {
    const result = await apiPost('/api/read', {}, { fetcher: async () => json({ code: 4 }, status, { 'retry-after': '60' }) });
    assert.equal(result.reason, reason);
    assert.equal(apiSessionUserId(), '123');
  }
  assert.equal((await apiPost('/api/read', {}, { fetcher: async () => new Response('not json') })).reason, 'INVALID_RESPONSE');
  assert.equal((await apiPost('/api/read', {}, { fetcher: async () => json({ code: 12, msg: 'PRIVATE_MESSAGE' }) })).reason, 'API_ERROR');
  assert.equal(apiSessionUserId(), '123');
});

test('Chromium puede volver a confirmar la misma sesión durante una consulta', async () => {
  login();
  const result = await apiPost('/api/read', {}, { fetcher: async () => {
    login();
    return json({ code: 0, result: { valid: true } });
  } });
  assert.equal(result.ok, true);
  const rotated = await apiPost('/api/read', {}, { fetcher: async () => {
    rememberApiSession({ __cxy_uid_: '123', __cxy_token_: 'new' });
    return json({ code: 0, result: {} });
  } });
  assert.equal(rotated.reason, 'SESSION_CHANGED');
});

test('expired tokens are cleared, but a stale response cannot invalidate a newer session', async () => {
  login();
  assert.equal((await apiPost('/api/read', {}, { fetcher: async () => json({ code: 4 }) })).reason, 'LOGIN_REQUIRED');
  assert.equal(apiSessionUserId(), '');
  login();
  const result = await apiPost('/api/read', {}, { fetcher: async () => { login('456'); return json({ code: 4 }); } });
  assert.equal(result.reason, 'SESSION_CHANGED');
  assert.equal(apiSessionUserId(), '456');
});

test('mutations are sent once; cancellation and timeout are distinct and diagnostics omit errors', async () => {
  login();
  let requests = 0;
  const failed = await apiPost('/api/mutation', {}, { fetcher: async () => { requests++; throw new Error('PRIVATE_TOKEN'); } });
  assert.equal(requests, 1);
  assert.equal(failed.reason, 'NETWORK_ERROR');
  assert.equal(failed.uncertain, true);
  assert.doesNotMatch(JSON.stringify(failed), /PRIVATE_TOKEN/);
  const controller = new AbortController(); controller.abort();
  assert.equal((await apiPost('/api/mutation', {}, { signal: controller.signal, fetcher: async () => { requests++; } })).reason, 'REQUEST_ABORTED');
  assert.equal(requests, 1);
  const keepAlive = setTimeout(() => {}, 1000);
  try {
    const timed = await apiPost('/api/mutation', {}, { timeoutMs: 5,
      fetcher: async (_url, { signal }) => new Promise((_, reject) => signal.addEventListener('abort', () => reject(signal.reason), { once: true })) });
    assert.equal(timed.reason, 'API_TIMEOUT');
    assert.equal(timed.uncertain, true);
  } finally { clearTimeout(keepAlive); }
  assert.equal((await requestCrealityJson('http://id.creality.com/api/x')).reason, 'INVALID_ENDPOINT');
});
