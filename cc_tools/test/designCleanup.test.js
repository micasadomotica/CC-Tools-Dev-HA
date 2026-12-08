import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { designCleanupRoutes } from '../src/designCleanupRoutes.js';
import { designCleanupPredicate, designCleanupSettings, withDesignCleanupLock } from '../src/designCompletion.js';

const completed = { likeCompleted: true, collectionCompleted: true, commentCompleted: true, boostCount: 1, printProfiles: [] };
const records = () => [
  { ...completed, id: 'favorite', ownerUserId: 'fav' },
  { ...completed, id: 'legacy', favoriteProfileId: 'fav' },
  { ...completed, id: 'other', ownerUserId: 'other' },
  { ...completed, id: 'pending', commentCompleted: false },
  { ...completed, id: 'unchecked', printProfiles: null },
  { ...completed, id: 'profile', printProfiles: [{ id: 'p', myScore: 5 }] }
];

test('borrado automático: todos por defecto, desactivado o sin favoritos; ignora los perfiles con la valoración suspendida', () => {
  const config = { crealityFavorites: [{ userId: 'fav' }] };
  assert.deepEqual(designCleanupSettings(config), { enabled: true, scope: 'all' });
  assert.deepEqual(records().filter(designCleanupPredicate(config)).map(d => d.id), ['favorite', 'legacy', 'other', 'unchecked', 'profile']);
  config.designCleanup = { enabled: false, scope: 'all' };
  assert.equal(records().filter(designCleanupPredicate(config)).length, 0);
  config.designCleanup = { enabled: true, scope: 'others' };
  assert.deepEqual(records().filter(designCleanupPredicate(config)).map(d => d.id), ['other', 'unchecked', 'profile']);
});

test('API: guardar, cancelar sin cambios, confirmar candidatos actuales y ampliar a todos', async t => {
  let config = { crealityFavorites: [{ userId: 'fav' }] }, designs = records();
  const remove = () => withDesignCleanupLock(async () => {
    const removed = designs.filter(designCleanupPredicate(config));
    designs = designs.filter(d => !removed.includes(d));
    return removed;
  });
  const app = express(); app.use(express.json());
  app.use('/cleanup', designCleanupRoutes({
    readConfig: async () => structuredClone(config), writeConfig: async next => { config = next; },
    readDesigns: async () => structuredClone(designs), removeCompletedDesigns: remove
  }));
  const server = app.listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  t.after(() => new Promise(resolve => { server.close(resolve); server.closeAllConnections(); }));
  const put = async body => {
    const response = await fetch(`http://127.0.0.1:${server.address().port}/cleanup`, { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    return { status: response.status, ...await response.json() };
  };
  assert.equal((await put({ enabled: false, scope: 'all' })).ok, true);
  assert.equal((await remove()).length, 0);
  const pending = await put({ enabled: true, scope: 'others' });
  assert.equal(pending.status, 409); assert.equal(pending.count, 3);
  assert.equal(config.designCleanup.enabled, false, 'cancelar la confirmación no cambia el ajuste');
  designs.push({ ...completed, id: 'new' });
  const changed = await put({ enabled: true, scope: 'others', confirmedIds: pending.ids });
  assert.equal(changed.status, 409); assert.equal(changed.count, 4);
  assert.equal((await put({ enabled: true, scope: 'others', confirmedIds: changed.ids })).removed, 4);
  assert.ok(designs.some(d => d.id === 'favorite'));
  const broaden = await put({ enabled: true, scope: 'all' });
  assert.equal(broaden.count, 2);
  assert.equal(config.designCleanup.scope, 'others');
  assert.equal((await put({ enabled: true, scope: 'all', confirmedIds: broaden.ids })).removed, 2);
  assert.deepEqual(designs.map(d => d.id), ['pending']);
  assert.equal((await put({ enabled: 'false', scope: 'all' })).status, 400);
  assert.equal((await put({ enabled: true, scope: 'invalid' })).status, 400);
});
