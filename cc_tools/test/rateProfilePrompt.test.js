import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const source = fs.readFileSync(new URL('../public/assets/app.js', import.meta.url), 'utf8');
const start = source.indexOf('async function ensureDesignProfilesChecked()');
const end = source.indexOf('fields.rateMakeEnabled.addEventListener', start);
async function run(decision, available = 3) {
  const requests = [];
  const context = vm.createContext({
    api: async (path, options) => {
      requests.push({ path, options });
      return options ? { ok: true, pending: 600 } : { ok: true, pending: 620, total: 681, available };
    },
    askRateProfileCheck: async () => decision,
    toast: () => {}, loadDesigns: async () => {}
  });
  vm.runInContext(source.slice(start, end), context);
  return { result: await vm.runInContext('ensureDesignProfilesChecked()', context), requests };
}

test('continúa con perfiles disponibles sin comprobar los 620 pendientes', async () => {
  const { result, requests } = await run('continue');
  assert.equal(result, true);
  assert.equal(requests.length, 1);
  assert.equal(requests[0].options, undefined);
});

test('comprobar requiere acción explícita y se limita a un lote sin iniciar impresión', async () => {
  const { result, requests } = await run('check', 0);
  assert.equal(result, false);
  assert.equal(requests.length, 2);
  assert.equal(requests[1].options.body.limit, 20);
});

test('cancelar o no disponer de perfiles no inicia comprobaciones', async () => {
  for (const decision of ['cancel', 'continue']) {
    const { result, requests } = await run(decision, 0);
    assert.equal(result, false);
    assert.equal(requests.length, 1);
  }
});
