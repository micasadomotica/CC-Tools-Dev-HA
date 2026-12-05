import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { chromium } from 'playwright';

test('G-code selectors remain usable; rating and its notifications stay hidden', { timeout: 60000 }, async () => {
  const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'cc-gcode-ui-'));
  process.env.CCTOOLS_DATA_DIR = dataDir;
  const { readConfig } = await import('../src/storage.js');
  const config = await readConfig();
  config.setup.assistantCompleted = true;
  config.crealityProfile = { userId: '100', name: 'Cuenta de prueba' };
  const gcode = { id: 'g1', name: 'Prueba.gcode', quantity: 2, printTime: 600 };
  const project = { id: '3mf:p1', name: 'Caja.3mf', kind: '3mf' };
  config.tasks.finishPrint.printerProfiles = [{ id: 'p1', printerName: 'Taller', printerDeviceName: 'device1',
    printerInterName: 'F001', printerModel: 'Ender-3 V3', cloudFiles: [gcode.name], cloudFileRecords: [gcode], printMode: 'quantities' }];
  const errors = [], requests = [];
  const browser = await chromium.launch({ headless: true, ...(process.platform === 'win32' ? { channel: 'chrome' } : {}) });
  try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
    page.on('pageerror', error => errors.push(error.message));
    await page.route('**/*', async route => {
      const request = route.request(), url = new URL(request.url());
      if (url.origin !== 'https://cc.test') return route.abort();
      if (!url.pathname.startsWith('/api/')) {
        try {
          const filename = url.pathname === '/' ? 'index.html' : url.pathname.slice(1);
          const body = await fs.readFile(new URL(`../public/${filename}`, import.meta.url));
          return route.fulfill({ body, contentType: filename.endsWith('.js') ? 'text/javascript' : filename.endsWith('.css') ? 'text/css' : filename.endsWith('.html') ? 'text/html' : 'application/octet-stream' });
        } catch { return route.fulfill({ status: 404 }); }
      }
      requests.push(url.pathname);
      let response = { ok: true };
      if (url.pathname === '/api/status') response = { ok: true, config, browser: { mode: 'idle' }, scheduler: { running: false } };
      if (url.pathname === '/api/tasks/finish-print/status') response.printers = [{ printerName: 'Taller',
        deviceName: 'device1', printerInterName: 'F001', model: 'Ender-3 V3', connected: true,
        state: 0, stateLabel: 'Inactiva', active: false, pending: false }];
      if (url.pathname === '/api/tasks/finish-print/discover-library') response.files = [gcode, project];
      return route.fulfill({ json: response });
    });
    await page.goto('https://cc.test');
    await page.locator('#open-finish-print-config').waitFor();
    assert.equal(await page.locator('#ratemake-card').isVisible(), false);
    await page.locator('#open-finish-print-config').click();
    await page.locator('#toggle-finish-print-setup').click();
    await page.locator('[data-finish-profile-action="discover-files"]').first().waitFor();
    assert.equal(await page.getByText('Buscar 3MF', { exact: true }).count(), 0);
    assert.equal(await page.locator('.finish-files-list input[data-file-name="Prueba.gcode"]').isChecked(), true);
    assert.equal(await page.locator('[data-finish-profile-field="printMode"]').inputValue(), 'quantities');
    await page.locator('#finish-printer-status-list [data-printer-print]').waitFor();
    const selector = page.locator('#finish-printer-status-list select');
    await selector.locator('option[value="g1"]').waitFor({ state: 'attached' });
    assert.equal(await selector.locator('option[value="3mf:p1"]').count(), 0);
    await selector.selectOption('g1');
    assert.equal(await page.locator('[data-printer-print]').isEnabled(), true);
    await page.locator('#close-finish-print-config').click();
    await page.locator('#creality-user-avatar').click();
    await page.locator('#creality-menu-settings').click();
    await page.locator('[data-tab="notifications"]').click();
    assert.equal(await page.locator('#notify-finish-print').isVisible(), true);
    for (const id of ['notify-ratemake', 'notify-ratemake-error', 'notify-ratemake-warning']) {
      assert.equal(await page.locator(`#${id}`).isVisible(), false);
    }
    assert.deepEqual(errors, []);
    assert.equal(requests.some(url => /discover-3mf|ratemake\/run/.test(url)), false);
  } finally {
    await browser.close();
    await fs.rm(dataDir, { recursive: true, force: true });
  }
});
