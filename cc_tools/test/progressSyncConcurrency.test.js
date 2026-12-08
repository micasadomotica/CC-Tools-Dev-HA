import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { assertMigrationReviewed } from '../src/migrationReview.js';
import { normalizeCaughtError } from '../src/crealityDiagnostics.js';
import { reconcileLastComment, reconcileMakeNowCorrection } from '../src/dailyProgress.js';
import { withBrowserTrace } from '../src/browserTrace.js';

const source = name => fs.readFileSync(new URL(`../src/${name}.js`, import.meta.url), 'utf8')
  .replace(/^import[\s\S]*?;\r?$/gm, '').replace(/^export /gm, '');
const deferred = () => { let resolve, reject; const promise = new Promise((a,b) => { resolve=a; reject=b; }); return { promise, resolve, reject }; };
const turn = () => new Promise(resolve => setImmediate(resolve));

function harness() {
  const browserGate = deferred();
  const configGate = deferred();
  const state = { browserActive:false, launches:0, checkins:0, deferConfig:false, writes:0, failWrite:false, runs:[] };
  const config = { timezone:'Europe/Madrid', dailyProgress:{}, tasks:{creality:{retainDays:7}} };
  const context = vm.createContext({
    readApiFavorite: async () => null, scanApiFavorite: async () => null,
    readApiIncentiveProgress: async () => null, readApiPointsSummary: async () => null,
    apiReadPost: async () => ({ ok: false, reason: 'NO_SESSION' }),
    refreshPointsFromApi: async () => ({ status: 'unavailable' }), Date, Promise, AbortController, setTimeout, clearTimeout, process, normalizeCaughtError, console:{log(){},error(){},warn(){}},
    assertMigrationReviewed,
    withBrowserTrace,
    challengeClock: () => 0, browserChallengeState: () => ({ active: false }),
    readConfig:async()=> { if(state.deferConfig) await configGate.promise; return config; },
    writeConfig:async()=> { state.writes++; if(state.failWrite) throw new Error('storage unavailable'); },
    readRuns:async()=>[], appendRun:async run=>state.runs.push(run),
    browserManagerState:()=>({mode:state.browserActive?'automation':'idle'}),
    withAutomationBrowser:async(_options,callback)=> {
      if(state.browserActive) throw Object.assign(new Error('Browser busy'),{code:'BROWSER_BUSY'});
      state.browserActive=true; state.launches++;
      try { await browserGate.promise; return await callback({pages:()=>[{}]}); }
      finally { state.browserActive=false; }
    },
    observeCrealityPage:()=>({stop(){}}), readIncentiveProgressBatch:async()=>({}),
    REWARD_TITLES:{}, readPointsSummary:async()=>({status:'current'}),
    mergePointsState:(_previous,incoming)=>incoming,
    dailyProgress:()=>({counters:{},limits:{}}), reconcileDailyPlans:()=>false, reconcileLastComment, reconcileMakeNowCorrection,
    cleanupOldScreenshots:async()=>{}, abortAutomationBrowser:async()=>{},
    executeFixture:async()=> {
      assert.equal(state.browserActive,false,'task must wait until the sync releases its browser');
      state.checkins++; return {success:true,details:{}};
    }
  });
  vm.runInContext(source('progressSync'),context);
  vm.runInContext(source('scheduler'),context);
  vm.runInContext(`
    executePendingTask = executeFixture;
    taskExecutionTimeoutMs = () => 1000;
    formatRunMessage = () => 'Check-in completado';
    appendExecutionError = async () => ({runMessage:'Error',details:{}});
    notifyTaskResult = async () => {};
    updateModelBoostState = updateNextRunAfterExecution = updatePointsCounter =
      updateDependentModelActions = updateAutomationHealth = () => {};
    globalThis.applyRewardResult = () => {};
  `,context);
  return {state,config,context,browserGate,configGate};
}

test('migration review prevents the scheduler from starting any imported task', async () => {
  const h = harness();
  h.config.migrationReview = { required: true };
  h.config.tasks.creality.enabled = true;
  await h.context.tick();
  assert.equal(h.state.checkins, 0);
  assert.equal(h.state.launches, 0);
  assert.equal(h.state.writes, 0);
});

test('check-in manual espera a la sincronización y bloquea nuevos refrescos hasta terminar',async()=>{
  const h=harness();
  const sync=h.context.synchronizeDailyProgress({force:true}); await turn();
  assert.equal(h.state.browserActive,true);
  const task=h.context.runTaskNow('creality'); await turn();
  assert.equal(h.context.schedulerState().running,true);
  assert.equal(h.state.checkins,0);
  assert.equal((await h.context.synchronizeDailyProgress({force:true,fullHistory:true})).busy,true);
  h.browserGate.resolve(); await sync;
  assert.equal((await task).status,'success');
  assert.equal(h.state.checkins,1);
  assert.equal(h.state.runs.filter(run=>run.taskId==='creality' && run.status==='success').length,1);
  assert.equal(h.context.schedulerState().running,false);
  await h.context.synchronizeDailyProgress({force:true});
  assert.equal(h.state.launches,2,'reservation must be released after the task');
});

test('un refresco que estaba leyendo configuración cede a la tarea manual',async()=>{
  const h=harness(); h.state.deferConfig=true;
  const sync=h.context.synchronizeDailyProgress({force:true});
  const task=h.context.runTaskNow('creality');
  h.configGate.resolve();
  assert.equal((await sync).busy,true);
  assert.equal((await task).status,'success');
  assert.equal(h.state.launches,0);
  assert.equal(h.state.checkins,1);
});

test('un fallo al guardar la sincronización no impide ejecutar después la tarea',async()=>{
  const h=harness(); h.state.failWrite=true;
  const sync=h.context.synchronizeDailyProgress({force:true});
  const failed=assert.rejects(sync,/storage unavailable/); await turn();
  const release=h.context.pauseProgressSync();
  const wait=h.context.waitForProgressSync();
  h.browserGate.resolve(); await failed; await wait;
  h.state.failWrite=false; release();
  assert.equal((await h.context.runTaskNow('creality')).status,'success');
});

test('cancelar mientras espera no ejecuta el check-in al terminar la sincronización',async()=>{
  const h=harness();
  const sync=h.context.synchronizeDailyProgress({force:true}); await turn();
  const task=h.context.runTaskNow('creality'); await turn();
  const cancelled=await h.context.cancelRunningTask('manual');
  assert.equal(cancelled.cancelled,true);
  assert.equal((await task).status,'skipped');
  h.browserGate.resolve(); await sync; await turn();
  assert.equal(h.state.checkins,0);
});

test('el límite de ejecución también cubre la espera y evita un check-in tardío',async()=>{
  const h=harness();
  vm.runInContext('taskExecutionTimeoutMs = () => 20;',h.context);
  const sync=h.context.synchronizeDailyProgress({force:true}); await turn();
  await assert.rejects(h.context.runTaskNow('creality'),{code:'TASK_EXECUTION_TIMEOUT'});
  h.browserGate.resolve(); await sync; await turn();
  assert.equal(h.state.checkins,0);
  assert.equal(h.context.schedulerState().running,false);
});

for (const taskId of ['creality', 'makeNow']) {
  for (const incident of [null, undefined, {}]) {
    test(`${taskId} programado sin incidencia (${String(incident)}) termina sin reintento`, async () => {
      const h = harness();
      h.config.tasks[taskId] = {};
      h.context.executePendingTask = async () => ({ success: true, details: { incident } });
      const result = await h.context.runTaskNow(taskId, 'schedule');
      assert.equal(result.status, 'success');
      assert.equal(h.config.tasks[taskId].lastStatus, 'success');
      assert.equal(h.config.automationHealth, undefined);
      assert.equal(h.state.runs.filter(run => run.status === 'success').length, 1);
      assert.equal(h.context.schedulerState().running, false);
    });
  }
}

test('la sincronización usa API sin Chromium y conserva las observaciones anteriores',async()=>{
  const h=harness();
  h.config.crealityProfile={userId:'123'};
  h.config.dailyProgress.tasks={makeNow:{found:true,done:1,valid:1,checkedAt:new Date().toISOString()}};
  h.context.readApiIncentiveProgress=async()=>({'Finish a Print':{found:true,done:2,valid:10,checkedAt:new Date().toISOString()}});
  h.context.readApiPointsSummary=async()=>({status:'current',total:100});
  h.context.apiReadPost=async()=>({ok:true,result:{hasDid:true}});
  const result=await h.context.synchronizeDailyProgress({force:true});
  assert.equal(result.ok,true);assert.equal(h.state.launches,0);
  assert.equal(h.config.dailyProgress.tasks.creality.done,1);
  assert.equal(h.config.dailyProgress.tasks.makeNow.done,1);
});

test('dos sincronizaciones de un comentario confirmado tarde solo generan un aviso enlazado', async () => {
  const { dailyProgress, catalogEntries, progressDay } = await import('../src/dailyProgress.js');
  const { buildHomeAssistantEvents } = await import('../src/homeAssistantApi.js');
  const h = harness();
  const before = { title: 'Comment on models', found: true, done: 0, valid: 1, checkedAt: '2026-12-08T10:56:27Z' };
  const observed = { ...before, done: 1, checkedAt: '2026-12-08T11:02:00Z' };
  const run = { id: 'publicado', taskId: 'comments', status: 'failed', message: 'Publicado', finishedAt: '2026-12-08T10:56:38Z',
    details: { commentKind: 'text', commented: [{ commentPublicationId: 'abc' }], rewardVerification: { before, status: 'not_credited' } } };
  h.config.crealityProfile = { userId: 'cuenta' };
  h.config.tasks.comments = { lastStatus: 'failed', lastMessage: run.message, lastRunAt: run.finishedAt };
  h.config.dailyProgress.tasks = { commentText: before };
  h.state.runs.push(run);
  Object.assign(h.context, { REWARD_TITLES: { commentText: before.title }, catalogEntries, progressDay,
    dailyProgress: (cfg, runs) => dailyProgress(cfg, runs, new Date(observed.checkedAt)),
    readRuns: async () => h.state.runs,
    readApiIncentiveProgress: async () => ({ [before.title]: observed }),
    apiReadPost: async () => ({ ok: true, result: { hasDid: true } }),
    withAutomationBrowser: async () => {} });
  for (let i = 0; i < 2; i++) await h.context.synchronizeDailyProgress({ force: true, includePoints: false });
  const events = buildHomeAssistantEvents(h.state.runs);
  assert.deepEqual(events.map(event => event.type), ['task_failed', 'daily_goal_confirmed']);
  assert.equal(events[1].originalRunId, run.id);
  assert.equal(h.config.tasks.comments.lastRunAt, run.finishedAt);
  h.state.runs.length = 0;
  h.config.dailyProgress.tasks.commentText = before;
  for (let i = 0; i < 2; i++) await h.context.synchronizeDailyProgress({ force: true, includePoints: false });
  const [unlinked] = buildHomeAssistantEvents(h.state.runs);
  assert.equal(h.state.runs.length, 1);
  assert.equal(unlinked.originalRunId, null);
  assert.equal(unlinked.points, 'unverified');
});
test('el programador actualiza puntos antes y después sin cambiar el resultado de la tarea',async()=>{
  const h=harness();const calls=[];
  h.context.refreshPointsFromApi=async({reason})=>{calls.push(reason);return {status:'unavailable'};};
  h.context.executePendingTask=async()=>{calls.push('action');return {success:true,details:{}};};
  assert.equal((await h.context.runTaskNow('creality')).status,'success');
  assert.deepEqual(calls,['creality:start','action','creality:finish']);
});

test('la comprobación forzada actualiza el catálogo aunque la sincronización normal esté en caché',async()=>{
  const { REWARD_TITLES, catalogEntries, progressDay } = await import('../src/dailyProgress.js');
  const { updateTaskCatalog } = await import('../src/taskCatalog.js');
  const h=harness();
  h.config.crealityProfile={userId:'A'};
  h.config.dailyProgress.lastAttemptAt=new Date().toISOString();
  Object.assign(h.context,{REWARD_TITLES,catalogEntries,progressDay,updateTaskCatalog,
    withAutomationBrowser:async(_,callback)=>callback({pages:()=>[{}]},{confirmAuthenticated:true,userId:'A'}),
    readCheckinProgress:async()=>null});
  let available=false;
  h.context.readIncentiveProgressBatch=async(page,observer,titles,{onCatalog})=>{
    assert.ok(titles.includes('Add Make'));
    const visible={'Download Models':{title:'Download Models',found:true,done:0,valid:3,checkedAt:new Date().toISOString()}};
    if(available)visible['Comment on models']={...visible['Download Models'],title:'Comment on models',valid:1};
    if(available)visible['Add Make']={...visible['Download Models'],title:'Add Make',valid:2};
    onCatalog(visible);return visible;
  };
  const check=()=>h.context.synchronizeDailyProgress({force:true,requireCatalog:true,includePoints:false});
  assert.equal((await check()).catalogChecked,true);
  assert.equal(catalogEntries(h.config).comments.missingDays,1);
  assert.equal((await check()).catalogChecked,true);
  assert.equal(catalogEntries(h.config).comments.missingDays,1);
  available=true;
  assert.equal((await check()).catalogChecked,true);
  assert.equal(catalogEntries(h.config).comments.missingDays,0);
  assert.equal(catalogEntries(h.config).comments.limit,1);
  assert.equal(catalogEntries(h.config).rateMake.limit,2);
});
