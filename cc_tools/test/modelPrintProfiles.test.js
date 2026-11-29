import test from 'node:test';
import assert from 'node:assert/strict';
import {
  designPrintProfileState,
  parseModelPrintProfiles,
  profileIsRated,
  profileSupportsPrinter
} from '../src/modelPrintProfiles.js';
import { designsNeedingProfileCheck } from '../src/designPrintProfileCheck.js';

// Shape of window.__NUXT__.data on a model-detail page (gardening-markers, 29/11/2026).
const nuxtData = {
  'model-info_gardening-markers': { result: {} },
  '3mf-all-printers_66325bab8e22f8a77fe46033': { code: 0, result: { list: [] } },
  '3mf-list_66325bab8e22f8a77fe46033': {
    list: [
      {
        id: '68d5ee2f83d43506bb2dcd96',
        secondName: 'capa de 0.2mm, 3 paredes, 15% de relleno',
        printerName: 'Creality Hi',
        pInternalName: 'F018',
        supportMachineInternalNames: '["F039","F018","F001","F004"]',
        isCanPrint: true,
        score: 4.5,
        selfScore: 0
      },
      {
        id: 'second-profile',
        secondName: '0.28mm layer, 2 walls, 10% infill',
        printerName: 'K2 Plus',
        pInternalName: 'F008',
        supportMachineInternalNames: '["F008"]',
        isCanPrint: true,
        score: 0,
        selfScore: 5
      }
    ]
  }
};

test('lee los perfiles de impresión del payload de Nuxt de la página del modelo', () => {
  const profiles = parseModelPrintProfiles(nuxtData);
  assert.equal(profiles.length, 2);
  assert.deepEqual(profiles[0], {
    id: '68d5ee2f83d43506bb2dcd96',
    summary: 'capa de 0.2mm, 3 paredes, 15% de relleno',
    printerName: 'Creality Hi',
    printerInternalName: 'F018',
    supportInternalNames: ['F039', 'F018', 'F001', 'F004'],
    canPrint: true,
    score: 4.5,
    selfScore: 0
  });
});

test('sin payload devuelve null (sin comprobar) y sin perfiles devuelve una lista vacía', () => {
  assert.equal(parseModelPrintProfiles(null), null);
  assert.equal(parseModelPrintProfiles({ 'model-info_x': {} }), null);
  assert.deepEqual(parseModelPrintProfiles({ '3mf-list_abc': { list: [] } }), []);
});

test('un perfil es compatible con la Ender-3 V3 si su lista de impresoras incluye F001', () => {
  const [hi, k2] = parseModelPrintProfiles(nuxtData);
  assert.equal(profileSupportsPrinter(hi), true);
  assert.equal(profileSupportsPrinter(k2), false);
  assert.equal(profileSupportsPrinter({ ...hi, canPrint: false }), false);
});

test('un perfil está valorado por selfScore o por estar en la lista local de valorados', () => {
  const [hi, k2] = parseModelPrintProfiles(nuxtData);
  assert.equal(profileIsRated(hi), false);
  assert.equal(profileIsRated(k2), true);
  assert.equal(profileIsRated(hi, [hi.id]), true);
});

test('solo se comprueban los diseños descargados con URL y sin perfiles leídos', () => {
  const pending = designsNeedingProfileCheck([
    { id: 'a', url: 'https://www.crealitycloud.com/es/model-detail/a', printProfiles: null },
    { id: 'b', url: 'https://www.crealitycloud.com/es/model-detail/b', printProfiles: [] },
    { id: 'c', url: 'https://www.crealitycloud.com/es/model-detail/c', indexedOnly: true },
    { id: 'd', url: '' },
    { id: 'e', url: 'https://www.crealitycloud.com/es/model-detail/e' }
  ]);
  assert.deepEqual(pending.map((design) => design.id), ['a', 'e']);
});

test('estado del perfil de un diseño para la columna de la tabla', () => {
  const [hi, k2] = parseModelPrintProfiles(nuxtData);
  assert.equal(designPrintProfileState({}), 'unknown');
  assert.equal(designPrintProfileState({ printProfiles: null }), 'unknown');
  assert.equal(designPrintProfileState({ printProfiles: [] }), 'none');
  assert.equal(designPrintProfileState({ printProfiles: [hi] }), 'available');
  assert.equal(designPrintProfileState({ printProfiles: [hi, k2] }), 'rated');
  assert.equal(designPrintProfileState({ printProfiles: [hi], ratedProfileIds: [hi.id] }), 'rated');
});
