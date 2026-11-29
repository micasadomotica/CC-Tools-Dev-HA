import test from 'node:test';
import assert from 'node:assert/strict';
import { profileModelUrl, rateProfileCandidates, selectRateProfileCandidate } from '../src/rateProfileSelection.js';
import { buildProfileRatingPayload } from '../src/rateProfileFlow.js';
import { shouldCheckPendingRateProfile } from '../src/rateProfileMonitor.js';
import { updateNextRunAfterExecution } from '../src/scheduler.js';

const profile = (id, overrides = {}) => ({
  id, summary: `perfil ${id}`, printerInternalName: 'F008', supportInternalNames: ['F008', 'F001'],
  canPrint: true, plateCount: 1, score: 0, myScore: 0, ...overrides
});
const design = (id, printProfiles, overrides = {}) => ({
  id, title: `Diseño ${id}`, url: `https://www.crealitycloud.com/es/model-detail/${id}`,
  downloadedAt: '2026-11-20T10:00:00Z', printProfiles, ...overrides
});

test('solo son candidatos los perfiles compatibles, imprimibles, sin valorar y no descartados', () => {
  const designs = [
    design('a', [profile('compatible'), profile('k2only', { supportInternalNames: ['F008'] })]),
    design('b', [profile('rated', { myScore: 5 }), profile('locallyRated')], { ratedProfileIds: ['locallyRated'] }),
    design('c', [profile('noPrint', { canPrint: false }), profile('skipped')]),
    design('d', null),
    design('e', [profile('indexed')], { indexedOnly: true })
  ];
  const ids = rateProfileCandidates(designs, { internalName: 'F001', skippedProfileIds: ['skipped'] })
    .map((candidate) => candidate.profile.id);
  assert.deepEqual(ids, ['compatible']);
  assert.deepEqual(rateProfileCandidates(designs, { internalName: '' }), []);
});

test('orden: hecho para la impresora, una placa, autor favorito y más reciente', () => {
  const designs = [
    design('old', [profile('multi', { plateCount: 4 })], { downloadedAt: '2026-11-01T00:00:00Z' }),
    design('new', [profile('recent')], { downloadedAt: '2026-11-25T00:00:00Z' }),
    design('fav', [profile('favorite')], { ownerUserId: '99', downloadedAt: '2026-11-02T00:00:00Z' }),
    design('made', [profile('madeForEnder', { printerInternalName: 'F001', plateCount: 3 })])
  ];
  const ids = rateProfileCandidates(designs, { internalName: 'F001', favorites: [{ userId: '99' }] })
    .map((candidate) => candidate.profile.id);
  assert.deepEqual(ids, ['madeForEnder', 'favorite', 'recent', 'multi']);
  assert.equal(selectRateProfileCandidate(designs, { internalName: 'F001' }).profile.id, 'madeForEnder');
});

test('la URL del modelo abre el perfil elegido', () => {
  const url = profileModelUrl(design('tetra-boxes', []), '691f3dbf9ede8e22c7cb6b55');
  assert.equal(new URL(url).searchParams.get('profileId'), '691f3dbf9ede8e22c7cb6b55');
  assert.match(url, /\/model-detail\/tetra-boxes/);
});

test('la valoración se envía como la captura de la web: 5 estrellas, modelo y printId', () => {
  assert.deepEqual(buildProfileRatingPayload({
    printId: '6b0c558e7493b2a8e3753c4b', modelGroupId: '67d68fc8a91322a91db4bf6b', printerInternalName: 'F021'
  }), {
    item: {
      avgScore: 5, content: '', pictures: [], targetId: '67d68fc8a91322a91db4bf6b', type: 1, contentItems: [],
      printerInfo: { id: 0, name: '', internalName: 'F021', wikiUrl: '', workbenchEntries: [] }, topScore: 0
    },
    printId: '6b0c558e7493b2a8e3753c4b'
  });
});

test('el monitor solo comprueba una impresión pendiente lanzada hace al menos 10 minutos', () => {
  const now = new Date('2026-11-29T12:00:00Z');
  const withPending = (launchedAt) => ({ tasks: { rateMake: { pending: { taskId: 't1', launchedAt } } } });
  assert.equal(shouldCheckPendingRateProfile({ tasks: { rateMake: { pending: null } } }, now), false);
  assert.equal(shouldCheckPendingRateProfile(withPending('2026-11-29T11:55:00Z'), now), false);
  assert.equal(shouldCheckPendingRateProfile(withPending('2026-11-29T11:40:00Z'), now), true);
  assert.equal(shouldCheckPendingRateProfile({ ...withPending('2026-11-29T11:00:00Z'), automationHealth: { state: 'paused' } }, now), false);
});

test('tras lanzar o valorar, la siguiente ejecución queda en la ventana de hoy; el monitor no la toca', () => {
  const now = new Date('2026-11-29T10:00:00+01:00');
  const task = () => ({ windowStart: '08:00', windowEnd: '22:00', timezone: 'Europe/Madrid', nextRunAt: 'kept' });
  const launched = task();
  updateNextRunAfterExecution(launched, 'rateMake', 'schedule', { details: { rateProfile: { status: 'launched' } } }, now);
  assert.ok(Date.parse(launched.nextRunAt) > now.getTime());
  assert.ok(Date.parse(launched.nextRunAt) < Date.parse('2026-11-29T22:00:00+01:00'));
  const monitored = task();
  updateNextRunAfterExecution(monitored, 'rateMake', 'monitor', { details: { rateProfile: { status: 'rated' } } }, now);
  assert.equal(monitored.nextRunAt, 'kept');
});

test('impresiones pendientes de valorar: cxy-gen2 con perfil, terminadas y sin comentario', async () => {
  const { unratedProfileRecords } = await import('../src/rateProfileFlow.js');
  const record = (id, overrides = {}) => ({
    id, displayVersion: 'cxy-gen2', id3mf: `profile-${id}`, printState: 2, commentId: '', modelGroupId: `group-${id}`,
    modelGroupName: `Modelo ${id}`, printEndTime: 100,
    model3mfInfo: { model3mfName: 'PETG | Every printer!', printerInternalName: 'F008' }, ...overrides
  });
  const result = unratedProfileRecords([
    record('ok'),
    record('newer', { printEndTime: 200 }),
    record('rated', { commentId: 'c1' }),
    record('gcode', { displayVersion: 'cxy-old', id3mf: '' }),
    record('printing', { printState: 1 }),
    record('failed', { printState: 3 })
  ]);
  assert.deepEqual(result.map((item) => item.printId), ['newer', 'ok']);
  assert.deepEqual(result[1], {
    printId: 'ok', profileId: 'profile-ok', modelGroupId: 'group-ok', title: 'Modelo ok',
    profileSummary: 'PETG | Every printer!', profilePrinterInternalName: 'F008', printEndTime: 100
  });
});

test('con comentario, el texto va en content y contentItems como en «Calificaciones»', () => {
  const payload = buildProfileRatingPayload({ printId: 'p', modelGroupId: 'g', printerInternalName: 'F008', comment: ' Se ha impreso perfecto. ' });
  assert.equal(payload.item.content, 'Se ha impreso perfecto.');
  assert.deepEqual(payload.item.contentItems, [{ type: -1, label: '', text: 'Se ha impreso perfecto.' }]);
});

test('avisos de Telegram: sin perfiles por valorar y diseños completados quitados', async () => {
  const { rateProfileWarning, completedDesignsNotification } = await import('../src/scheduler.js');
  assert.equal(rateProfileWarning({ message: 'No hay perfiles sin valorar.', details: { reason: 'RATE_PROFILE_NO_CANDIDATE' } }), '⚠️ CC Tools Dev: No hay perfiles sin valorar.');
  assert.equal(rateProfileWarning({ details: { reason: 'RATE_PROFILE_PRINTING' } }), '');
  assert.equal(completedDesignsNotification([]), '');
  const one = completedDesignsNotification([{ title: 'Marco Kosner' }]);
  assert.match(one, /^✅ CC Tools Dev: Diseño completado quitado de la lista/);
  assert.match(one, /\n• Marco Kosner$/);
  const many = completedDesignsNotification(Array.from({ length: 17 }, (_, index) => ({ title: `D${index}` })));
  assert.match(many, /17 diseños completados quitados/);
  assert.match(many, /… y 2 más$/);
});
