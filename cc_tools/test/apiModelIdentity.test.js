import test from 'node:test';
import assert from 'node:assert/strict';
import { createApiModelIdentityResolver } from '../src/apiModelIdentity.js';

const id = 'a'.repeat(24), otherId = 'b'.repeat(24);
const design = () => ({ id: 'local-uuid', modelGroupId: '', title: 'PIR', url: 'https://www.crealitycloud.com/es/model-detail/pir-support?profileId=unrelated' });
const model = { id, urlAlias: 'pir-support', userInfo: { userId: '456' } };

test('resolves old URL-only designs from paginated history and persists their real ID once', async () => {
  const calls = [], saved = [];
  const target = design();
  const resolve = createApiModelIdentityResolver({ post: async (endpoint, body) => {
    calls.push({ endpoint, body });
    return { ok: true, result: { count: 101, list: body.page === 1
      ? Array.from({ length: 100 }, () => ({ id: otherId, urlAlias: 'other', userId: '456' }))
      : [{ model }] } };
  }, persistIdentity: async (...args) => saved.push(args) });
  assert.deepEqual(await resolve(target), { id });
  assert.equal(target.modelGroupId, id);
  assert.equal(target.ownerUserId, '456');
  assert.deepEqual(saved, [['local-uuid', { modelGroupId: id, ownerUserId: '456' }]]);
  await resolve(target);
  assert.equal(calls.length, 2);
  assert.equal(saved.length, 1);
});

test('uses valid stored IDs and IDs in URLs without scanning or using local UUIDs/profileId', async () => {
  let calls = 0;
  const resolve = createApiModelIdentityResolver({ post: async () => { calls++; return { ok: true, result: { list: [] } }; } });
  assert.equal((await resolve({ ...design(), modelGroupId: id })).id, id);
  assert.equal((await resolve({ ...design(), url: `https://www.crealitycloud.com/model-detail/${id}` })).id, id);
  assert.equal(calls, 0);
  assert.equal((await resolve(design())).id, '');
  assert.equal(calls, 1);
});

test('does not resolve ambiguous aliases, mismatched owners or incomplete API history', async () => {
  for (const [response, target] of [
    [{ ok: true, result: { list: [model, { ...model, id: otherId }] } }, design()],
    [{ ok: true, result: { list: [model] } }, { ...design(), ownerUserId: '789' }],
    [{ ok: false, code: 1, reason: 'API_ERROR' }, design()]
  ]) {
    let saved = false;
    const resolve = createApiModelIdentityResolver({ post: async () => response, persistIdentity: async () => { saved = true; } });
    assert.equal((await resolve(target)).id, '');
    assert.equal(saved, false);
  }
});

test('history limits and session errors do not yield an invented identifier', async () => {
  const resolve = createApiModelIdentityResolver({ maxPages: 1, post: async () => ({ ok: true, result: {
    count: 200, list: Array.from({ length: 100 }, () => model)
  } }) });
  assert.equal((await resolve(design())).diagnostic.reason, 'MODEL_IDENTITY_SCAN_LIMIT');
  const expired = createApiModelIdentityResolver({ post: async () => ({ ok: false, reason: 'LOGIN_REQUIRED' }) });
  await assert.rejects(expired(design()), { code: 'LOGIN_REQUIRED' });
});
