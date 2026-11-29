import test from 'node:test';
import assert from 'node:assert/strict';
import { designIsCompleted, designProfileCompleted } from '../src/designCompletion.js';
import { splitFavoriteAuthorDesigns } from '../src/designSearch.js';

const ender = (id, myScore = 0) => ({ id, supportInternalNames: ['F001'], canPrint: true, score: myScore, myScore });
const k2Only = (id, myScore = 0) => ({ id, supportInternalNames: ['F008'], canPrint: true, score: myScore, myScore });

const allGreen = {
  likeCompleted: true,
  collectionCompleted: true,
  commentCompleted: true,
  boostCount: 1,
  printProfiles: [ender('a', 5)]
};

const F001 = ['F001'];

test('un diseño con todas las columnas en verde está completado', () => {
  assert.equal(designIsCompleted(allGreen, F001), true);
});

test('falta cualquier columna: no está completado', () => {
  for (const field of ['likeCompleted', 'collectionCompleted', 'commentCompleted']) {
    assert.equal(designIsCompleted({ ...allGreen, [field]: false }, F001), false, field);
  }
  assert.equal(designIsCompleted({ ...allGreen, boostCount: 0 }, F001), false);
  assert.equal(designIsCompleted({ ...allGreen, indexedOnly: true }, F001), false);
});

test('perfil: sin perfiles cuenta como completo; sin comprobar, no', () => {
  assert.equal(designProfileCompleted({ printProfiles: [] }), true);
  assert.equal(designProfileCompleted({ printProfiles: null }), false);
  assert.equal(designProfileCompleted({}), false);
});

test('perfil: hace falta una valoración tuya y ningún perfil de la impresora elegida sin valorar', () => {
  assert.equal(designProfileCompleted({ printProfiles: [ender('a')] }, F001), false);
  assert.equal(designProfileCompleted({ printProfiles: [ender('a', 5), ender('b')] }, F001), false);
  assert.equal(designProfileCompleted({ printProfiles: [ender('a', 5), k2Only('b')] }, F001), true);
  assert.equal(designProfileCompleted({ printProfiles: [ender('a')], ratedProfileIds: ['a'] }, F001), true);
  // Con una K2 Plus (F008) elegida, el perfil sin valorar de K2 Plus impide borrar.
  assert.equal(designProfileCompleted({ printProfiles: [ender('a', 5), k2Only('b')] }, ['F008']), false);
});

test('sin impresora gen2 elegida no se borran diseños con perfil, sí los que no tienen', () => {
  assert.equal(designProfileCompleted({ printProfiles: [ender('a', 5)] }, []), false);
  assert.equal(designIsCompleted({ ...allGreen, printProfiles: [] }, []), true);
});

test('los diseños de autores favoritos se separan del resto conservando el orden', () => {
  const designs = [
    { id: '1', ownerUserId: '10' },
    { id: '2', ownerUserId: '20' },
    { id: '3', favoriteProfileId: '10' },
    { id: '4' }
  ];
  const { favorite, others } = splitFavoriteAuthorDesigns(designs, [{ userId: '10' }]);
  assert.deepEqual(favorite.map((design) => design.id), ['1', '3']);
  assert.deepEqual(others.map((design) => design.id), ['2', '4']);
  assert.deepEqual(splitFavoriteAuthorDesigns(designs, []).favorite, []);
});
