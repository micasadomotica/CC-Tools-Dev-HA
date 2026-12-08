import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { chromium } from 'playwright';

test('selección visible, cancelación, navegación y borrado parcial con reintento', async () => {
  const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'cc-design-bulk-'));
  process.env.CCTOOLS_DATA_DIR = dataDir;
  const { readConfig } = await import('../src/storage.js');
  const config = await readConfig();
  config.setup.assistantCompleted = true;
  config.crealityProfile = { userId: '100', name: 'Cuenta de prueba' };
  config.crealityFavorites = [{ userId: 'fav', name: 'Aguacatec' }];
  const names = ['Soporte IKEA BILRESA (Extensión SKOTAT)', 'Ikea Kallsup (Estilo Marshall)', 'R2D2 (reSpeaker Flex XVF3800)', 'Habbit Desk', 'Soporte MaTouch ESP32-S3 Rotary'];
  let records = Array.from({ length: 25 }, (_, i) => ({
    id: String(i), title: names[i] || `Diseño de prueba ${i}`, url: `https://www.crealitycloud.com/es/model-detail/${i}`,
    ownerUserId: i < 2 ? 'fav' : 'other', author: i < 2 ? 'Aguacatec' : 'La_R3D',
    category: 'Aficiones y bricolaje', updatedAt: '2026-11-25T10:05:00Z',
    likeCompleted: true, collectionCompleted: true, commentCompleted: true, boostCount: 1,
    printProfiles: [{ id: `p${i}`, score: i % 2 ? 4 : 0 }]
  }));
  const calls = [], errors = [], listRequests = [], profileChecks = [];
  let failId = '2';
  let printProfilesEnabled = true;
  const browser = await chromium.launch({ headless: true, ...(process.platform === 'win32' ? { channel: 'chrome' } : {}) });
  try {
    const page = await browser.newPage({ viewport: { width: 1135, height: 900 } });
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
      let response = { ok: true };
      if (url.pathname === '/api/designs/cleanup/apply') {
        const { confirmedIds } = request.postDataJSON();
        const ids = records.filter(record => record.id === '3').map(record => record.id);
        if (!confirmedIds && ids.length) {
          return route.fulfill({ status: 409, json: { ok: false, confirmationRequired: true, count: ids.length, ids, settings: config.designCleanup } });
        }
        records = records.filter(record => !ids.includes(record.id));
        response = { ok: true, removed: ids.length };
      }
      if (url.pathname === '/api/status') response = { ok: true, config, browser: { mode: 'idle' }, scheduler: { running: false } };
      if (url.pathname === '/api/designs/cleanup') {
        const body = request.postDataJSON();
        const before = config.designCleanup || { enabled: true, scope: 'all' };
        if (body.enabled && (!before.enabled || (before.scope === 'others' && body.scope === 'all')) && !body.confirmedIds) {
          return route.fulfill({ status: 409, json: { ok: false, confirmationRequired: true, count: 2, ids: ['cleanup-a', 'cleanup-b'] } });
        }
        config.designCleanup = { enabled: body.enabled, scope: body.scope };
        response = { ok: true, settings: config.designCleanup, removed: 0 };
      }
      if (url.pathname === '/api/designs/print-profiles/check') {
        profileChecks.push(request.postDataJSON());
        response = { ok: true, checked: 1, pending: 0, message: 'Comprobación del grupo terminada.' };
      }
      if (url.pathname === '/api/designs') {
        listRequests.push(url.searchParams.get('page'));
        const query = url.searchParams.get('q') || '';
        const matching = records.filter(d => d.title.toLowerCase().includes(query.toLowerCase()));
        const others = matching.filter(d => d.ownerUserId !== 'fav');
        const totalPages = Math.max(1, Math.ceil(others.length / 20));
        const current = Math.min(Number(url.searchParams.get('page') || 1), totalPages);
        response = { ok: true, printProfilesEnabled, page: current, totalPages, total: others.length, designs: others.slice((current - 1) * 20, current * 20), favoriteDesigns: matching.filter(d => d.ownerUserId === 'fav') };
      }
      if (request.method() === 'DELETE') {
        const id = url.pathname.split('/').at(-1);
        calls.push(id);
        if (id === failId) response = { ok: false, error: 'TEST_DELETE_FAILED' };
        else records = records.filter(d => d.id !== id);
      }
      return route.fulfill({ json: response });
    });
    await page.goto('https://cc.test');
    await page.locator('#nav-designs').click();
    await page.locator('[data-delete-design="0"]').waitFor();
    const cleanupEnabled = page.locator('#designs-cleanup-enabled');
    const cleanupScope = page.locator('#designs-cleanup-scope');
    assert.equal(await cleanupEnabled.isChecked(), true);
    assert.equal(await cleanupScope.inputValue(), 'all');
    await cleanupScope.selectOption('others');
    await page.waitForFunction(() => document.querySelector('#designs-cleanup-status').textContent.includes('Configuración guardada'));
    assert.equal(config.designCleanup.scope, 'others');
    await cleanupEnabled.uncheck();
    await page.waitForFunction(() => !document.querySelector('#designs-cleanup-enabled').disabled);
    assert.equal(await cleanupScope.isDisabled(), true);
    assert.equal(await page.locator('#designs-cleanup-apply').isDisabled(), true);
    page.once('dialog', dialog => dialog.dismiss());
    await cleanupEnabled.check();
    await page.waitForFunction(() => document.querySelector('#designs-cleanup-status').textContent === 'Cambio cancelado.');
    assert.equal(await cleanupEnabled.isChecked(), false);
    page.once('dialog', dialog => dialog.accept());
    await cleanupEnabled.check();
    await page.waitForFunction(() => !document.querySelector('#designs-cleanup-scope').disabled);
    page.once('dialog', async dialog => { assert.match(dialog.message(), /2 diseños completados/); await dialog.accept(); });
    await cleanupScope.selectOption('all');
    await page.waitForFunction(() => !document.querySelector('#designs-cleanup-scope').disabled);
    assert.deepEqual(config.designCleanup, { enabled: true, scope: 'all' });
    if (process.env.CCTOOLS_CLEANUP_SCREENSHOT) await page.screenshot({ path: process.env.CCTOOLS_CLEANUP_SCREENSHOT });
    // Exercise both design layouts by changing the feature reported by the list endpoint.
    assert.equal(await page.locator('#ratemake-profile-check-dialog').isVisible(), false);
    await page.locator('#check-design-profiles').click();
    assert.equal(await page.locator('#design-profile-check-scope').inputValue(), 'all');
    await page.locator('#cancel-design-profile-check').click();
    assert.equal(profileChecks.length, 0);
    for (const scope of ['favorites', 'others', 'all']) {
      await page.locator('#check-design-profiles').click();
      await page.locator('#design-profile-check-scope').selectOption(scope);
      if (scope === 'favorites' && process.env.CCTOOLS_PROFILE_CHECK_SCREENSHOT) await page.locator('#design-profile-check-form').screenshot({ path: process.env.CCTOOLS_PROFILE_CHECK_SCREENSHOT });
      const previous = listRequests.length;
      await page.locator('#run-design-profile-check').click();
      await page.waitForFunction(() => document.querySelector('#progress-message').textContent === 'Comprobación del grupo terminada.');
      await page.waitForFunction(() => !document.querySelector('#run-progress-modal').hidden);
      await page.locator('#close-run-progress').click();
      assert.equal(profileChecks.at(-1).scope, scope);
      await page.waitForFunction(() => document.querySelectorAll('[data-delete-design]').length === 22);
      assert.ok(listRequests.length >= previous);
    }
    assert.deepEqual(profileChecks.map(request => request.scope), ['favorites', 'others', 'all']);
    await page.locator('#toggle-design-filters').click();
    await page.locator('#designs-filter-profile').selectOption('mine');
    printProfilesEnabled = false;
    await page.locator('#apply-design-filters').click();
    await page.locator('#check-design-profiles').waitFor({ state: 'hidden' });
    assert.equal(await page.locator('#designs-filter-profile').inputValue(), 'all');
    assert.equal(await page.locator('#designs-filter-profile').isVisible(), false);
    assert.equal(await page.locator('.designs-table thead th:visible').count(), 9);
    assert.equal(await page.locator('#designs-favorite-body tr:has([data-delete-design])').first().locator('td').count(), 9);
    assert.equal(await page.locator('.designs-group-heading td').first().getAttribute('colspan'), '9');
    assert.doesNotMatch(await page.locator('.designs-cleanup-settings').innerText(), /perfil/i);
    await page.locator('#toggle-design-filters').click();
    const favoritesToggle = page.locator('#toggle-design-favorites');
    assert.equal(await favoritesToggle.getAttribute('aria-expanded'), 'true');
    await favoritesToggle.click();
    assert.equal(await favoritesToggle.getAttribute('aria-expanded'), 'false');
    assert.equal(await page.locator('#designs-favorite-body [data-delete-design]').count(), 0);
    assert.match(await favoritesToggle.innerText(), /Autores favoritos \(2\)/i);
    if (process.env.CCTOOLS_FAVORITES_SCREENSHOT) await page.screenshot({ path: process.env.CCTOOLS_FAVORITES_SCREENSHOT });
    await page.locator('#start-design-selection').click();
    await page.locator('#select-all-designs').check();
    assert.equal(await page.locator('[data-select-design]:checked').count(), 20);
    await favoritesToggle.press('Enter');
    assert.equal(await favoritesToggle.getAttribute('aria-expanded'), 'true');
    assert.equal(await page.locator('[data-select-design="0"]').isChecked(), false);
    assert.equal(await page.locator('#select-all-designs').evaluate(el => el.indeterminate), true);
    await page.locator('#select-all-designs').check();
    assert.equal(await page.locator('[data-select-design]:checked').count(), 22);
    await favoritesToggle.click();
    assert.equal(await page.locator('[data-select-design]:checked').count(), 20);
    await page.locator('#cancel-design-selection').click();
    await page.locator('#designs-next').click();
    await page.waitForFunction(() => document.querySelector('#designs-page').textContent === 'Página 2 de 2');
    assert.equal(await favoritesToggle.getAttribute('aria-expanded'), 'false');
    await page.locator('#toggle-design-filters').click();
    await page.locator('#apply-design-filters').click();
    await page.waitForFunction(() => document.querySelector('#designs-page').textContent === 'Página 1 de 2');
    assert.equal(await favoritesToggle.getAttribute('aria-expanded'), 'false');
    await page.locator('#toggle-design-filters').click();
    await favoritesToggle.press('Space');
    assert.equal(await favoritesToggle.getAttribute('aria-expanded'), 'true');
    assert.equal(await page.locator('#designs-favorite-body [data-delete-design]').count(), 2);
    const pageNumber = page.locator('#designs-page-number');
    assert.equal(await pageNumber.getAttribute('max'), '2');
    const beforeInvalid = listRequests.length;
    for (const value of ['', '0', '3', '1.5']) {
      await pageNumber.fill(value);
      await page.locator('#designs-page-go').click();
      assert.equal(await pageNumber.evaluate(input => input.checkValidity()), false);
    }
    assert.equal(listRequests.length, beforeInvalid);
    await pageNumber.fill('2');
    await page.locator('#designs-page-go').click();
    await page.waitForFunction(() => document.querySelector('#designs-page').textContent === 'Página 2 de 2');
    assert.equal(await pageNumber.inputValue(), '2');
    if (process.env.CCTOOLS_PAGINATION_SCREENSHOT) await page.locator('.designs-pagination').screenshot({ path: process.env.CCTOOLS_PAGINATION_SCREENSHOT });
    await pageNumber.fill('1');
    await pageNumber.press('Enter');
    await page.waitForFunction(() => document.querySelector('#designs-page').textContent === 'Página 1 de 2');
    const start = () => page.locator('#start-design-selection').click();
    const selected = () => page.locator('[data-select-design]:checked').count();
    await start();
    assert.equal(await page.locator('#delete-selected-designs').isDisabled(), true);
    await page.locator('[data-select-design="0"]').check();
    await page.locator('[data-select-design="2"]').check();
    assert.equal(await page.locator('#select-all-designs').evaluate(el => el.indeterminate), true);
    assert.equal(await selected(), 2);
    assert.equal(await page.locator('[data-delete-design]:visible').count(), 0);
    if (process.env.CCTOOLS_REVIEW_SCREENSHOT) await page.screenshot({ path: process.env.CCTOOLS_REVIEW_SCREENSHOT });
    await page.locator('#select-all-designs').check();
    assert.equal(await selected(), 22); // Two favorites plus the twenty paginated designs.
    await page.locator('#select-all-designs').uncheck();
    assert.equal(await selected(), 0);
    await page.locator('[data-select-design="0"]').check();
    await page.locator('#cancel-design-selection').click();
    assert.equal(await selected(), 0);
    assert.equal(await page.locator('[data-delete-design]:visible').count(), 22);
    await start();
    await page.locator('#select-all-designs').check();
    await pageNumber.fill('2');
    await pageNumber.press('Enter');
    await page.waitForFunction(() => document.querySelector('#designs-page').textContent === 'Página 2 de 2');
    assert.equal(await page.locator('#designs-bulk-toolbar').isVisible(), false);
    await start();
    await page.locator('#select-all-designs').check();
    assert.equal(await selected(), 5);
    await page.locator('#designs-search').fill('Soporte');
    assert.equal(await selected(), 0);
    await page.waitForFunction(() => document.querySelector('#designs-page').textContent === 'Página 1 de 1');
    await page.locator('#designs-search').fill('');
    await page.waitForFunction(() => document.querySelectorAll('[data-delete-design]').length === 22);
    await start();
    await page.locator('[data-select-design="0"]').check();
    await page.locator('[data-select-design="2"]').check();
    page.once('dialog', dialog => dialog.dismiss());
    await page.locator('#delete-selected-designs').click();
    assert.deepEqual(calls, []);
    assert.equal(await selected(), 2);
    page.once('dialog', async dialog => {
      assert.match(dialog.message(), /estos 2 diseños/);
      await dialog.accept();
    });
    await page.locator('#delete-selected-designs').click();
    await page.waitForFunction(() => document.querySelector('#designs-selection-error').textContent.includes('R2D2') && !document.querySelector('#delete-selected-designs').disabled);
    assert.deepEqual(calls, ['0', '2']);
    assert.equal(await selected(), 1);
    assert.equal(await page.locator('[data-delete-design="0"]').count(), 0);
    failId = '';
    page.once('dialog', dialog => dialog.accept());
    await page.locator('#delete-selected-designs').click();
    await page.waitForFunction(() => document.querySelector('#designs-bulk-toolbar').hidden);
    assert.deepEqual(calls, ['0', '2', '2']);
    assert.equal(await page.locator('[data-delete-design="2"]').count(), 0);
    await start();
    await page.locator('#select-all-designs').check();
    await page.locator('#toggle-design-filters').click();
    await page.locator('#designs-filter-boost').selectOption('yes');
    await page.locator('#apply-design-filters').click();
    await page.waitForFunction(() => document.querySelector('#designs-bulk-toolbar').hidden);
    assert.equal(await selected(), 0);
    await page.locator('#designs-next').click();
    await page.waitForFunction(() => document.querySelector('#designs-page').textContent === 'Página 2 de 2');
    await start();
    await page.locator('#select-all-designs').check();
    assert.equal(await selected(), 3);
    page.once('dialog', dialog => dialog.accept());
    await page.locator('#delete-selected-designs').click();
    await page.waitForFunction(() => document.querySelector('#designs-page').textContent === 'Página 1 de 1');
    assert.equal(await page.locator('#designs-bulk-toolbar').isVisible(), false);
    assert.equal(records.length, 20);
    assert.equal(await pageNumber.getAttribute('max'), '1');
    assert.equal(await pageNumber.isDisabled(), true);
    assert.equal(await page.locator('#designs-page-go').isDisabled(), true);
    const applyNow = page.locator('#designs-cleanup-apply');
    page.once('dialog', dialog => dialog.dismiss());
    await applyNow.click();
    await page.waitForFunction(() => document.querySelector('#designs-cleanup-status').textContent === 'Limpieza cancelada.');
    assert.equal(records.length, 20);
    page.once('dialog', async dialog => { assert.match(dialog.message(), /Todos los diseños/); await dialog.accept(); });
    await applyNow.click();
    await page.waitForFunction(() => !document.querySelector('[data-delete-design="3"]'));
    assert.equal(await page.locator('#designs-cleanup-status').innerText(), '1 diseño eliminado.');
    assert.equal(records.length, 19);
    await applyNow.click();
    await page.waitForFunction(() => document.querySelector('#designs-cleanup-status').textContent === 'Ningún diseño que retirar.');
    await page.locator('#designs-search').fill('Sin coincidencias');
    await page.waitForFunction(() => document.querySelectorAll('[data-delete-design]').length === 0);
    assert.equal(await page.locator('#start-design-selection').isDisabled(), true);
    await page.locator('#creality-user-avatar').click();
    await page.locator('#creality-menu-settings').click();
    await page.locator('[data-tab="notifications"]').click();
    const success = page.locator('#notify-design-completed');
    const download = page.locator('#notify-design-download');
    const like = page.locator('#notify-model-like');
    const cssColor = field => field.evaluate(el => getComputedStyle(el).accentColor);
    assert.equal(await cssColor(success), await cssColor(download));
    assert.notEqual(await cssColor(success), await cssColor(page.locator('#notify-design-error')));
    const box = await success.boundingBox(), above = await download.boundingBox(), below = await like.boundingBox();
    assert.equal(box.x, above.x);
    assert.ok(above.y < box.y && box.y < below.y);
    await page.locator('#notify-all-success').uncheck();
    assert.equal(await success.isChecked(), false);
    await page.locator('#notify-all-success').check();
    await page.locator('#notify-all-error').uncheck();
    assert.equal(await success.isChecked(), true);
    await page.setViewportSize({ width: 390, height: 844 });
    assert.equal((await success.boundingBox()).x, (await page.locator('#notify-design-error').boundingBox()).x);
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
    await fs.rm(dataDir, { recursive: true, force: true });
  }
});
