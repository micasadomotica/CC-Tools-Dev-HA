import test from 'node:test';
import assert from 'node:assert/strict';
import {
  isNavigationTimeout,
  navigateToCrealityPage,
  sameNavigationTarget
} from '../src/crealityNavigation.js';

test('compara el destino conservando los parámetros solicitados', () => {
  assert.equal(
    sameNavigationTarget(
      'https://www.crealitycloud.com/es/incentive-points?thirdType=earn-points&source=task',
      'https://www.crealitycloud.com/es/incentive-points?thirdType=earn-points'
    ),
    true
  );
  assert.equal(
    sameNavigationTarget(
      'https://www.crealitycloud.com/es/incentive-points?thirdType=earn-points',
      'https://www.crealitycloud.com/es/model-detail/example'
    ),
    false
  );
});

test('acepta una navegación lenta cuando el documento solicitado ya está disponible', async () => {
  const target = 'https://www.crealitycloud.com/es/incentive-points?thirdType=earn-points';
  const timeout = new Error('page.goto: Timeout 45000ms exceeded.');
  const page = {
    goto: async () => { throw timeout; },
    url: () => target,
    locator: () => ({ first: () => ({ isVisible: async () => true }) }),
    waitForTimeout: async () => {}
  };

  await assert.doesNotReject(() => navigateToCrealityPage(page, target));
  assert.equal(isNavigationTimeout(timeout), true);
});

test('issue 37: acepta cambios de idioma sin cambiar la página ni sus parámetros', () => {
  const origin = 'https://www.crealitycloud.com';
  for (const prefix of ['', '/es', '/en', '/fr', '/pt-BR', '/zh-HK']) {
    const actual = `${origin}${prefix}/incentive-points?thirdType=earn-points&source=task`;
    const expected = `${origin}/es/incentive-points?thirdType=earn-points`;
    assert.equal(sameNavigationTarget(actual, expected), true);
    assert.equal(sameNavigationTarget(expected, actual.replace('&source=task', '')), true);
  }
  for (const actual of [
    `${origin}/incentive-points?thirdType=other`, `${origin}/incentive-points`,
    `${origin}/fr/model-detail/another?thirdType=earn-points`,
    `${origin}/login?thirdType=earn-points`, `${origin}/unknown/incentive-points?thirdType=earn-points`,
    'https://example.com/incentive-points?thirdType=earn-points',
    'http://www.crealitycloud.com/incentive-points?thirdType=earn-points'
  ]) assert.equal(sameNavigationTarget(actual, `${origin}/es/incentive-points?thirdType=earn-points`), false);
  assert.equal(sameNavigationTarget('https://example.com/es/page', 'https://example.com/page'), false);
  assert.equal(sameNavigationTarget(`${origin}/fr/model-detail/2`, `${origin}/es/model-detail/1`), false);
});

test('issue 37: no repite la navegación tras una redirección de idioma, también con timeout', async () => {
  for (const timedOut of [false, true]) {
    let calls = 0;
    const page = {
      goto: async () => { calls++; if (timedOut) throw new Error('page.goto: Timeout 45000ms exceeded.'); },
      url: () => 'https://www.crealitycloud.com/incentive-points?thirdType=earn-points',
      locator: () => ({ first: () => ({ isVisible: async () => true }) }),
      waitForTimeout: async () => assert.fail('No debe reintentar la página correcta')
    };
    await navigateToCrealityPage(page, 'https://www.crealitycloud.com/es/incentive-points?thirdType=earn-points');
    assert.equal(calls, 1);
  }
});

test('reintenta con commit si el primer intento permanece en la página anterior', async () => {
  const target = 'https://www.crealitycloud.com/es/model-detail/example';
  let current = 'https://www.crealitycloud.com/es/incentive-points?thirdType=earn-points';
  const calls = [];
  const page = {
    goto: async (_url, options) => {
      calls.push(options.waitUntil);
      if (calls.length === 2) current = target;
    },
    url: () => current,
    waitForTimeout: async () => {}
  };

  await navigateToCrealityPage(page, target);
  assert.deepEqual(calls, ['domcontentloaded', 'commit']);
});
