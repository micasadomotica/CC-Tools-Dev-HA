import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

test('la limpieza real respeta el ajuste persistido y el borrado manual sigue disponible', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'cc-cleanup-storage-'));
  process.env.CCTOOLS_DATA_DIR = dir;
  const storage = await import('../src/storage.js');
  const { removeCompletedDesigns } = await import('../src/scheduler.js');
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
    assert.equal((await storage.readDesigns()).length, 3);
    assert.ok(await storage.excludeDesign('manual'));
    config.designCleanup = { enabled: true, scope: 'others' };
    await storage.writeConfig(config);
    assert.equal((await storage.readConfig()).designCleanup.scope, 'others');
    assert.deepEqual((await removeCompletedDesigns()).map(d => d.id), ['other']);
    assert.deepEqual((await storage.readDesigns()).map(d => d.id), ['favorite']);
    config.designCleanup.scope = 'all';
    await storage.writeConfig(config);
    assert.deepEqual((await removeCompletedDesigns()).map(d => d.id), ['favorite']);
  } finally {
    await storage.flushStorageWrites();
    await fs.rm(dir, { recursive: true, force: true });
  }
});
