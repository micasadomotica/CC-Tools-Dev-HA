import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { MAKENOW_TOOLS } from '../src/makeNowProjects.js';
import { inspectApiMakeNowTool, listApiMakeNowProjects, createApiMakeNowProject, makeNowDraft,
  validateMakeNowUploadPolicy, uploadMakeNowDocument } from '../src/apiMakeNow.js';
import { pendingDesignIntent, reserveDesignIntent, completeDesignIntent } from '../src/apiDesignIntents.js';

const tool = MAKENOW_TOOLS.find(tool => tool.id === '10');
const policy = { Host: 'https://creality-model.oss-us-east-1.aliyuncs.com/', OSSAccessKeyId: 'key', Signature: 'signature', Policy: 'policy', Key: 'document.json', Callback: 'callback' };
const ok = result => ({ ok: true, result });
async function harness(overrides = {}) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'makenow-api-'));
  const calls = [], updates = [];
  let reservations = 0, uploaded = false, submitted;
  const dependencies = {
    pending: (user, action) => pendingDesignIntent(user, action, dir),
    reserve: (user, action, id) => reserveDesignIntent(user, action, id, dir), complete: completeDesignIntent,
    post: async (url, body, options) => {
      calls.push(url); assert.equal(options.expectedUserId, '42');
      if (url.endsWith('listWidgetProject')) return ok({ list: [{ id: 'existing', widgetType: 10, title: 'SnapForm Project' }] });
      if (url.endsWith('getInfo')) return ok({ profileUserInfo: { base: { userId: '42' } } });
      if (url.endsWith('createProject')) { submitted = body; return ok({ id: 'new-id', uploadPolicy: policy }); }
      if (url.endsWith('widgetProjectDetail')) { assert.equal(uploaded, true); return ok({ id: 'new-id', widgetType: 10, title: submitted.title }); }
      assert.fail(url);
    },
    upload: async (receivedPolicy, content) => { assert.deepEqual(receivedPolicy, policy); assert.equal(JSON.parse(content).type, 'KeyChainMaker'); uploaded = true; },
    ...overrides
  };
  const options = { expectedUserId: '42', reserveAttempt: async () => { reservations++; return { attemptId: 'a' }; },
    updateAttempt: async (_attempt, patch) => updates.push(patch), record: () => {} };
  return { options, dependencies, calls, updates, get reservations() { return reservations; },
    run: () => createApiMakeNowProject(tool, options, dependencies), pending: () => dependencies.pending('42', 'makenow'),
    close: () => fs.rm(dir, { recursive: true, force: true }) };
}

test('crea y sube un proyecto vacío, verifica su identidad y conserva un solo intento', async () => {
  const h = await harness();
  try {
    const result = await h.run();
    assert.equal(result.projectId, 'new-id'); assert.equal(result.channel, 'api');
    assert.equal(h.reservations, 1); assert.equal(await h.pending(), null);
    assert.ok(h.updates.some(update => update.status === 'upload_pending'));
    assert.equal(h.updates.at(-1).status, 'created');
    assert.equal(h.calls.filter(url => url.endsWith('createProject')).length, 1);
    assert.ok(h.calls.every(url => !/delete|completeDoubleTask|\/ai\//.test(url)));
  } finally { await h.close(); }
});

for (const stage of ['create', 'upload', 'verify', 'journal']) {
  test(`fallo en ${stage}: conserva la reserva y bloquea reintentos incluso con otra herramienta`, async () => {
    const h = await harness();
    const post = h.dependencies.post;
    if (stage === 'upload') h.dependencies.upload = async () => { throw new Error('upload failed'); };
    else if (stage === 'journal') h.options.updateAttempt = async (_a, patch) => { if (patch.status === 'upload_pending') throw new Error('write failed'); };
    else h.dependencies.post = async (url, ...args) => url.endsWith(stage === 'create' ? 'createProject' : 'widgetProjectDetail') ? { ok: false, reason: 'NETWORK_ERROR', uncertain: true } : post(url, ...args);
    try {
      await assert.rejects(h.run()); assert.ok(await h.pending());
      await assert.rejects(createApiMakeNowProject(MAKENOW_TOOLS[0], h.options, h.dependencies), { code: 'MAKENOW_PENDING_PROJECT' });
      assert.equal(h.reservations, 1);
    } finally { await h.close(); }
  });
}

test('sin sesión o con cuenta no verificable devuelve respaldo antes de reservar', async () => {
  for (const reason of ['NO_SESSION', 'ACCOUNT_UNVERIFIED']) {
    const h = await harness({ post: async () => ({ ok: false, reason }) });
    try { assert.equal(await h.run(), null); assert.equal(h.reservations, 0); } finally { await h.close(); }
  }
});

test('un rechazo explícito libera la reserva, pero no cambia al navegador tras el envío', async () => {
  const h = await harness(), post = h.dependencies.post;
  h.dependencies.post = async (url, ...args) => url.endsWith('createProject') ? { ok: false, reason: 'API_ERROR', code: 9 } : post(url, ...args);
  try { await assert.rejects(h.run(), { code: 'API_ERROR' }); assert.equal(await h.pending(), null); assert.equal(h.updates.at(-1).status, 'rejected'); }
  finally { await h.close(); }
});

test('Cloudflare y cancelación no se convierten en respaldo ni consumen una reserva', async () => {
  for (const code of ['SECURITY_CHALLENGE', 'RATE_LIMITED', 'REQUEST_ABORTED', 'SESSION_CHANGED']) {
    const h = await harness({ post: async () => { throw Object.assign(new Error(code), { code }); } });
    try { await assert.rejects(h.run(), { code }); assert.equal(h.reservations, 0); } finally { await h.close(); }
  }
});

test('no confunde páginas incompletas, duplicadas o de otra herramienta con un cupo libre', async () => {
  for (const result of [{}, { list: [{ id: 'a', widgetType: 17 }] }, { list: [{ id: 'a', userId: '84' }] },
    { list: [{ id: 'a' }, { id: 'a' }] }, { list: [], total: 3 }]) {
    assert.equal(await inspectApiMakeNowTool(tool, { expectedUserId: '42' }, { post: async () => ok(result) }), null);
  }
  let count = 0;
  const state = await inspectApiMakeNowTool(tool, { expectedUserId: '42' }, { post: async () => ok({ list: count++ ? [] : Array.from({ length: 50 }, (_, i) => ({ id: `p${i}` })) }) });
  assert.equal(count, 2); assert.equal(state.used, 50); assert.equal(state.status, 'full');
  assert.equal(await listApiMakeNowProjects({ id: '18' }, { expectedUserId: '42' }, { post: () => assert.fail() }), null);
});

test('cada herramienta conserva su formato y límites: el documento enviado coincide con su MD5', () => {
  const types = { 17: 'LampshadeGenerator', 13: 'EasyCard', 19: 'ClickerStudio', 14: 'EggHinge', 1001: 'CubeMe', 10: 'KeyChainMaker', 12: 'EasyCard', 8: 'SignMaker' };
  for (const tool of MAKENOW_TOOLS) {
    const draft = makeNowDraft(tool, [], 'document-uuid');
    assert.equal(JSON.parse(draft.content).type, types[tool.id]); assert.equal(JSON.parse(draft.content).id, 'document-uuid');
    assert.equal(draft.body.md5, crypto.createHash('md5').update(draft.content).digest('hex'));
  }
});

test('sube solo JSON al bucket autorizado, sin credenciales de sesión ni redirecciones', async () => {
  assert.equal(validateMakeNowUploadPolicy(policy), true);
  for (const Host of ['http://creality-model.oss-us-east-1.aliyuncs.com/', 'https://evil.test/', 'https://creality-model.oss-us-east-1.aliyuncs.com.evil.test/', 'https://user@creality-model.oss-us-east-1.aliyuncs.com/', 'https://127.0.0.1/']) {
    assert.equal(validateMakeNowUploadPolicy({ ...policy, Host }), false);
  }
  await uploadMakeNowDocument(policy, '{"id":"draft"}', {}, { fetch: async (url, options) => {
    assert.equal(url, policy.Host); assert.equal(options.redirect, 'error'); assert.equal(options.headers, undefined);
    assert.equal(await options.body.get('File').text(), '{"id":"draft"}'); return new Response('', { status: 200 });
  } });
  await assert.rejects(uploadMakeNowDocument(policy, '{}', {}, { fetch: async () => new Response('', { status: 500 }) }), { code: 'MAKENOW_UPLOAD_UNCERTAIN' });
});
