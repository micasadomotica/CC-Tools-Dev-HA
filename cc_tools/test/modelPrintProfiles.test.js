import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import vm from 'node:vm';
import {
  applyOwnRatings,
  designPrintProfileStar,
  parseModelPrintProfilePayload,
  parseModelPrintProfiles,
  profileIsRated,
  profileRatedByMe,
  profileSupportsPrinter
} from '../src/modelPrintProfiles.js';
import {
  designsNeedingProfileCheck,
  designsToRecheckRatings,
  profileCheckDesigns,
  selectProfileCheckTargets
} from '../src/designPrintProfileCheck.js';

const MY_USER_ID = '8028760638';

test('no inicia la valoración si la comprobación deja pendientes sin avanzar', async () => {
  const source = await fs.readFile(new URL('../public/assets/app.js', import.meta.url), 'utf8');
  const start = source.indexOf('async function ensureDesignProfilesChecked()');
  const end = source.indexOf("fields.rateMakeEnabled.addEventListener", start);
  for (const checked of [0, 3]) {
    const messages = [];
    let calls = 0;
    const context = vm.createContext({
      askRateProfileCheck: async () => 'check', toast: text => messages.push(text),
      api: async (_url, options) => {
        calls++;
        assert.ok(calls <= 2, 'no repite indefinidamente el mismo lote');
        return options ? { ok: true, checked, pending: 5 } : { ok: true, pending: 5, total: 10 };
      }
    });
    vm.runInContext(source.slice(start, end), context);
    assert.equal(await context.ensureDesignProfilesChecked(), false);
    assert.equal(messages.at(-1), 'Comprobación terminada.');
    assert.equal(calls, 2);
  }
});

test('la comprobación explícita revisa un lote y no inicia la valoración', async () => {
  const source = await fs.readFile(new URL('../public/assets/app.js', import.meta.url), 'utf8');
  const start = source.indexOf('async function ensureDesignProfilesChecked()');
  const end = source.indexOf("fields.rateMakeEnabled.addEventListener", start);
  assert.ok(start >= 0 && end > start);
  const requests = [];
  const context = vm.createContext({
    askRateProfileCheck: async () => 'check', toast: () => {},
    api: async (url, options) => {
      requests.push({ url, options });
      return options ? { ok: true, checked: 1, pending: 0 } : { ok: true, pending: 1, total: 10 };
    }
  });
  vm.runInContext(source.slice(start, end), context);
  assert.equal(await context.ensureDesignProfilesChecked(), false);
  assert.equal(requests[0].url, '/api/designs/print-profiles/pending');
  assert.equal(requests[1].url, '/api/designs/print-profiles/check');
  assert.equal(requests[1].options.method, 'POST');
  assert.equal(JSON.stringify(requests[1].options.body), '{"limit":20}');
});

test('cancelar o ir a diseños no inicia la comprobación ni continúa la valoración', async () => {
  const source = await fs.readFile(new URL('../public/assets/app.js', import.meta.url), 'utf8');
  const start = source.indexOf('async function ensureDesignProfilesChecked()');
  const end = source.indexOf("fields.rateMakeEnabled.addEventListener", start);
  for (const decision of ['cancel', 'designs']) {
    const requests = [], navigation = [];
    const context = vm.createContext({
      toast: () => {},
      fields: { rateMakeConfigModal: { hidden: false } },
      askRateProfileCheck: async details => {
        assert.equal(details.pending, 678);
        assert.equal(details.total, 900);
        return decision;
      },
      showView: view => navigation.push(view),
      loadDesigns: async page => navigation.push(page),
      api: async url => { requests.push(url); return { ok: true, pending: 678, total: 900 }; }
    });
    vm.runInContext(source.slice(start, end), context);
    assert.equal(await context.ensureDesignProfilesChecked(), false);
    assert.deepEqual(requests, ['/api/designs/print-profiles/pending']);
    assert.deepEqual(navigation, decision === 'designs' ? ['designs', 1] : []);
    assert.equal(context.fields.rateMakeConfigModal.hidden, decision === 'designs');
  }
});

test('la comprobación manual limita el lote al grupo y mantiene todos por defecto para Valorar perfil impresión', () => {
  const records = Array.from({ length: 50 }, (_, i) => ({
    id: String(i), url: `https://www.crealitycloud.com/es/model-detail/${i}`,
    ownerUserId: i % 2 ? 'other' : 'fav'
  }));
  const favorites = [{ userId: 'fav' }];
  const favoriteGroup = profileCheckDesigns(records, favorites, 'favorites');
  const rest = profileCheckDesigns(records, favorites, 'others');
  assert.equal(designsNeedingProfileCheck(favoriteGroup).length, 25);
  assert.equal(designsNeedingProfileCheck(rest).length, 25);
  assert.ok(selectProfileCheckTargets(favoriteGroup).every(d => d.ownerUserId === 'fav'));
  assert.equal(selectProfileCheckTargets(favoriteGroup).length, 20);
  assert.ok(selectProfileCheckTargets(rest).every(d => d.ownerUserId === 'other'));
  assert.equal(profileCheckDesigns(records, favorites), records);
  assert.equal(profileCheckDesigns(records, favorites, 'all'), records);
  assert.deepEqual(profileCheckDesigns(records, [], 'favorites'), []);
  assert.deepEqual(profileCheckDesigns(records, [], 'others'), records);
  assert.deepEqual(profileCheckDesigns([{ favoriteProfileId: 'fav' }], favorites, 'favorites'), [{ favoriteProfileId: 'fav' }]);
  assert.throws(() => profileCheckDesigns(records, favorites, 'invalid'), { code: 'INVALID_PROFILE_CHECK_SCOPE' });
});

// Shape of window.__NUXT__.data on a model-detail page («Marco Embellecedor Mando Kosner», 29/11/2026).
const nuxtData = {
  'model-info_kosner-control-trim-frame': { result: {} },
  '3mf-all-printers_6ad541316418247fd752d183': { code: 0, result: { list: [] } },
  '3mf-list_6ad541316418247fd752d183': {
    list: [
      {
        id: '6ad541316418247fd752d186',
        secondName: '0.2mm layer, 2 walls, 15% infill',
        printerName: 'K2 Plus',
        pInternalName: 'F008',
        supportMachineInternalNames: '["F039","F008","F001"]',
        isCanPrint: true,
        score: 5,
        selfScore: 5
      },
      {
        id: '6b0b4d2e7493b2a8e36e9900',
        secondName: '0.28mm layer, 2 walls, 10% infill',
        printerName: 'Ender-3 V3',
        pInternalName: 'F001',
        supportMachineInternalNames: '["F001"]',
        isCanPrint: true,
        score: 0,
        selfScore: 0
      }
    ]
  }
};

// Items of /api/cxy/comment/modelFeedList for that model (trimmed).
const feed = [
  { comment: { userId: 8028760638, id3mf: '6ad541316418247fd752d186', avgScore: 5 } },
  { comment: { userId: 6222394837, id3mf: '', avgScore: 0 } }
];

test('lee los perfiles de impresión y el modelGroupId del payload de Nuxt', () => {
  const payload = parseModelPrintProfilePayload(nuxtData);
  assert.equal(payload.modelGroupId, '6ad541316418247fd752d183');
  assert.equal(payload.profiles.length, 2);
  assert.deepEqual(payload.profiles[0], {
    id: '6ad541316418247fd752d186',
    summary: '0.2mm layer, 2 walls, 15% infill',
    printerName: 'K2 Plus',
    printerInternalName: 'F008',
    supportInternalNames: ['F039', 'F008', 'F001'],
    canPrint: true,
    plateCount: 0,
    score: 5,
    myScore: 0
  });
});

test('sin payload devuelve null (sin comprobar) y sin perfiles devuelve una lista vacía', () => {
  assert.equal(parseModelPrintProfiles(null), null);
  assert.equal(parseModelPrintProfiles({ 'model-info_x': {} }), null);
  assert.deepEqual(parseModelPrintProfiles({ '3mf-list_abc': { list: [] } }), []);
});

test('la valoración propia sale de las reseñas con el userId del usuario, no de selfScore', () => {
  const [k2, ender] = applyOwnRatings(parseModelPrintProfiles(nuxtData), feed, MY_USER_ID);
  assert.equal(k2.myScore, 5);
  assert.equal(ender.myScore, 0);
  const [otherUser] = applyOwnRatings(parseModelPrintProfiles(nuxtData), feed, '123');
  assert.equal(otherUser.myScore, 0);
});

test('un perfil es compatible con una impresora si su lista de impresoras incluye su código interno', () => {
  const [k2, ender] = parseModelPrintProfiles(nuxtData);
  assert.equal(profileSupportsPrinter(k2, 'F001'), true);
  assert.equal(profileSupportsPrinter(ender, 'F001'), true);
  assert.equal(profileSupportsPrinter(ender, 'F008'), false);
  assert.equal(profileSupportsPrinter(k2, 'F008'), true);
  assert.equal(profileSupportsPrinter({ ...k2, supportInternalNames: ['F008'] }, 'F001'), false);
  assert.equal(profileSupportsPrinter({ ...ender, canPrint: false }, 'F001'), false);
  assert.equal(profileSupportsPrinter(ender, ''), false);
});

test('valorado por alguien (score) y valorado por mí (myScore o lista local)', () => {
  const [k2, ender] = parseModelPrintProfiles(nuxtData);
  assert.equal(profileIsRated(k2), true);
  assert.equal(profileRatedByMe(k2), false);
  assert.equal(profileIsRated(ender), false);
  assert.equal(profileRatedByMe(ender, [ender.id]), true);
});

test('estrella de la columna Perfil: relleno según valoraciones y verde si es mía', () => {
  const profiles = parseModelPrintProfiles(nuxtData);
  const mine = applyOwnRatings(profiles, feed, MY_USER_ID);
  assert.deepEqual(designPrintProfileStar({}), { fill: 'unknown', mine: false });
  assert.deepEqual(designPrintProfileStar({ printProfiles: [] }), { fill: 'none', mine: false });
  assert.deepEqual(designPrintProfileStar({ printProfiles: [profiles[1]] }), { fill: 'empty', mine: false });
  assert.deepEqual(designPrintProfileStar({ printProfiles: profiles }), { fill: 'half', mine: false });
  assert.deepEqual(designPrintProfileStar({ printProfiles: mine }), { fill: 'half', mine: true });
  assert.deepEqual(designPrintProfileStar({ printProfiles: [mine[0]] }), { fill: 'full', mine: true });
});

test('comprueba primero los diseños sin comprobar y luego los que tienen perfiles sin mi valoración', () => {
  const [k2, ender] = applyOwnRatings(parseModelPrintProfiles(nuxtData), feed, MY_USER_ID);
  const url = (id) => `https://www.crealitycloud.com/es/model-detail/${id}`;
  const designs = [
    { id: 'old', url: url('old'), printProfiles: [ender], printProfilesCheckedAt: '2026-11-01T00:00:00Z' },
    { id: 'new', url: url('new'), printProfiles: null },
    { id: 'mine', url: url('mine'), printProfiles: [k2] },
    { id: 'none', url: url('none'), printProfiles: [] },
    { id: 'indexed', url: url('indexed'), indexedOnly: true },
    { id: 'nourl', url: '' },
    { id: 'recent', url: url('recent'), printProfiles: [ender], printProfilesCheckedAt: '2026-11-20T00:00:00Z' }
  ];
  assert.deepEqual(designsNeedingProfileCheck(designs).map((design) => design.id), ['new']);
  assert.deepEqual(designsToRecheckRatings(designs).map((design) => design.id), ['old', 'recent']);
  assert.deepEqual(selectProfileCheckTargets(designs, 2).map((design) => design.id), ['new', 'old']);
});
