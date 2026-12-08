import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import express from 'express';
import { designCleanupRoutes } from '../src/designCleanupRoutes.js';

test('la limpieza real respeta el ajuste persistido y el borrado manual sigue disponible', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'cc-cleanup-storage-'));
  process.env.CCTOOLS_DATA_DIR = dir;
  const storage = await import('../src/storage.js');
  const { removeCompletedDesigns } = await import('../src/scheduler.js');
  const app = express(); app.use(express.json());
  app.use('/cleanup', designCleanupRoutes({ ...storage, removeCompletedDesigns }));
  const server = app.listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  const apply = async body => (await fetch(`http://127.0.0.1:${server.address().port}/cleanup/apply`, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body)
  })).json();
  try {
    const config = await storage.readConfig();
    assert.deepEqual(config.designCleanup, { enabled: true, scope: 'all' });
    config.telegram.enabled = false;
    config.telegram.notifyOnDesignCompleted = false;
    config.crealityFavorites.push({ userId: '123', name: 'Favorito', profileUrl: 'https://www.crealitycloud.com/es/user/123' });
    config.designCleanup = { enabled: false, scope: 'all' };
    await storage.writeConfig(config);
    const completed = { likeCompleted: true, collectionCompleted: true, commentCompleted: true, boostCount: 1, printProfiles: [{ id: 'sin-valorar', myScore: 0 }] };
    await fs.writeFile(path.join(dir, 'designs.json'), JSON.stringify([
      { ...completed, id: 'favorite', title: 'Favorito', ownerUserId: '123', url: 'https://www.crealitycloud.com/es/model-detail/cleanup-favorite' },
      { ...completed, id: 'other', title: 'Otro', ownerUserId: '456', url: 'https://www.crealitycloud.com/es/model-detail/cleanup-other' },
      { ...completed, id: 'manual', title: 'Manual', url: 'https://www.crealitycloud.com/es/model-detail/cleanup-manual' }
    ]));
    assert.equal((await removeCompletedDesigns()).length, 0);
    assert.equal((await apply({})).ok, false);
    assert.equal((await storage.readDesigns()).length, 3);
    assert.ok(await storage.excludeDesign('manual'));
    config.designCleanup = { enabled: true, scope: 'others' };
    await storage.writeConfig(config);
    assert.equal((await storage.readConfig()).designCleanup.scope, 'others');
    const preview = await apply({});
    assert.deepEqual(preview.ids, ['other']);
    assert.equal((await storage.readDesigns()).length, 2);
    config.designCleanup.scope = 'all';
    await storage.writeConfig(config);
    assert.equal((await apply({ confirmedIds: preview.ids })).removed, 1);
    assert.equal((await apply({ confirmedIds: preview.ids })).removed, 0);
    assert.ok((await storage.readExcludedDesigns()).some(item => item.url.endsWith('cleanup-other')));
    assert.deepEqual((await storage.readDesigns()).map(d => d.id), ['favorite']);
    assert.deepEqual((await removeCompletedDesigns()).map(d => d.id), ['favorite']);
    assert.equal((await apply({})).removed, 0);
    assert.deepEqual((await storage.readConfig()).designCleanup, { enabled: true, scope: 'all' });
  } finally {
    await new Promise(resolve => { server.close(resolve); server.closeAllConnections(); });
    await storage.flushStorageWrites();
    await fs.rm(dir, { recursive: true, force: true });
  }
});
