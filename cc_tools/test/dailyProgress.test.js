import test from 'node:test';
import assert from 'node:assert/strict';
import { dailyProgress, reconcileDailyPlans, reconcileLastComment, reconcileMakeNowCorrection, applyRewardResult } from '../src/dailyProgress.js';
import { mergeProgressObservations, progressSyncDue, readCheckinProgress } from '../src/progressSync.js';

const now = new Date('2026-10-04T10:00:00Z');
const date = '2026-10-04';

test('el objetivo confirmado después actualiza la última publicación y conserva su hora y el historial', () => {
  const before = { found: true, title: 'Comment on models', taskId: 'text', checkedAt: '2026-12-08T10:56:27Z', done: 0, valid: 1 };
  const run = { taskId: 'comments', status: 'failed', message: 'Comentario publicado por API; recompensa sin confirmar.',
    finishedAt: '2026-12-08T10:56:38.100Z', details: { commentKind: 'text', failures: [], commented: [{ commentPublicationId: 'abc' }],
      rewardVerification: { before, status: 'not_credited' } } };
  const task = { lastStatus: 'failed', lastMessage: run.message, lastRunAt: '2026-12-08T10:56:38.110Z' };
  const cfg = { timezone: 'Europe/Madrid', tasks: { comments: task } };
  const confirmed = { ...before, done: 1, checkedAt: '2026-12-08T11:02:00Z' };
  for (const observations of [{ commentImage: confirmed }, { commentText: before }, { commentText: { ...confirmed, taskId: 'other' } },
    { commentText: { ...confirmed, checkedAt: '2026-12-09T11:02:00Z' } }, { commentText: { ...confirmed, done: 0 } }]) {
    reconcileLastComment(cfg, [run], observations);
    assert.equal(task.lastStatus, 'failed');
  }
  for (const latest of [{ ...run, details: { ...run.details, commented: [] } }, { ...run, message: 'Error de sesión' },
    { ...run, details: { ...run.details, failures: [{ category: 'technical' }] } }]) {
    reconcileLastComment(cfg, [latest, run], { commentText: confirmed });
    assert.equal(task.lastStatus, 'failed');
  }
  reconcileLastComment(cfg, [run], { commentText: confirmed });
  assert.equal(task.lastStatus, 'success');
  assert.match(task.lastMessage, /1\/1/);
  assert.equal(task.lastRunAt, '2026-12-08T10:56:38.110Z');
  assert.equal(run.status, 'failed');
  assert.equal(run.details.rewardVerification.status, 'not_credited');
});

test('Add Make corrige 2/2 a 1/2 con la última lectura, aunque haya registros y puntos anteriores', () => {
  const old = { found: true, title: 'Add Make', done: 2, valid: 2, checkedAt: '2026-10-04T08:00:00Z' };
  const current = { ...old, done: 1, checkedAt: '2026-10-04T09:00:00Z' };
  const c = config({ rateMake: old });
  c.tasks.rateMake = { enabled: true, dailyLimit: 2 };
  c.points.transactions = [
    { date, time: '08:01:00', amount: 55, sourceType: 'Add Make' },
    { date, time: '08:02:00', amount: 55, sourceType: 'Add Make' }
  ];
  c.dailyProgress.tasks = mergeProgressObservations(c.dailyProgress.tasks, { rateMake: current }, c.timezone);
  assert.equal(c.dailyProgress.tasks.rateMake.done, 1);
  const run = { taskId: 'rateMake', finishedAt: old.checkedAt, details: { rewardVerification: { before: old, after: old } } };
  const progress = dailyProgress(c, [run], now);
  assert.equal(progress.counters.rateMake, 1);
  assert.equal(progress.limits.rateMake, 2);
  assert.equal(progress.remaining.rateMake, 1);
  applyRewardResult(c, 'rateMake', { details: { rewardVerification: { before: old } } }, now);
  assert.equal(c.dailyProgress.tasks.rateMake.done, 1, 'un resultado más antiguo no restablece el 2/2');
  const zero = { ...current, done: 0, checkedAt: now.toISOString() };
  applyRewardResult(c, 'rateMake', { details: { rewardVerification: { before: current, after: zero } } }, now);
  assert.equal(c.dailyProgress.tasks.rateMake.done, 0);
  assert.equal(dailyProgress(c, [run], now).counters.rateMake, 0);
  assert.equal(mergeProgressObservations(c.dailyProgress.tasks, { rateMake: old }).rateMake.done, 0);
});

test('Add Make elige la observación más reciente de los logs sin depender de su orden', () => {
  const observation = (done, hour) => ({ found: true, title: 'Add Make', done, valid: 2, checkedAt: `2026-10-04T0${hour}:00:00Z` });
  const run = (done, hour) => ({ taskId: 'rateMake', finishedAt: `2026-10-04T0${hour}:01:00Z`, details: { rewardVerification: { after: observation(done, hour) } } });
  for (const runs of [[run(2, 8), run(1, 9)], [run(1, 9), run(2, 8)]]) {
    assert.equal(dailyProgress(config(), runs, now).counters.rateMake, 1);
  }
});

test('Add Make descarta el día anterior al cruzar medianoche de Madrid y no infiere el contador de puntos', () => {
  const midnight = new Date('2026-11-28T23:05:00Z'); // 29 de noviembre, 00:05 en Madrid.
  const previous = { found: true, title: 'Add Make', done: 2, valid: 2, checkedAt: '2026-11-28T22:59:00Z' };
  const c = config({ rateMake: previous });
  c.points.transactions = [{ date: '2026-11-29', time: '00:01:00', amount: 55, sourceType: 'Add Make' }];
  const runs = [{ taskId: 'rateMake', finishedAt: previous.checkedAt, details: { rewardVerification: { after: previous } } }];
  assert.equal(dailyProgress(c, runs, midnight).counters.rateMake, 0);
  const current = { ...previous, done: 1, checkedAt: midnight.toISOString() };
  c.dailyProgress.tasks = mergeProgressObservations(c.dailyProgress.tasks, { rateMake: current }, c.timezone);
  assert.equal(dailyProgress(c, runs, midnight).counters.rateMake, 1);
});

const observed = (done, valid, checkedAt = now.toISOString()) => ({ found: true, done, valid, checkedAt });
const slots = count => Array.from({ length: count }, (_, index) => new Date(now.getTime() + (index + 1) * 600000).toISOString());
function config(tasks = {}) {
  const simple = { enabled: true, dailyLimit: 1, windowStart: '08:00', windowEnd: '20:00', timezone: 'Europe/Madrid', nextRunAt: slots(1)[0] };
  return {
    timezone: 'Europe/Madrid', points: { transactions: [] }, dailyProgress: { tasks },
    tasks: {
      modelDownloads: { ...simple, dailyLimit: 30, downloadPlanDate: date, downloadPlan: slots(30), downloadPlanCursor: 1, downloadPlanDoneCount: 1 },
      comments: { ...simple, dailyLimit: 6, imageDailyLimit: 5, textDailyLimit: 1, commentPlanDate: date, commentPlan: slots(6), commentPlanCursor: 0, commentKindPlan: ['image','text','image','image','image','image'] },
      finishPrint: { enabled: false, dailyLimit: 10, totalDailyLimit: 10 },
      creality: { ...simple }, modelLikes: { ...simple }, modelCollections: { ...simple }, makeNow: { ...simple }, modelBoosts: { ...simple }
    }
  };
}
const localDownload = { taskId: 'modelDownloads', finishedAt: now.toISOString(), status: 'success', details: { downloaded: [{ rewardStatus: 'credited' }] } };

test('Model Boost usa un objetivo diario aunque sobren boletos y aplaza la programación completada', () => {
  for (const done of [0, 1]) {
    const c = config({ modelBoosts: { ...observed(done, 1), title: 'Model Boost' } });
    c.tasks.modelBoosts.availableBoosts = 2;
    const progress = dailyProgress(c, [], now);
    assert.equal(progress.counters.modelBoosts, done);
    assert.equal(progress.limits.modelBoosts, 1);
    assert.equal(progress.remaining.modelBoosts, 1 - done);
    const previousNext = c.tasks.modelBoosts.nextRunAt;
    reconcileDailyPlans(c, [], now);
    if (done) assert.ok(c.tasks.modelBoosts.nextRunAt.startsWith('2026-10-05'));
    else assert.equal(c.tasks.modelBoosts.nextRunAt, previousNext);
  }
});

test('un boost consumido sigue bloqueado aunque su recompensa o lotería falle', () => {
  const c = config({ modelBoosts: { ...observed(0, 1), title: 'Model Boost' } });
  const run = { taskId: 'modelBoosts', status: 'failed', finishedAt: now.toISOString(), details: { boostConsumed: true } };
  assert.equal(dailyProgress(c, [run], now).remaining.modelBoosts, 0);
});

test('8 descargas remotas y una local son 8/10; recorta el plan antiguo a dos pendientes', () => {
  const c = config({ modelDownloads: observed(8, 10) });
  assert.equal(dailyProgress(c, [localDownload], now).counters.modelDownloads, 8);
  assert.equal(dailyProgress(c, [localDownload], now).limits.modelDownloads, 10);
  reconcileDailyPlans(c, [localDownload], now);
  assert.equal(c.tasks.modelDownloads.downloadPlan.length - c.tasks.modelDownloads.downloadPlanCursor, 2);
  const saved = JSON.stringify(c);
  reconcileDailyPlans(c, [localDownload], now);
  assert.equal(JSON.stringify(c), saved);
});

test('conserva el objetivo configurado de 7 aunque la recompensa admita 10', () => {
  const c = config({ modelDownloads: observed(8,10) });
  c.tasks.modelDownloads.dailyLimit = 7;
  reconcileDailyPlans(c, [], now);
  const p = dailyProgress(c, [], now);
  assert.equal(p.counters.modelDownloads, 8);
  assert.equal(p.limits.modelDownloads, 10);
  assert.equal(p.remaining.modelDownloads, 0);
  assert.equal(c.tasks.modelDownloads.nextRunAt, '');
  assert.equal(c.tasks.modelDownloads.dailyLimit, 7);
});

test('un resultado local más reciente actualiza el total remoto sin sumarlo dos veces', () => {
  const c = config({ modelDownloads: observed(8,10,'2026-10-04T09:00:00Z') });
  const run = structuredClone(localDownload);
  run.details.downloaded[0].rewardVerification = { after: { ...observed(9,10), title: 'Download Models' } };
  const p = dailyProgress(c, [run], now);
  assert.equal(p.counters.modelDownloads,9);
  assert.equal(p.remaining.modelDownloads,1);
});

test('conserva el progreso de una tarea omitida aunque no se añada una ejecución al Log', () => {
  const c=config();
  applyRewardResult(c,'modelDownloads',{skipped:true,details:{rewardVerification:{before:{...observed(30,30),title:'Download Models'}}}},now);
  assert.equal(dailyProgress(c,[],now).counters.modelDownloads,30);
  applyRewardResult(c,'modelDownloads',{details:{rewardVerification:{after:{...observed(8,10,'2026-10-04T09:00:00Z'),title:'Download Models'}}}},now);
  assert.equal(dailyProgress(c,[],now).counters.modelDownloads,30);
});

test('los datos de ayer no completan recompensas de hoy', () => {
  const c = config({ modelDownloads: observed(30,30,'2026-10-03T10:00:00Z') });
  c.points.transactions = [{ date: '2026-10-03', amount: 1, sourceType: 'Use MakeNow' }];
  assert.equal(dailyProgress(c, [], now).counters.modelDownloads,0);
  assert.equal(dailyProgress(c, [], now).counters.makeNow,0);
});

test('el cambio de día usa Europe/Madrid', () => {
  const c = config({ modelDownloads: observed(30,30,'2026-10-04T21:59:00Z') });
  assert.equal(dailyProgress(c, [], new Date('2026-10-04T22:01:00Z')).counters.modelDownloads,0);
});

test('créditos históricos de imagen no inventan tareas disponibles hoy', () => {
  const c = config();
  c.points.transactions = [ ...Array.from({ length: 5 }, (_,i) => ({ date, time: `10:0${i}:00`, sourceType: 'Image comments', amount: 2 })),
    { date, time: '11:00:00', sourceType: 'Comment on models', amount: 1 } ];
  const p = dailyProgress(c, [], now);
  assert.equal(p.counters.comments,1);
  assert.equal(p.limits.comments,1);
  assert.equal(p.remaining.comments,0);
  reconcileDailyPlans(c, [], now);
  assert.equal(c.tasks.comments.nextRunAt,'');
});

test('elimina únicamente los tipos de comentario completados externamente', () => {
  const c = config({ commentImage: observed(5,5), commentText: observed(0,1) });
  reconcileDailyPlans(c, [], now);
  assert.deepEqual(c.tasks.comments.commentKindPlan,['text']);
  assert.equal(c.tasks.comments.commentPlan.length,1);
  assert.equal(c.tasks.comments.nextRunAt,slots(2)[1]);
});

test('quince puntos de impresión no se convierten en quince impresiones', () => {
  const c = config({ finishPrint: observed(3,10) });
  c.points.transactions = Array.from({length:3},()=>({ date, sourceType:'Finish a Print', amount:5 }));
  assert.equal(dailyProgress(c, [], now).counters.finishPrint,3);
  assert.equal(dailyProgress(c, [], now).remaining.finishPrint,7);
});

test('no confunde ingresos por descargas recibidas con descargas realizadas', () => {
  const c = config();
  c.points.transactions = [{ date, sourceType:'Your model has reached 100 usage', type:'Descargas recibidas', amount:10 }];
  assert.equal(dailyProgress(c, [], now).counters.modelDownloads,0);
});

test('check-in completado con bonos cuenta una vez', () => {
  const c = config();
  c.points.transactions = [{ date,type:'Check-in diario',amount:1 },{ date,type:'Check-in diario',amount:7 }];
  assert.equal(dailyProgress(c, [], now).counters.creality,1);
});

test('tareas diarias completas pasan a la ventana siguiente sin desactivarlas', () => {
  const c = config({ modelLikes: observed(1,1), modelCollections:observed(1,1), makeNow:observed(1,1),creality:observed(1,1) });
  reconcileDailyPlans(c, [], now);
  for(const key of ['modelLikes','modelCollections','makeNow','creality']) {
    assert.equal(c.tasks[key].enabled,true);
    assert.ok(new Date(c.tasks[key].nextRunAt) > now);
    assert.notEqual(c.tasks[key].nextRunAt.slice(0,10),date);
  }
});

test('una respuesta parcial o antigua conserva las observaciones válidas', () => {
  const previous = { modelDownloads:observed(24,30),makeNow:observed(1,1) };
  const merged = mergeProgressObservations(previous,{modelDownloads:observed(0,30,'2026-10-04T09:00:00Z')});
  assert.equal(merged.modelDownloads.done,24);
  assert.equal(merged.makeNow.done,1);
  const delayed = mergeProgressObservations(previous,{ modelDownloads:observed(20,30,'2026-10-04T10:01:00Z') });
  assert.equal(delayed.modelDownloads.done,24);
  const nextDay = mergeProgressObservations(previous,{ modelDownloads:observed(0,30,'2026-10-05T10:01:00Z') });
  assert.equal(nextDay.modelDownloads.done,0);
});

test('una lectura fallida no pone a cero un progreso válido del mismo día', () => {
  const c = config({modelDownloads:observed(24,30)});
  c.dailyProgress.status='stale';
  assert.equal(dailyProgress(c, [], now).counters.modelDownloads,24);
});

test('sincronización con caché de cinco minutos y renovación al cambiar de día', () => {
  const c = config();
  c.dailyProgress.lastAttemptAt='2026-10-04T09:56:00Z';
  assert.equal(progressSyncDue(c,now),false);
  c.dailyProgress.lastAttemptAt='2026-10-04T09:54:00Z';
  assert.equal(progressSyncDue(c,now),true);
  c.dailyProgress.lastAttemptAt='2026-10-04T21:59:00Z';
  assert.equal(progressSyncDue(c,new Date('2026-10-04T22:01:00Z')),true);
});

test('la consulta de check-in es de lectura y no pulsa ningún botón', async () => {
  const empty = { first(){return this;},isVisible:async()=>false,count:async()=>0,innerText:async()=> 'Creality Cloud daily checkin page with a complete loaded body' };
  const button = { first(){return this;},isVisible:async()=>true,waitFor:async()=>{},textContent:async()=> 'Registrado', click:()=>{throw Error('must not click');} };
  const page = { goto:async()=>{},waitForTimeout:async()=>{},url:()=> 'https://www.crealitycloud.com/check-in',title:async()=> 'Creality Cloud',frames:()=>[],
    locator: selector => selector === '.sign-in-action .sign-in-btn' ? button : empty };
  assert.equal((await readCheckinProgress(page,null)).done,1);
});

test('varias impresoras comparten el cupo restante sin atribuir trabajo externo a una', () => {
  const c = config({finishPrint:observed(8,10)});
  c.tasks.finishPrint = { enabled:true,totalDailyLimit:20,timezone:'Europe/Madrid',printerProfiles:[
    {id:'a',printerName:'A',dailyLimit:10,printPlanDate:date,printPlan:slots(10),printPlanCursor:0,nextRunAt:slots(1)[0]},
    {id:'b',printerName:'B',dailyLimit:10,printPlanDate:date,printPlan:slots(10),printPlanCursor:0,nextRunAt:slots(1)[0]}
  ] };
  reconcileDailyPlans(c,[],now);
  assert.equal(c.tasks.finishPrint.printerProfiles.reduce((sum,p)=>sum+p.printPlan.length-p.printPlanCursor,0),2);
  assert.equal(c.tasks.finishPrint.printerProfiles[0].printPlanDoneCount,0);
});

test('una impresión pendiente conserva el siguiente hueco hasta resolver su verificación', () => {
  const c = config({finishPrint:observed(9,10)});
  c.tasks.finishPrint = { enabled:true,totalDailyLimit:10,timezone:'Europe/Madrid',pendingVerification:{printId:'pending'},printerProfiles:[
    {id:'a',printerName:'A',dailyLimit:10,printPlanDate:date,printPlan:slots(10),printPlanCursor:0,nextRunAt:slots(1)[0]}
  ] };
  reconcileDailyPlans(c,[],now);
  assert.equal(c.tasks.finishPrint.printerProfiles[0].printPlan.length,1);
  assert.equal(c.tasks.finishPrint.pendingVerification.printId,'pending');
});


test('MakeNow: una lectura nueva 0/1 corrige el 1/1 guardado y no arrastra el Log anterior',()=>{
  const older={...observed(1,1,'2026-10-04T09:00:00Z'),title:'Use MakeNow'};
  const current={...observed(0,1),title:'Use MakeNow'};
  const c=config({makeNow:older,modelCollections:observed(1,1)});
  c.dailyProgress.tasks=mergeProgressObservations(c.dailyProgress.tasks,{makeNow:current});
  const oldRun={taskId:'makeNow',finishedAt:'2026-10-04T09:00:01Z',details:{rewardVerification:{status:'already_completed',before:older,after:older}}};
  c.points.transactions=[{date,sourceType:'Use MakeNow',amount:1}];
  const p=dailyProgress(c,[oldRun],now);
  assert.equal(p.counters.makeNow,0);
  assert.equal(p.remaining.makeNow,1);
  assert.equal(p.counters.modelCollections,1);
  applyRewardResult(c,'makeNow',{details:{rewardVerification:{before:older}}},now);
  assert.equal(c.dailyProgress.tasks.makeNow.done,0);
});

test('MakeNow: un ingreso pendiente de aprobación no prueba el uso de hoy',()=>{
  const c=config();
  c.points.transactions=[{date,sourceType:'Use MakeNow',amount:1}];
  assert.equal(dailyProgress(c,[],now).counters.makeNow,0);
  c.tasks.makeNow.lastAttemptAt=now.toISOString();
  assert.equal(dailyProgress(c,[],now).counters.makeNow,0);
});

test('MakeNow: corregir el contador recupera la ventana de hoy sin repetir un intento real',()=>{
  const c=config({makeNow:observed(0,1)});
  c.tasks.makeNow.nextRunAt='2026-10-05T12:00:00Z';
  reconcileMakeNowCorrection(c,1,now);
  assert.equal(c.tasks.makeNow.nextRunAt.slice(0,10),date);
  c.tasks.makeNow.nextRunAt='2026-10-05T12:00:00Z';
  c.tasks.makeNow.lastAttemptAt=now.toISOString();
  reconcileMakeNowCorrection(c,1,now);
  assert.equal(c.tasks.makeNow.nextRunAt,'2026-10-05T12:00:00Z');
});

test('MakeNow: una confirmación posterior vuelve a completar el contador',()=>{
  const c=config({makeNow:observed(0,1,'2026-10-04T09:00:00Z')});
  applyRewardResult(c,'makeNow',{details:{rewardVerification:{after:{...observed(1,1),title:'Use MakeNow'}}}},now);
  assert.equal(dailyProgress(c,[],now).counters.makeNow,1);
  applyRewardResult(c,'makeNow',{details:{rewardVerification:{after:{...observed(0,1,'2026-10-04T10:01:00Z'),title:'Use MakeNow'}}}},now);
  assert.equal(dailyProgress(c,[],now).counters.makeNow,0);
});

test('un contador antiguo de 30 no permite superar diez descargas ni conserva huecos sobrantes', () => {
  for (const done of [0, 8, 10, 24]) {
    const c = config({ modelDownloads: observed(done, 30) });
    const p = dailyProgress(c, [], now);
    assert.equal(p.limits.modelDownloads, 10);
    assert.equal(p.remaining.modelDownloads, Math.max(0, 10 - done));
    reconcileDailyPlans(c, [], now);
    assert.equal(c.tasks.modelDownloads.downloadPlan.length - c.tasks.modelDownloads.downloadPlanCursor, Math.max(0, 10 - done));
    if (done >= 10) assert.equal(c.tasks.modelDownloads.nextRunAt, '');
  }
});

test('Add Make cuenta para Valorar perfil impresión con 2 al día por defecto', async () => {
  const { dailyProgress, REWARD_TITLES } = await import('../src/dailyProgress.js');
  assert.equal(REWARD_TITLES.rateMake, 'Add Make');
  const now = new Date('2026-11-27T12:00:00.000Z');
  const empty = dailyProgress({ timezone: 'Europe/Madrid', tasks: { rateMake: { dailyLimit: 2 } } }, [], now);
  assert.equal(empty.counters.rateMake, 0);
  assert.equal(empty.limits.rateMake, 2);
  const synced = dailyProgress({ timezone: 'Europe/Madrid', tasks: { rateMake: { dailyLimit: 2 } }, dailyProgress: { tasks: {
    rateMake: { found: true, title: 'Add Make', done: 1, valid: 2, checkedAt: now.toISOString() }
  } } }, [], now);
  assert.equal(synced.counters.rateMake, 1);
  assert.equal(synced.limits.rateMake, 2);
});

test('cuenta una sola vez un crédito guardado dos veces con una hora de diferencia (UTC y local)', () => {
  const now = new Date('2026-11-28T15:30:00.000Z');
  const credit = (time) => ({ date: '2026-11-28', time, amount: 5, type: 'Enviar una impresión', sourceType: 'Finish a Print' });
  const config = {
    timezone: 'Europe/Madrid',
    tasks: { finishPrint: { totalDailyLimit: 10 } },
    points: { transactions: [
      credit('07:55:36'), credit('08:55:36'), credit('08:57:19'), credit('09:57:19'),
      credit('10:47:11'), credit('11:47:11'), credit('12:11:10'), credit('13:11:10')
    ] },
    dailyProgress: { tasks: { finishPrint: { found: true, done: 4, valid: 10, checkedAt: '2026-11-28T12:14:35.814Z' } } }
  };
  assert.equal(dailyProgress(config, [], now).counters.finishPrint, 4);
  config.dailyProgress.tasks = {};
  assert.equal(dailyProgress(config, [], now).counters.finishPrint, 4, 'sin observación de Creality también da 4');
  config.points.transactions.push(credit('14:02:45'));
  assert.equal(dailyProgress(config, [], now).counters.finishPrint, 5, 'un crédito nuevo sí suma');
});
