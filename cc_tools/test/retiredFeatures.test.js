import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { suspendRetiredFeatures } from '../src/retiredFeatures.js';
import { normalizeFinishPrintProfiles } from '../src/finishPrintProfiles.js';
import { buildPrintShuffleBag } from '../src/finishPrintSelection.js';
import { runTaskNow, notifyTaskResult } from '../src/scheduler.js';
import { runRateProfile } from '../src/rateProfileTask.js';
import { shouldCheckPendingRateProfile } from '../src/rateProfileMonitor.js';

const project = { id: '3mf:p', name: 'Caja.3mf', kind: '3mf', projectId: 'p', quantity: 3 };
const gcode = { id: 'g', name: 'Prueba.gcode', quantity: 2, printTime: 100 };
function fixture(mixed = true) {
  const files = mixed ? [project, gcode] : [project];
  const profile = { id: 'printer-1', printerName: 'Taller', cloudFiles: files.map(f => f.name),
    cloudFileRecords: files, shuffleBag: files.map(f => f.name), shuffleBagCursor: 1,
    printMode: 'quantities', dailyLimit: 4, printPlan: ['2026-12-05T10:00:00Z'],
    nextRunAt: '2026-12-05T10:00:00Z', fileUsageCounts: { '3mf:p': 6, g: 2 } };
  return { tasks: { finishPrint: { ...structuredClone(profile), enabled: true,
    activePrinterProfileId: profile.id, printerProfiles: [structuredClone(profile)],
    pendingVerification: { taskId: 'cloud-task', file: project, deviceName: 'device' } },
    rateMake: { enabled: true, nextRunAt: '2026-12-05T10:00:00Z', ratingScore: 4,
      ratingComments: [{ id: 'c', text: 'Bien', usageCount: 5 }],
      skippedProfileIds: ['p0'], pending: { taskId: 'rating-task' } } },
    telegram: { enabled: false, notifyOnRateMake: false, notifyOnRateMakeError: true, notifyOnRateMakeWarning: false } };
}

test('migration archives exact selections, keeps pending jobs and G-code quantities; it is idempotent', () => {
  const config = fixture();
  const before = structuredClone(config);
  suspendRetiredFeatures(config);
  assert.deepEqual(config.retiredFeatures.print3mf, before.tasks.finishPrint);
  assert.deepEqual(config.retiredFeatures.rateMake, before.tasks.rateMake);
  assert.deepEqual(config.tasks.finishPrint.pendingVerification, before.tasks.finishPrint.pendingVerification);
  assert.deepEqual(config.tasks.rateMake.pending, before.tasks.rateMake.pending);
  assert.deepEqual(config.tasks.rateMake.ratingComments, before.tasks.rateMake.ratingComments);
  assert.deepEqual(config.telegram, before.telegram);
  assert.equal(config.tasks.rateMake.enabled, false);
  assert.equal(config.tasks.rateMake.nextRunAt, '');
  assert.equal(config.tasks.finishPrint.enabled, true);
  const [profile] = normalizeFinishPrintProfiles(config.tasks.finishPrint);
  assert.deepEqual(buildPrintShuffleBag(profile), ['Prueba.gcode', 'Prueba.gcode']);
  assert.equal(profile.fileUsageCounts['3mf:p'], 6);
  const migrated = structuredClone(config);
  suspendRetiredFeatures(config);
  assert.deepEqual(config, migrated);
});

test('3MF-only schedules stop and mixed printer schedules keep their valid G-code', () => {
  const config = fixture(false);
  suspendRetiredFeatures(config);
  assert.equal(config.tasks.finishPrint.enabled, false);
  assert.equal(config.tasks.finishPrint.nextRunAt, '');
  assert.deepEqual(config.tasks.finishPrint.printerProfiles[0].printPlan, []);
  const multiple = fixture(false);
  multiple.tasks.finishPrint.printerProfiles.push({ ...fixture().tasks.finishPrint.printerProfiles[0], id: 'gcode-printer' });
  suspendRetiredFeatures(multiple);
  assert.equal(multiple.tasks.finishPrint.enabled, true);
  assert.equal(multiple.tasks.finishPrint.printerProfiles[0].nextRunAt, '');
  assert.deepEqual(multiple.tasks.finishPrint.printerProfiles[1].cloudFileRecords, [gcode]);
});

test('real storage migrates old data and preserves the archive and preferences across writes', async () => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'cc-retired-'));
  const previous = process.env.CCTOOLS_DATA_DIR;
  process.env.CCTOOLS_DATA_DIR = directory;
  try {
    const old = fixture();
    await fs.writeFile(path.join(directory, 'config.json'), JSON.stringify(old));
    const storage = await import(`../src/storage.js?retired=${Date.now()}`);
    const current = await storage.readConfig();
    for (const [key, value] of Object.entries(old.tasks.finishPrint)) assert.deepEqual(current.retiredFeatures.print3mf[key], value);
    assert.deepEqual(current.tasks.finishPrint.cloudFileRecords, [gcode]);
    current.telegram.chatId = 'test-chat';
    current.tasks.rateMake.enabled = true;
    await storage.writeConfig(current);
    const reopened = await storage.readConfig();
    assert.equal(reopened.tasks.rateMake.enabled, false);
    assert.deepEqual(reopened.tasks.rateMake.ratingComments, old.tasks.rateMake.ratingComments);
    for (const filename of ['config.json', 'config.json.bak']) {
      const disk = JSON.parse(await fs.readFile(path.join(directory, filename), 'utf8'));
      for (const [key, value] of Object.entries(old.tasks.finishPrint)) assert.deepEqual(disk.retiredFeatures.print3mf[key], value);
      assert.equal(disk.telegram.notifyOnRateMakeError, true);
      assert.equal(disk.tasks.rateMake.enabled, false);
    }
  } finally {
    if (previous === undefined) delete process.env.CCTOOLS_DATA_DIR;
    else process.env.CCTOOLS_DATA_DIR = previous;
    await fs.rm(directory, { recursive: true, force: true });
  }
});

test('manual, scheduled and monitor rating calls are blocked without network or Telegram', async t => {
  const calls = [];
  t.mock.method(globalThis, 'fetch', async (...args) => { calls.push(args); throw new Error('Unexpected network'); });
  for (const source of ['manual', 'schedule', 'monitor']) {
    await assert.rejects(runTaskNow('rateMake', source), { code: 'RATE_PROFILE_DISABLED' });
  }
  await assert.rejects(runRateProfile(), { code: 'RATE_PROFILE_DISABLED' });
  assert.equal(shouldCheckPendingRateProfile(fixture()), false);
  const config = fixture();
  config.telegram.enabled = true;
  for (const status of ['success', 'failed', 'skipped']) {
    await notifyTaskResult(config, 'rateMake', status, { details: { reason: 'RATE_PROFILE_NO_CANDIDATE' } });
  }
  assert.deepEqual(calls, []);
});
