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
    let enabled = false, creators = 8, tickets = 0;
    const actions = [];
    let preferences = {windowStart:'18:00',windowEnd:'22:00',creators:true,models:true,repeat:true,fill:true,replace:true,autoDraw:true};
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
      if (url.pathname === '/api/tasks/finish-print/discover-files') {
        assert.equal(request.postDataJSON().profileId, 'p1');
        assert.equal(request.postDataJSON().deviceName, 'device1');
        response.files = [{ id: 'g2', name: 'Otro.gcode' }];
      }
      if (url.pathname === '/api/made-to-shine') {
        if (request.postDataJSON().action === 'prizes') return route.fulfill({ json: {
          ok: true, id: 178, prizes: [{ name: '500 Points', time: new Date(2026, 11, 22, 18, 13).getTime() }]
        } });
        const {action, settings} = request.postDataJSON();
        actions.push(action);
        if (action === 'enable') { enabled = true; creators = 0; }
        if (action === 'disable') enabled = false;
        if (action === 'settings') preferences = settings;
        if (action === 'creators') { creators = 8; tickets = preferences.autoDraw ? 0 : 1; }
        if (action === 'draw') {
          tickets = 0;
          response.lastPrize = 'Weekly Membership';
          response.drawResult = {prizes:[], attempts:0};
        }
        response.enabled = enabled;
        response.settings = preferences;
        response.next = enabled ? Date.now() + 1800000 : null;
        response.lastRun = Date.now() - 86400000;
        response.last = { open: true, date: new Date(Date.now() + 8 * 3600000).toISOString().slice(0, 10),
          groups: [{used: creators, total:8}, {used:15,total:15}],
          selections:[{type:2,award:'Modelos',names:Array.from({length:15},(_,i)=>'Modelo '+(i+1))}],
          saved:15, prizes:[], notices:[], tickets };
      }
      return route.fulfill({ json: response });
    });
    await page.goto('https://cc.test');
    await page.locator('#open-finish-print-config').waitFor();
    await page.locator('#shine-card').getByText(/Creadores 8\/8 · Modelos 15\/15/).waitFor();
    const badge = page.locator('#shine-mode');
    assert.equal(await badge.textContent(), '2/2');
    assert.equal(await badge.evaluate(el => el.classList.contains('is-complete')), true);
    const gear = page.locator('#open-shine-config');
    const toggle = page.locator('#shine-enabled');
    page.once('dialog', dialog => dialog.dismiss());
    await page.locator('#shine-card .tool-switch').click();
    assert.equal(await toggle.isChecked(), false);
    await gear.click({ position: { x: 48, y: 48 } });
    page.once('dialog', dialog => dialog.accept());
    await page.locator('#shine-enable').click();
    await page.locator('#shine-disable').waitFor();
    assert.equal(await toggle.isChecked(), true);
    await page.keyboard.press('Escape');
    await page.locator('#shine-config').waitFor({ state: 'hidden' });
    if (process.env.SHINE_CAPTURE) {
      await fs.mkdir('../../output', {recursive:true});
      await page.locator('#shine-card').screenshot({path:'../../output/hecho-para-brillar.png'});
    }
    await gear.click({ position: { x: 48, y: 48 } });
    assert.equal(await page.locator('#shine-round').isVisible(), false);
    await page.locator('#shine-refresh').click();
    await page.locator('#shine-round').waitFor();
    assert.equal(await page.locator('#shine-models').isDisabled(), true);
    assert.equal(await page.locator('#shine-creators').isEnabled(), true);
    assert.equal(await page.locator('#shine-draw').isDisabled(), true);
    assert.equal(await page.locator('#shine-card').getByText(/elecciones guardadas/i).count(), 0);
    if (process.env.SHINE_CAPTURE) {
      await page.locator('#shine-config').screenshot({path:'../../output/opciones-brillar.png'});
      await page.locator('#shine-config').evaluate(el=>el.scrollTop=el.scrollHeight);
      await page.locator('#shine-config').screenshot({path:'../../output/sorteo-brillar.png'});
    }
    await page.setViewportSize({width:375,height:760});
    assert.ok(await page.locator('#shine-config').evaluate(el=>el.scrollWidth <= el.clientWidth));
    await page.setViewportSize({width:1280,height:900});
    await page.locator('#shine-autoDraw-pref').uncheck();
    await page.locator('#shine-windowStart').fill('19:30');
    await page.locator('#shine-settings').click();
    await page.getByText('Programación guardada', {exact:true}).waitFor();
    assert.equal(preferences.autoDraw, false);
    assert.equal(preferences.windowStart, '19:30');
    await page.locator('#shine-choices').click();
    await page.locator('#shine-names').getByText(/Modelo 15/).waitFor();
    page.once('dialog', d=>d.accept());
    await page.locator('#shine-creators').click();
    await page.waitForFunction(()=>!document.querySelector('#shine-draw').disabled);
    assert.equal(await page.locator('#shine-creators').isDisabled(), true);
    page.once('dialog', d=>d.accept());
    await page.locator('#shine-draw').click();
    await page.waitForFunction(()=>document.querySelector('#shine-balance').textContent.includes('disponibles: 0'));
    assert.equal(await page.locator('#shine-feedback').textContent(),'No hay boletos disponibles.');
    assert.match(await page.locator('#shine-balance').textContent(),/Último premio: Weekly Membership/);
    assert.deepEqual(actions.slice(-5), ['refresh','settings','choices','creators','draw']);
    await page.locator('#shine-prizes').click();
    await page.locator('#shine-list time').waitFor();
    assert.equal(await page.locator('#shine-list strong').textContent(), '500 Points');
    assert.match(await page.locator('#shine-official').getAttribute('href'), /activeId=178/);
    if (process.env.SHINE_CAPTURE) await page.locator('#shine-config').screenshot({path:'../../output/premios-brillar.png'});
    await page.locator('#shine-back').click();
    await page.locator('#shine-disable').click();
    await page.locator('#shine-disable').waitFor({ state: 'hidden' });
    assert.equal(await toggle.isChecked(), false);
    for (const [used, expected] of [[8, '1/2'], [0, '0/2']]) {
      await page.route('**/api/made-to-shine', route => route.fulfill({ json: {
        ok: true, enabled: false, last: { open: true, date: new Date(Date.now() + 8 * 3600000).toISOString().slice(0, 10),
          groups: [{ used, total: 8 }, { used: 10, total: 15 }], tickets: 0 }
      } }), { times: 1 });
      await page.locator('#shine-refresh').click();
      await page.waitForFunction(value => document.querySelector('#shine-mode').textContent === value, expected);
      assert.equal(await badge.evaluate(el => el.classList.contains('is-complete')), false);
    }
    await page.locator('#shine-config form button').click();
    assert.equal(await page.locator('#ratemake-card').isVisible(), false);
    await page.locator('#open-finish-print-config').click();
    await page.locator('#toggle-finish-print-setup').click();
    await page.locator('[data-finish-profile-action="discover-files"]').first().waitFor();
    await page.locator('[data-finish-printer-picker]').selectOption('Taller');
    await page.locator('[data-finish-profile-action="add"]').click();
    assert.equal(await page.locator('.finish-printer-profile').count(), 1);
    assert.ok(await page.locator('.finish-gcode-search').evaluate(el => el === document.activeElement));
    await page.locator('.finish-gcode-search').click();
    await page.locator('.finish-files-list input[data-file-name="Otro.gcode"]').waitFor({ state: 'attached' });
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
    await page.locator('[data-tab="modules"]').click();
    await page.locator('#shine-archive').click();
    await page.locator('#shine-list time').waitFor();
    await page.locator('#shine-back').click();
    await page.locator('[data-tab="notifications"]').click();
    assert.equal(await page.locator('[id^="notify-shine-"]').count(), 4);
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
