import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { requireMigrationReview } from '../src/migrationReview.js';

const cookieTrace = { traceId: 'test-trace', taskId: 'makeNow', events: [{
  phase: 'module_start', contextId: 'test-context', readStatus: 'ok', clearancePresent: true,
  cookies: [{ name: 'cf_clearance', value: 'PRIVATE_EXPORT_SENTINEL',
    domain: '.crealitycloud.com', expires: -1, secure: true, httpOnly: true, sameSite: 'None' }]
}], omittedEvents: 0 };

let browser, server, dataDir, baseUrl;
before(async () => {
  dataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'cctools-setup-'));
  await fs.writeFile(path.join(dataDir, 'browser-diagnostics.json'), JSON.stringify({ events: [{
    at: new Date().toISOString(), processId: 'previous-process', sequence: 1,
    kind: 'lifecycle', phase: 'context_closed', contextId: 'previous-context',
    source: 'interactive', reason: 'manual_close', requested: true
  }], discardedEvents: 0 }));
  const examples = {
    21: { status: 'skipped' },
    22: { taskId: 'comments', status: 'failed', details: { execution: { channel: 'api' },
      commented: [{ rewardStatus: 'credited', rewardVerification: { status: 'not_credited' } }],
      rewardVerification: { status: 'not_credited', before: { done: 0, valid: 1 }, after: { done: 0, valid: 1 } } } },
    23: { details: { execution: { channel: 'browser', label: 'Chromium (respaldo)' }, project: { status: 'created' }, rewardVerification: { status: 'pending' } } },
    24: { taskId: 'modelDownloads', details: { execution: { channel: 'mixed' }, downloaded: [{ rewardStatus: 'credited' }] } },
    25: { details: { checkin: { status: 'already_done' } } },
    26: { taskId: 'modelBoosts', details: { execution: { channel: 'api' }, acted: [{ rewardStatus: 'credited' }], rewardVerification: { status: 'lottery_completed' } } },
    28: { taskId:'madeToShine', message:'Voto pendiente de confirmar.', details:{action:'creators',execution:{channel:'api'},
      progress:{groups:[{used:0,total:8},{used:15,total:15}]}} },
    29: { taskId:'madeToShine', details:{action:'models', ballot:{attempted:15,confirmed:15},
      progress:{groups:[{used:0,total:8},{used:15,total:15}]}} },
    30: { taskId:'madeToShine', details:{action:'draw', prizes:['Weekly Membership'],progress:{tickets:0}} },
    27: { taskId: 'modelLikes', details: { execution: { channel: 'api' }, acted: [{}], rewardVerification: { status: 'credited' } } }
  };
  await fs.writeFile(path.join(dataDir, 'runs.json'), JSON.stringify(Array.from({ length: 45 }, (_, index) => ({
    id: 'log-' + index, taskId: 'makeNow', status: 'success', source: 'manual',
    message: 'Registro ' + index, finishedAt: new Date(Date.now() - index * 1000).toISOString(),
    details: index === 20 ? { cookieDiagnostics: cookieTrace } : {}, ...examples[index]
  }))));
  const socket = net.createServer();
  socket.listen(0, '127.0.0.1');
  await once(socket, 'listening');
  const port = socket.address().port;
  await new Promise(resolve => socket.close(resolve));
  baseUrl = `http://127.0.0.1:${port}`;
  server = spawn(process.execPath, ['src/server.js'], {
    cwd: fileURLToPath(new URL('..', import.meta.url)),
    windowsHide: true,
    env: { ...process.env, CCTOOLS_HOST: '127.0.0.1', CCTOOLS_PORT: String(port), CCTOOLS_DATA_DIR: dataDir },
    stdio: ['ignore', 'pipe', 'pipe']
  });
  let logs = '';
  server.stdout.on('data', data => { logs += data; });
  server.stderr.on('data', data => { logs += data; });
  let ready = false;
  for (let attempt = 0; attempt < 100; attempt++) {
    try { ready = (await (await fetch(`${baseUrl}/api/status`)).json()).ok; } catch {}
    if (ready || server.exitCode !== null) break;
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  assert.equal(ready, true, logs);
  browser = await chromium.launch({ headless: true, ...(process.platform === 'win32' ? { channel: 'chrome' } : {}) });
});

after(async () => {
  await browser?.close();
  if (server && server.exitCode === null) {
    const closed = once(server, 'exit');
    server.kill();
    await closed;
  }
  if (dataDir) { assert.equal(path.dirname(dataDir), path.resolve(os.tmpdir())); await fs.rm(dataDir, { recursive: true, force: true }); }
});

test('pedidos: refresco manual muestra carga, evita duplicados y conserva datos ante un error', async () => {
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  let forced = 0, releaseResponse;
  const orders = { items: [{ id: 'test-order', title: 'Pedido de prueba', status: 'Pendiente', statusKind: 'pending', quantity: 1 }] };
  await page.route('**/*', route => route.request().url().startsWith(baseUrl) ? route.continue() : route.abort());
  await page.route('**/api/status?*', async route => {
    const response = await route.fetch(); const status = await response.json();
    status.config.setup.assistantCompleted = true;
    await route.fulfill({ json: status });
  });
  for (const pattern of ['**/api/creality/profile/refresh', '**/api/progress/refresh', '**/api/points/**', '**/api/shop/**']) {
    await page.route(pattern, route => route.fulfill({ json: { ok: false } }));
  }
  await page.route('**/api/shop/orders/refresh*', async route => {
    if (!route.request().url().includes('force=1')) {
      return route.fulfill({ json: { ok: true, orders } });
    }
    forced++;
    await new Promise(resolve => { releaseResponse = resolve; });
    await route.fulfill({ status: 409, json: { ok: false, error: 'SHOP_ORDERS_REFRESH_FAILED', orders } });
  });
  try {
    await page.goto(baseUrl);
    await page.waitForFunction(() => document.querySelector('#creality-session-indicator').title.startsWith('Sesión:'));
    await page.locator('#points-counter').click();
    await page.waitForFunction(() => document.querySelector('#points-shop-orders-list').textContent.includes('Pedido de prueba'));
    const button = page.locator('#refresh-shop-orders');
    await page.waitForFunction(() => !document.querySelector('#refresh-shop-orders').disabled);
    await button.click();
    await page.waitForFunction(() => document.querySelector('#refresh-shop-orders').classList.contains('is-loading'));
    assert.equal(await button.isDisabled(), true);
    assert.equal(forced, 1);
    releaseResponse();
    await page.waitForFunction(() => !document.querySelector('#refresh-shop-orders').disabled);
    assert.equal(await button.evaluate(el => el.classList.contains('is-loading')), false);
    assert.match(await page.locator('#points-shop-orders-list').innerText(), /Pedido de prueba/);
    assert.deepEqual(errors, []);
  } finally {
    releaseResponse?.();
    await page.unrouteAll({ behavior: 'wait' });
    await page.close();
  }
});

test('Logs pagina, conserva la página al refrescar y descarga solo los registros visibles', async () => {
  const page = await browser.newPage({ viewport: { width: 1440, height: 1050 } });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.route('**/api/status?*', async route => {
    const response = await route.fetch(); const status = await response.json();
    status.config.setup.assistantCompleted = true;
    await route.fulfill({ json: status });
  });
  await page.route('**/api/creality/profile/refresh', route => route.fulfill({ json: { ok: false } }));
  await page.route('**/api/progress/refresh', route => route.fulfill({ json: { ok: false } }));
  await page.route('**/api/points/**', route => route.fulfill({ json: { ok: false } }));
  await page.route('**/api/shop/**', route => route.fulfill({ json: { ok: false } }));
  try {
    const request = async query => (await fetch(baseUrl + '/api/runs?' + query)).json();
    const first = await request('page=1&pageSize=20');
    assert.equal(first.total, 45); assert.equal(first.totalPages, 3); assert.equal(first.items.length, 20);
    const bounded = await request('page=999&pageSize=20');
    assert.equal(bounded.page, 3); assert.equal(bounded.items.length, 5);
    assert.equal((await request('page=-1&pageSize=999')).pageSize, 100);
    await page.goto(baseUrl);
    await page.waitForFunction(() => document.querySelector('#creality-session-indicator').title.startsWith('Sesión:'));
    await page.locator('#creality-user-avatar').click();
    await page.locator('#creality-menu-logs').click();
    await page.waitForFunction(() => document.querySelector('#logs-page').textContent === 'Página 1 de 3');
    assert.equal(await page.locator('#runs .run').count(), 20);
    assert.equal(await page.locator('#logs-prev').isDisabled(), true);
    await page.locator('#logs-next').click();
    await page.waitForFunction(() => document.querySelector('#logs-page').textContent === 'Página 2 de 3');
    assert.match(await page.locator('#runs').innerText(), /Registro 20/);
    const indicators = id => page.locator(`[data-run-id="log-${id}"] .run-indicators span`).allTextContents();
    assert.equal(await page.locator('[data-run-id="log-28"] .run-indicators .is-positive').innerText(),'Canal: API');
    assert.deepEqual(await indicators(28), ['Canal: API', 'Votos: 0/8']);
    assert.match(await page.locator('[data-run-id="log-28"] strong').first().innerText(), /creadores del año · Pendiente de confirmación/);
    assert.deepEqual(await indicators(29), ['Canal: API', 'Votos: 15/15', 'Intentos: 15', 'Nuevos confirmados: 15']);
    assert.deepEqual(await indicators(30), ['Canal: API', 'Resultado: Weekly Membership', 'Boletos disponibles: 0']);
    assert.deepEqual(await indicators(20), ['Canal: Desconocido', 'Ejecutada: No confirmado', 'Puntos: No verificado']);
    assert.deepEqual(await indicators(21), ['Canal: Desconocido', 'Ejecutada: No', 'Puntos: No verificado']);
    assert.deepEqual(await indicators(22), ['Canal: API', 'Ejecutada: Sí', 'Puntos: No verificado']);
    assert.deepEqual(await indicators(23), ['Canal: Chromium (respaldo)', 'Ejecutada: Sí', 'Puntos: Pendiente']);
    assert.deepEqual(await indicators(24), ['Canal: API + Chromium', 'Ejecutada: Sí', 'Puntos: Sí']);
    assert.deepEqual(await indicators(25), ['Canal: Desconocido', 'Ejecutada: Ya realizada', 'Puntos: No verificado']);
    assert.deepEqual(await indicators(26), ['Canal: API', 'Ejecutada: Sí', 'Puntos: No verificado']);
    assert.deepEqual(await indicators(27), ['Canal: API', 'Ejecutada: Sí', 'Puntos: Sí']);
    assert.equal(await page.locator('#runs .cookie-diagnostics').count(), 0);
    const chromiumActivity = page.locator('.browser-lifecycle-diagnostics');
    await chromiumActivity.locator('summary').click();
    assert.equal(await chromiumActivity.evaluate(panel => panel.open), true);
    await page.waitForResponse(response => response.url().includes('/api/runs?page=2'), { timeout: 15000 });
    assert.equal(await page.locator('#logs-page').innerText(), 'Página 2 de 3');
    // The automatic refresh must keep the global diagnostic panel readable.
    assert.equal(await chromiumActivity.evaluate(panel => panel.open), true);
    const downloaded = page.waitForEvent('download');
    await page.locator('#download-visible-logs').click();
    const download = await downloaded;
    const content = await fs.readFile(await download.path(), 'utf8');
    assert.match(content, /Premios a los modelos del año · Completada/);
    assert.match(content, /Premios a los creadores del año · Pendiente de confirmación/);
    assert.match(content, /Sorteo del canal 7 · Correcto/);
    assert.match(content, /Página: 2 de 3/); assert.match(content, /Registro 20/);
    assert.match(content, /Canal: API · Ejecutada: Sí · Puntos: No verificado\s+Registro 22/);
    assert.doesNotMatch(content, /Registro 0\n/);
    assert.doesNotMatch(content, /cookieDiagnostics/);
    assert.doesNotMatch(content, /cf_clearance/);
    assert.doesNotMatch(content, /PRIVATE_EXPORT_SENTINEL/);
    assert.match(content, /Actividad de Chromium/);
    assert.match(content, /previous-context/);
    assert.match(content, /manual_close/);
    assert.match(content, /process_start/);
    assert.equal(await page.locator('.browser-lifecycle-diagnostics').count(), 1);
    await page.locator('#logs-next').click();
    await page.waitForFunction(() => document.querySelector('#logs-page').textContent === 'Página 3 de 3');
    assert.equal(await page.locator('#runs .run').count(), 5);
    assert.equal(await page.locator('#logs-next').isDisabled(), true);
    assert.equal(await chromiumActivity.evaluate(panel => panel.open), true);
    await chromiumActivity.locator('summary').click();
    await page.locator('#logs-prev').click();
    await page.waitForFunction(() => document.querySelector('#logs-page').textContent === 'Página 2 de 3');
    assert.equal(await chromiumActivity.evaluate(panel => panel.open), false);
    assert.deepEqual(errors, []);
  } finally {
    await page.unrouteAll({ behavior: 'wait' });
    await page.close();
  }
});

test('el indicador del avatar y la API de HA coinciden al abrir y perder la sesión', async () => {
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.route('**/*', route => route.request().url().startsWith(baseUrl) ? route.continue() : route.abort());
  await page.route('**/api/status?*', async route => {
    const response = await route.fetch();
    const status = await response.json();
    status.config.setup.assistantCompleted = true;
    await route.fulfill({ json: status });
  });
  await page.route('**/api/creality/profile/refresh', route => route.fulfill({ json: { ok: false } }));
  await page.route('**/api/progress/refresh', route => route.fulfill({ json: { ok: false } }));
  await page.route('**/api/points/**', route => route.fulfill({ json: { ok: false } }));
  await page.route('**/api/shop/**', route => route.fulfill({ json: { ok: false } }));
  const configPath = path.join(dataDir, 'config.json');
  const original = await fs.readFile(configPath, 'utf8');
  try {
    const config = JSON.parse(original);
    config.crealityProfile = { userId: '123', name: 'Perfil de prueba', avatarUrl: '', updatedAt: new Date().toISOString() };
    const checkedAt = '2026-10-15T08:00:00.000Z';
    for (const scenario of [
      { authenticated: null, open: false },
      { authenticated: false, open: false },
      { authenticated: true, open: true },
      { authenticated: true, healthClosed: true, open: false }
    ]) {
      config.crealitySession = { authenticated: scenario.authenticated, checkedAt, reason: scenario.authenticated === false ? 'Sesión caducada' : '' };
      config.automationHealth = { state: scenario.healthClosed ? 'paused' : 'active', reasonCode: scenario.healthClosed ? 'LOGIN_REQUIRED' : '', reason: scenario.healthClosed ? 'Sesión caducada' : '' };
      await fs.writeFile(configPath, JSON.stringify(config));
      const integration = await (await fetch(baseUrl + '/api/integration/status')).json();
      assert.equal(integration.session.authenticated, scenario.open);
      assert.equal(integration.session.state, scenario.open ? 'open' : 'closed');
      assert.equal(integration.session.checkedAt, checkedAt);
      assert.equal(integration.session.reason, scenario.open || scenario.authenticated === null ? '' : 'Sesión caducada');
      await page.goto(baseUrl);
      await page.waitForFunction(() => document.querySelector('#creality-session-indicator').title.startsWith('Sesión:'));
      const label = scenario.authenticated === null ? 'Sesión: Sin confirmar' : scenario.open ? 'Sesión: Abierta' : 'Sesión: Cerrada';
      await page.waitForFunction(expected => document.querySelector('#creality-session-indicator').title === expected, label);
      const indicator = page.locator('#creality-session-indicator');
      assert.equal(await indicator.evaluate(element => element.classList.contains('is-open')), scenario.open);
      assert.equal(await indicator.evaluate(element => getComputedStyle(element).backgroundColor), scenario.open ? 'rgb(46, 232, 107)' : 'rgb(255, 64, 87)');
      assert.equal(await indicator.evaluate(element => element.parentElement.id === 'creality-user-avatar'), false);
      assert.match(await page.locator('#creality-user-avatar').getAttribute('aria-label'), scenario.authenticated === null ? /Sesión sin confirmar/ : scenario.open ? /Sesión abierta/ : /Sesión cerrada/);
    }
    assert.deepEqual(errors, []);
  } finally {
    await page.unrouteAll({ behavior: 'wait' });
    await page.close();
    await fs.writeFile(configPath, original);
  }
});

test('el aviso de migración enlaza a Logs sin reanudar hasta pulsar el botón', async () => {
  const configPath = path.join(dataDir, 'config.json');
  const original = await fs.readFile(configPath, 'utf8');
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  let resumes = 0;
  page.on('request', request => { if (request.url().endsWith('/api/automation/resume')) resumes++; });
  try {
    const config = JSON.parse(original);
    config.setup.assistantCompleted = true;
    for (const task of Object.values(config.tasks)) task.enabled = false;
    requireMigrationReview(config, 'local_cc_tools');
    // Reproduce installations that still have the old persisted warning.
    config.automationHealth.reason = 'Datos migrados. Revisa el perfil, las programaciones y las entregas antes de pulsar Reanudar automatizaciones.';
    await fs.writeFile(configPath, JSON.stringify(config));
    await page.route('**/*', route => route.request().url().startsWith(baseUrl) ? route.continue() : route.abort());
    for (const pattern of ['**/api/creality/profile/refresh', '**/api/progress/refresh', '**/api/points/**', '**/api/shop/**']) {
      await page.route(pattern, route => route.fulfill({ json: { ok: false } }));
    }
    await page.goto(baseUrl);
    await page.waitForFunction(() => document.querySelector('#creality-session-indicator').title.startsWith('Sesión:'));
    // The button is triangular: its bounding-box center is on the clipped edge.
    await page.locator('#open-comments-config').click({ position: { x: 50, y: 50 } });
    await page.locator('#run-comments-now').click();
    const link = page.locator('#progress-message a');
    await link.waitFor();
    assert.equal(await link.innerText(), 'Logs');
    assert.match(await page.locator('#progress-message').innerText(), /Una vez revisado, puedes ir a Logs y pulsar «Reanudar automatizaciones»/);
    if (process.env.CCTOOLS_TEST_SCREENSHOTS) await page.screenshot({ path: path.join(process.env.CCTOOLS_TEST_SCREENSHOTS, '1.0.55-migration-warning.png') });
    await link.click();
    assert.equal(await page.locator('#run-progress-modal').isVisible(), false);
    assert.equal(await page.locator('#view-logs').isVisible(), true);
    const resume = page.locator('[data-action="resume-automations"]');
    assert.equal(await resume.isVisible(), true);
    assert.equal(resumes, 0);
    assert.equal(JSON.parse(await fs.readFile(configPath, 'utf8')).migrationReview.required, true);
    await resume.click();
    await page.waitForFunction(() => !document.querySelector('[data-action="resume-automations"]'));
    assert.equal(resumes, 1);
    const saved = JSON.parse(await fs.readFile(configPath, 'utf8'));
    assert.equal(saved.migrationReview.required, false);
    assert.ok(saved.migrationReview.reviewedAt);
    assert.equal(saved.automationHealth.state, 'active');
    assert.deepEqual(errors, []);
  } finally {
    await page.close();
    await fs.writeFile(configPath, original);
  }
});

test('la papelera oculta pedidos solo localmente y muestra puntos sin decimales', async () => {
  const configPath = path.join(dataDir, 'config.json');
  const original = await fs.readFile(configPath, 'utf8');
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  const makeOrder = (id, status, statusKind) => ({ id, title: 'Pedido ' + id, status, statusKind, statusKey: id, points: 17.6, quantity: 1 });
  try {
    const config = JSON.parse(original);
    config.setup.assistantCompleted = true;
    for (const task of Object.values(config.tasks)) task.enabled = false;
    config.shopOrders = { items: [makeOrder('available','Disponible','available'), makeOrder('cancelled','Cancelado','neutral'), makeOrder('pending','Pendiente','pending')] };
    await fs.writeFile(configPath, JSON.stringify(config));
    await page.route('**/*', route => route.request().url().startsWith(baseUrl) ? route.continue() : route.abort());
    for (const pattern of ['**/api/creality/profile/refresh', '**/api/progress/refresh', '**/api/points/**']) {
      await page.route(pattern, route => route.fulfill({ json: { ok: false } }));
    }
    await page.route('**/api/shop/**', async route => {
      if (route.request().url().endsWith('/dismiss')) return route.continue();
      const status = await (await fetch(baseUrl + '/api/status')).json();
      return route.fulfill({ json: { ok: true, orders: status.config.shopOrders, products: [] } });
    });
    await page.goto(baseUrl);
    await page.waitForFunction(() => document.querySelector('#creality-session-indicator').title.startsWith('Sesión:'));
    await page.locator('#points-counter').click();
    await page.locator('[data-dismiss-shop-order="available"]').waitFor();
    assert.equal(await page.locator('[data-dismiss-shop-order]').count(), 2);
    assert.match(await page.locator('.points-shop-order-price').first().innerText(), /18 puntos/);
    await page.locator('[data-dismiss-shop-order="available"]').click();
    await page.waitForFunction(() => !document.querySelector('[data-dismiss-shop-order="available"]'));
    const saved = JSON.parse(await fs.readFile(configPath, 'utf8'));
    const hidden = saved.shopOrders.items.find(order => order.id === 'available');
    assert.equal(hidden.archived, true);
    assert.equal(hidden.points, 17.6);
    const rejected = await fetch(baseUrl + '/api/shop/orders/pending/dismiss', { method: 'PATCH' });
    assert.equal(rejected.status, 404);
    assert.equal((await rejected.json()).error, 'SHOP_ORDER_NOT_DISMISSIBLE');
    await page.reload();
    await page.waitForFunction(() => document.querySelector('#creality-session-indicator').title.startsWith('Sesión:'));
    await page.locator('#points-counter').click();
    await page.locator('[data-dismiss-shop-order="cancelled"]').waitFor();
    assert.equal(await page.locator('[data-dismiss-shop-order="available"]').count(), 0);
    assert.deepEqual(errors, []);
  } finally {
    await page.close();
    await fs.writeFile(configPath, original);
  }
});

test('limpieza con confirmación recalcula estadísticas sin borrar el historial operativo', async()=>{
 const page=await browser.newPage();
 await page.route('**/*',r=>r.request().url().startsWith(baseUrl)?r.continue():r.abort());
 await page.route('**/api/status?*',async r=>{const response=await r.fetch();const status=await response.json();status.config.setup.assistantCompleted=true;await r.fulfill({json:status});});
 for(const pattern of ['**/api/creality/profile/refresh','**/api/progress/refresh','**/api/points/**','**/api/shop/**'])await page.route(pattern,r=>r.fulfill({json:{ok:false}}));
 try {
  await page.goto(baseUrl);
  await page.waitForFunction(()=>document.querySelector('#creality-session-indicator').title.startsWith('Sesión:'));
  await page.locator('#creality-user-avatar').click();await page.locator('#creality-menu-logs').click();
  const before=JSON.parse(await fs.readFile(path.join(dataDir,'runs.json'),'utf8'));
  page.once('dialog',d=>d.dismiss());await page.locator('#clear-logs-all').click();
  assert.deepEqual(JSON.parse(await fs.readFile(path.join(dataDir,'runs.json'),'utf8')),before);
  page.once('dialog',d=>d.accept());await page.locator('#clear-logs-24h').click();
  await page.waitForFunction(()=>document.querySelector('#runs').textContent.includes('Todavía no hay ejecuciones'));
  const status=await (await fetch(baseUrl+'/api/status')).json();assert.equal(status.healthMetrics.attempts,0);
  const retained=JSON.parse(await fs.readFile(path.join(dataDir,'runs.json'),'utf8'));assert.equal(retained.length,before.length);assert.ok(retained.every(r=>r.logClearedAt));
  page.once('dialog',d=>d.accept());await page.locator('#clear-logs-all').click();
  await page.waitForFunction(()=>!document.querySelector('#clear-logs-all').disabled);
  assert.equal((await(await fetch(baseUrl+'/api/runs')).json()).total,0);
 } finally {await page.close();}
});

test('la tarjeta de comentarios refresca la última ejecución al llegar el 1/1 sin recargar', async () => {
  const page = await browser.newPage();
  const status = await (await fetch(baseUrl + '/api/status')).json();
  status.config.setup.assistantCompleted = true;
  const comments = status.config.tasks.comments;
  comments.lastRunAt = '2026-12-08T10:56:38Z';
  comments.lastStatus = 'failed';
  status.dailyLimits.comments = 1;
  status.dailyCounters.comments = 0;
  let release;
  const waiting = new Promise(resolve => { release = resolve; });
  try {
    await page.route('**/*', route => route.request().url().startsWith(baseUrl) ? route.continue() : route.abort());
    await page.route('**/api/status*', route => route.fulfill({ json: status }));
    await page.route('**/api/progress/refresh*', async route => {
      await waiting;
      return route.fulfill({ json: { ok: true } });
    });
    await page.goto(baseUrl);
    const last = page.locator('#comments-last-run');
    await page.waitForSelector('#comments-last-run.is-error', { state: 'attached' });
    const originalTime = await last.textContent();
    comments.lastStatus = 'success';
    status.dailyCounters.comments = 1;
    release();
    await page.waitForSelector('#comments-last-run.is-success', { state: 'attached' });
    assert.equal(await last.textContent(), originalTime);
    assert.equal(await page.locator('#comments-daily-badge').textContent(), '1/1');
  } finally { release(); await page.close(); }
});

test('Planificación filtra Hecho para brillar con la hora de la tarjeta', async () => {
  const {createHash} = await import('node:crypto');
  const configPath = path.join(dataDir,'config.json');
  const original = await fs.readFile(configPath,'utf8');
  const page = await browser.newPage();
  try {
    const config = JSON.parse(original);
    config.setup.assistantCompleted = true;
    config.crealityProfile.userId = 'shine-plan-test';
    config.timezone = 'Europe/Madrid';
    const dir = path.join(dataDir,'made-to-shine');
    await fs.mkdir(dir,{recursive:true});
    const key = createHash('sha256').update(config.crealityProfile.userId).digest('hex');
    const next = Date.now() + 3600000;
    await fs.writeFile(path.join(dir,key+'.json'),JSON.stringify({
      enabled:true, next, votingEnd:next+86400000
    }));
    await fs.writeFile(configPath,JSON.stringify(config));
    await page.route('**/*',route=>route.request().url().startsWith(baseUrl)?route.continue():route.abort());
    await page.route('**/api/progress/refresh*',route=>route.fulfill({json:{ok:true}}));
    await page.goto(baseUrl);
    // Wait for the campaign response and the initial layout before opening the schedule.
    await page.waitForFunction(() => /\d{2}:\d{2}/.test(document.querySelector('#shine-next').textContent));
    await page.locator('#nav-schedule').click();
    await page.locator('#schedule-task-filter').selectOption('madeToShine');
    const row=page.locator('.schedule-item.schedule-madeToShine.schedule-pending');
    await row.waitFor();
    assert.match(await row.textContent(), /Hecho para brillar/);
    const time=await row.locator('.schedule-time strong').textContent();
    assert.ok((await page.locator('#shine-next').textContent()).includes(time));
    assert.equal(await page.locator('.schedule-item').count(),1);
    const status=await (await fetch(baseUrl+'/api/status')).json();
    assert.equal(Date.parse(status.nextExecutions.madeToShine),next);
  } finally {
    await page.close();
    await fs.writeFile(configPath,original);
  }
});

test('Ajustes de módulos guarda la visibilidad y refresca las tarjetas al comprobar ahora', async()=>{
  const configPath = path.join(dataDir,'config.json');
  const original = await fs.readFile(configPath,'utf8');
  const page = await browser.newPage();
  try {
    const config=JSON.parse(original);
    config.setup.assistantCompleted=true;
    config.crealityProfile.userId='catalog-test';
    config.tasks.comments.enabled=false;
    config.dailyProgress.catalog={userId:'catalog-test',entries:{comments:{limit:0,missingDays:2}}};
    await fs.writeFile(configPath,JSON.stringify(config));
    await page.route('**/*',route=>route.request().url().startsWith(baseUrl)?route.continue():route.abort());
    await page.route('**/api/made-to-shine',route=>route.fulfill({json:{ok:true,ended:true,enabled:false}}));
    await page.route('**/api/progress/refresh*',route=>route.fulfill({json:{ok:true}}));
    await page.goto(baseUrl);
    const card=page.locator('.tool-card').filter({has:page.locator('#comments-daily-badge')});
    await page.waitForFunction(()=>document.querySelector('#comments-daily-badge').closest('article').hidden);
    await page.locator('#creality-user-avatar').click();
    await page.locator('#creality-menu-settings').click();
    await page.locator('[data-tab="modules"]').click();
    const checkbox=page.locator('#hide-unavailable-modules');
    assert.equal(await checkbox.isChecked(),true);
    const rating=page.locator('#ratemake-card');
    await page.waitForFunction(()=>document.querySelector('#shine-card').hidden);
    assert.equal(await rating.evaluate(el=>el.hidden),true);
    await checkbox.uncheck();
    await page.waitForFunction(()=>!document.querySelector('#comments-daily-badge').closest('article').hidden);
    assert.equal(await page.locator('#shine-card').evaluate(el=>el.hidden),false);
    assert.equal(await page.locator('#shine-mode').textContent(),'Finalizada');
    assert.equal(await page.locator('#shine-card h2').textContent(),'Hecho para brillar');
    assert.match(await page.locator('#shine-card').textContent(),/Made to Shine - Creality Cloud Awards/);
    assert.equal(await page.locator('#shine-enable').evaluate(el=>el.hidden),true);
    assert.match(await card.locator('.cc-task-unavailable').textContent(),/tarea no disponible/);
    const persisted=await (await fetch(baseUrl+'/api/status')).json();
    assert.equal(persisted.config.hideUnavailableModules,false);
    assert.match(await rating.locator('.cc-task-unavailable').textContent(),/sin comprobar/);
    assert.equal(persisted.config.tasks.comments.enabled,false);
    let attempts=0;
    await page.route('**/api/progress/check-modules',async route=>{
      attempts++;
      if(attempts===1)return route.fulfill({status:409,json:{ok:false,busy:true}});
      const current=JSON.parse(await fs.readFile(configPath,'utf8'));
      current.dailyProgress.catalog.entries.comments={limit:1,missingDays:0};
      current.dailyProgress.catalog.entries.rateMake={limit:0,missingDays:1};
      await fs.writeFile(configPath,JSON.stringify(current));
      return route.fulfill({json:{ok:true,message:'Comprobación completada.'}});
    });
    const check=page.locator('#check-daily-modules');
    await check.click();
    await page.waitForFunction(()=>document.querySelector('#module-check-status').textContent.includes('en curso'));
    await check.click();
    await page.waitForFunction(()=>document.querySelector('#module-check-status').textContent.includes('completada'));
    assert.equal(await card.locator('.cc-task-unavailable').count(),0);
    assert.equal(await page.locator('#comments-daily-badge').textContent(),'0/1');
    assert.equal(attempts,2);
    await page.locator('#nav-home').click();
    assert.equal(await rating.isVisible(),true);
    assert.match(await rating.locator('.cc-task-unavailable').innerText(),/tarea no disponible en CC/);
    assert.equal(await page.locator('#ratemake-enabled').isDisabled(),true);
    assert.equal(await page.locator('#open-ratemake-config').isDisabled(),true);
    assert.equal(await page.locator('#ratemake-card-warning').isVisible(),false);
    await page.reload();
    await rating.waitFor({state:'visible'});
    assert.equal(await page.locator('#ratemake-daily-badge').innerText(),'En pausa');
  } finally {await page.close();await fs.writeFile(configPath,original);}
});
