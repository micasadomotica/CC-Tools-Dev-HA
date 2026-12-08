import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';

// A separate, empty data directory and a frozen clock keep every print in the future.
// No browser, Cloud account, printer or notification service is used.
test('the real server reprograms from account rewards, preserving G-code despite eight previous errors', { timeout: 30000 }, async () => {
  const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'cctools-print-api-'));
  const socket = net.createServer();
  socket.listen(0, '127.0.0.1');
  await once(socket, 'listening');
  const port = socket.address().port;
  await new Promise(resolve => socket.close(resolve));
  const baseUrl = `http://127.0.0.1:${port}`;
  const bootstrap = `
    const RealDate = Date;
    globalThis.Date = class extends RealDate {
      constructor(...args) { super(...(args.length ? args : ['2026-10-09T06:45:00Z'])); }
      static now() { return new RealDate('2026-10-09T06:45:00Z').getTime(); }
    };
    const { readConfig, writeConfig, appendRun } = await import('./src/storage.js');
    const config = await readConfig();
    config.setup.assistantCompleted = false;
    config.dailyProgress = { tasks: { finishPrint: { found: true, done: 2, valid: 10,
      checkedAt: new Date().toISOString() } } };
    for (const task of Object.values(config.tasks)) task.enabled = false;
    await writeConfig(config);
    for (let index = 0; index < 2; index++) await appendRun({ taskId: 'finishPrint', source: 'manual',
      status: 'success', finishedAt: '2026-10-09T06:00:00Z', details: { printId: 'manual-' + index,
      manualSelection: true, printerName: 'HAb - Ender-3' } });
    for (let index = 0; index < 8; index++) await appendRun({ taskId: 'finishPrint', source: 'schedule',
      status: 'error', finishedAt: '2026-10-09T06:20:00Z', details: {
        failures: [{ error: 'Selecciona y guarda al menos un archivo G-code.' }]
      } });
    await import('./src/server.js');
  `;
  let server, logs = '';
  try {
    server = spawn(process.execPath, ['--input-type=module', '--eval', bootstrap], {
      cwd: fileURLToPath(new URL('..', import.meta.url)), windowsHide: true,
      env: { ...process.env, TZ: 'Europe/Madrid', CCTOOLS_HOST: '127.0.0.1',
        CCTOOLS_PORT: String(port), CCTOOLS_DATA_DIR: dataDir }, stdio: ['ignore', 'pipe', 'pipe']
    });
    server.stdout.on('data', data => { logs += data; });
    server.stderr.on('data', data => { logs += data; });
    let ready = false;
    for (let attempt = 0; attempt < 100; attempt++) {
      ready = await fetch(baseUrl + '/api/status').then(r => r.ok).catch(() => false);
      if (ready || server.exitCode !== null) break;
      await new Promise(resolve => setTimeout(resolve, 100));
    }
    assert.ok(ready, logs);
    // Retired entry points remain blocked even for clients using the old UI.
    const retiredDiscovery = await fetch(baseUrl + '/api/tasks/finish-print/discover-3mf', { method: 'POST' });
    assert.equal(retiredDiscovery.status, 410);
    assert.equal((await retiredDiscovery.json()).error, 'FINISH_PRINT_3MF_DISABLED');
    const retiredRating = await fetch(baseUrl + '/api/tasks/ratemake/run', { method: 'POST' });
    assert.equal(retiredRating.status, 409);
    assert.equal((await retiredRating.json()).error, 'RATE_PROFILE_DISABLED');
    for (const [endpoint, method] of [['pending', 'GET'], ['check', 'POST']]) {
      const result = await fetch(baseUrl + '/api/designs/print-profiles/' + endpoint, { method });
      assert.equal(result.status, 409);
      assert.equal((await result.json()).error, 'RATE_PROFILE_DISABLED');
    }
    const list = await fetch(baseUrl + '/api/designs?profile=mine&boost=yes').then(r => r.json());
    assert.equal(list.printProfilesEnabled, false);
    assert.equal(list.filters.profile, 'all');
    assert.equal(list.filters.boost, 'yes');
    const beforeRating = await fetch(baseUrl + '/api/status').then(r => r.json());
    const ratingChange = await fetch(baseUrl + '/api/config', { method: 'PATCH',
      headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({
        rateMake: { enabled: true, ratingComments: [{ id: 'injected', text: 'Replace saved comments' }] },
        telegram: { ...beforeRating.config.telegram, notifyOnRateMake: false,
          notifyOnRateMakeError: false, notifyOnRateMakeWarning: false }
      }) }).then(r => r.json());
    assert.equal(ratingChange.config.tasks.rateMake.enabled, false);
    assert.deepEqual(ratingChange.config.tasks.rateMake.ratingComments, beforeRating.config.tasks.rateMake.ratingComments);
    for (const key of ['notifyOnRateMake', 'notifyOnRateMakeError', 'notifyOnRateMakeWarning']) {
      assert.equal(ratingChange.config.telegram[key], beforeRating.config.telegram[key]);
    }
    const response = await fetch(baseUrl + '/api/config', { method: 'PATCH',
      headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ finishPrint: {
        enabled: true, printerProfiles: [{ id: 'hab', printerName: 'HAb - Ender-3', printerDeviceName: 'test-device',
          printerInterName: 'Ender-3', printerDeviceType: 5, windowStart: '22:00', windowEnd: '23:59',
          dailyLimit: 3, minIntervalMinutes: 10, printMode: 'random', cloudFiles: ['CCTools_Dev_v2.gcode'],
          cloudFileRecords: [{ id: 'test-gcode', name: 'CCTools_Dev_v2.gcode', printTime: 0 }] }]
      } }) });
    const saved = await response.json();
    assert.equal(response.status, 200, JSON.stringify(saved));
    assert.equal(saved.config.tasks.finishPrint.printPlan.length, 1);
    assert.equal(saved.finishPrintRemaining, 1);
    assert.ok(saved.nextExecutions.finishPrint);
    const status = await fetch(baseUrl + '/api/status').then(r => r.json());
    assert.equal(status.dailyCounters.finishPrint, 2);
    assert.equal(status.dailyLimits.finishPrint, 10);
    assert.equal(status.config.tasks.finishPrint.printPlan.length, 1);
    assert.equal(status.nextExecutions.finishPrint, saved.nextExecutions.finishPrint);
    const preview = await fetch(baseUrl + '/api/schedule/preview').then(r => r.json());
    const pending = preview.items.filter(item => item.taskId === 'finishPrint' && item.status === 'pending');
    assert.equal(pending.length, 1, JSON.stringify(preview));
    assert.equal(pending[0].runAt, status.nextExecutions.finishPrint);
    for (const slot of pending) assert.ok(slot.runAt >= '2026-10-09T20:00:00.000Z' && slot.runAt < '2026-10-09T21:59:00.000Z');
    const disk = JSON.parse(await fs.readFile(path.join(dataDir, 'config.json'), 'utf8'));
    assert.equal(disk.tasks.finishPrint.printerProfiles[0].printPlan.length, 1);
    // Reaching the target empties today's plan; increasing it must regenerate it.
    for (const [target, expected] of [[2, 0], [4, 2], [3, 1]]) {
      const profile = { ...disk.tasks.finishPrint.printerProfiles[0], dailyLimit: target };
      const changed = await fetch(baseUrl + '/api/config', { method: 'PATCH',
        headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ finishPrint: {
          enabled: true, printerProfiles: [profile]
        } }) }).then(r => r.json());
      assert.equal(changed.config.tasks.finishPrint.totalDailyLimit, target);
      assert.equal(changed.config.tasks.finishPrint.printPlan.length, expected);
      assert.equal(changed.finishPrintRemaining, expected);
      assert.equal(Boolean(changed.nextExecutions.finishPrint), expected > 0);
      const agenda = await fetch(baseUrl + '/api/schedule/preview').then(r => r.json());
      assert.equal(agenda.items.filter(item => item.taskId === 'finishPrint' && item.status === 'pending').length, expected);
    }

    const restored = { ...disk.tasks.finishPrint.printerProfiles[0], dailyLimit: 10, windowStart: '09:00' };
    const reprogrammed = await fetch(baseUrl + '/api/config', { method: 'PATCH',
      headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ finishPrint: {
        enabled: true, printerProfiles: [restored]
      } }) }).then(r => r.json());
    assert.equal(reprogrammed.config.tasks.finishPrint.printPlan.length, 8);
    assert.equal(reprogrammed.finishPrintRemaining, 8);
    assert.deepEqual(reprogrammed.config.tasks.finishPrint.cloudFileRecords, restored.cloudFileRecords);
    const invalid = await fetch(baseUrl + '/api/config', { method: 'PATCH',
      headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ finishPrint: {
        enabled: true, printerProfiles: [{ ...restored, cloudFiles: [], cloudFileRecords: [] }]
      } }) });
    assert.equal(invalid.status, 400);
    assert.equal((await invalid.json()).error, 'FINISH_PRINT_FILE_REQUIRED');
    const afterInvalid = await fetch(baseUrl + '/api/status').then(r => r.json());
    assert.equal(afterInvalid.config.tasks.finishPrint.printPlan.length, 8);
    assert.deepEqual(afterInvalid.config.tasks.finishPrint.cloudFileRecords, restored.cloudFileRecords);
    const agenda = await fetch(baseUrl + '/api/schedule/preview').then(r => r.json());
    assert.equal(agenda.items.filter(item => item.taskId === 'finishPrint' && item.status === 'pending').length, 8);
    assert.equal(agenda.items.filter(item => item.taskId === 'finishPrint' && item.status === 'failed').length, 8);

  } finally {
    if (server && server.exitCode === null) {
      const closed = once(server, 'exit'); server.kill(); await closed;
    }
    await fs.rm(dataDir, { recursive: true, force: true });
  }
});
