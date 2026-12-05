import { pendingPrintForPrinter, reconcileConfirmedPrinterState } from '../src/printerPrintState.js';
import { parsePrinterResponse, printerConnectionState, LIMIT_DEVICE_LIST_PATH } from '../src/finishPrintDiscovery.js';
import { apiResultError } from '../src/apiTransport.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { apiRead } from '../src/apiRead.js';
import { dailyProgress } from '../src/dailyProgress.js';
import { mergePointsState, mergePointTransactions } from '../src/pointsCounter.js';
import { buildHomeAssistantState, earnedPointsToday } from '../src/homeAssistantApi.js';
import { readApiIncentiveProgress } from '../src/incentiveTasks.js';
const ok = result => ({ok:true,result});
function module(name, bindings = {}) {
  const context = vm.createContext({ pendingPrintForPrinter, reconcileConfirmedPrinterState, Date, URL, Map, Set, Number, String, Promise, AbortSignal, console,
    apiPost: async () => ({ok:false,reason:'NO_SESSION'}), apiReadPost: async () => ({ok:false,reason:'NO_SESSION'}),
    withAutomationBrowser: async () => 'browser', withParallelSessionBrowser: async () => 'browser',
    ...bindings });
  vm.runInContext(fs.readFileSync(new URL('../src/'+name+'.js', import.meta.url),'utf8')
    .replace(/^import[\s\S]*?;\r?$/gm,'').replace(/^export /gm,''), context);
  return context;
}
test('consultas API no envían con otra cuenta, pausa de Cloudflare o cancelación', async () => {
  let calls=0;
  const c={crealityProfile:{userId:'123'}};
  const options={sessionUser:()=> '123',loadConfig:async()=>c,challengeState:()=>({active:false}),post:async()=>{calls++;return ok({});}};
  assert.equal((await apiRead('/api/test',{},options)).ok,true);
  c.automationHealth={state:'paused',reasonCode:'SECURITY_CHALLENGE'};
  await assert.rejects(apiRead('/api/test',{},options),{code:'SECURITY_CHALLENGE'});
  c.automationHealth={};c.crealityProfile.userId='456';
  assert.equal((await apiRead('/api/test',{},options)).reason,'ACCOUNT_UNVERIFIED');
  assert.equal(calls,1);
});
test('errores de seguridad y límite API no se convierten en listas vacías ni respaldo silencioso',async()=>{
  for(const reason of ['SECURITY_CHALLENGE','RATE_LIMITED','REQUEST_ABORTED','SESSION_CHANGED']) {
    await assert.rejects(apiRead('/api/test',{}, {sessionUser:()=> '123',loadConfig:async()=>({crealityProfile:{userId:'123'}}),challengeState:()=>({active:false}),post:async()=>({ok:false,reason})}),{code:reason});
  }
});
test('perfil válido usa API y una respuesta incompleta conserva el respaldo',async()=>{
  const h=module('crealityProfile',{apiReadPost:async()=>ok({profileUserInfo:{base:{userId:'123',nickName:'Maker'}}})});
  assert.equal((await h.readCrealityProfile()).userId,'123');
  h.apiReadPost=async()=>ok({});assert.equal(await h.readCrealityProfile(),'browser');
});
test('catálogo API completo, vacío confirmado y truncado',async()=>{
  const h=module('shopGoal',{apiPost:async(path)=>ok(path.includes('Integrated')?[]:{list:[],totalCount:0})});
  assert.equal((await h.readShopCatalog()).channel,'api');
  h.apiPost=async()=>ok({list:[],totalCount:12});
  assert.equal(await h.readShopCatalog(),'browser');
});
test('pedidos API conservan el respaldo si falta una página',async()=>{
  const h=module('shopOrders',{apiPost:async()=>ok({list:[],totalCount:0})});
  assert.equal((await h.readShopOrders()).length,0);
  h.apiPost=async()=>ok({list:[],totalCount:11});
  assert.equal(await h.readShopOrders(),'browser');
});
test('biblioteca G-code API distingue vacío de paginación incompleta',async()=>{
  const h=module('finishPrintDiscovery',{apiPost:async()=>ok({list:[],count:0})});
  assert.equal((await h.discoverGcodeLibrary()).length,0);
  h.apiPost=async()=>ok({list:[],count:25});
  assert.equal(await h.discoverGcodeLibrary(),'browser');
  h.apiPost=async()=>ok({limitList:[]});
  assert.equal((await h.discoverPrinters()).length,0);
});
test('recompensas: progreso válido por API, tarjeta MakeNow y valoración suspendida conservadas',async()=>{
  const task=(taskName,doneTimes=1)=>({id:taskName,taskName,doneTimes,validTimes:10});
  const records=await readApiIncentiveProgress(['Finish a Print','Use MakeNow','Add Make','Download Models'],{post:async()=>ok({list:[task('Finish a Print',2),task('Use MakeNow'),task('Add Make'),task('Download Models',-1)]})});
  assert.equal(records['Finish a Print'].done,2);
  assert.equal(records['Use MakeNow'],undefined);assert.equal(records['Add Make'],undefined);assert.equal(records['Download Models'],undefined);
});
test('IDs distintos no se fusionan por hora; copias legacy no duplican el movimiento API',()=>{
  const record={date:'2026-12-04',time:'11:20:30',amount:5,sourceType:'Finish a Print'};
  const merged=mergePointTransactions([{...record,time:'10:20:30'}],[{...record,id:'a'},{...record,id:'b',time:'12:20:30'},{...record,id:'a'}]);
  assert.equal(merged.length,2);
  assert.deepEqual(merged.map(x=>x.id),['a','b']);
});
test('saldo, puntos ganados y progreso de impresión coinciden entre interfaz y Home Assistant',()=>{
  const now=new Date('2026-12-04T12:00:00Z');
  const transactions=[{id:'p1',date:'2026-12-04',time:'12:00:00',amount:5,sourceType:'Finish a Print'}, {id:'p2',date:'2026-12-04',time:'12:00:00',amount:5,sourceType:'Finish a Print'}, {id:'spent',date:'2026-12-04',time:'12:01:00',amount:-20,sourceType:'Convert'}];
  const snapshot={status:'current',total:90,date:'2026-12-04',updatedAt:now.toISOString(),earnedToday:10,channel:'api',transactions,printRewards:{source:'api-history',date:'2026-12-04',timezone:'Europe/Madrid',count:2,updatedAt:now.toISOString()}};
  const points=mergePointsState({total:100,date:snapshot.date,previousDayTotal:100},snapshot);
  assert.equal(points.earnedToday,10);assert.equal(earnedPointsToday(points,'Europe/Madrid',now),10);
  const config={timezone:'Europe/Madrid',points,tasks:{finishPrint:{dailyLimit:3}}};
  const progress=dailyProgress(config,[],now);
  assert.equal(progress.counters.finishPrint,2);assert.equal(progress.remaining.finishPrint,1);
  const ha=buildHomeAssistantState({config,dailyCounters:progress.counters,dailyLimits:progress.limits});
  assert.equal(ha.tasks.print.dailyCount,2);
  assert.equal(dailyProgress(config,[],new Date('2026-12-05T12:00:00Z')).counters.finishPrint,0);
});

test('la consulta API de impresoras conserva el estado desconectado y el respaldo ante errores',async()=>{
  const h=module('finishPrintStatus',{LIMIT_DEVICE_LIST_PATH,parsePrinterResponse,printerConnectionState,apiResultError,
    apiReadPost:async()=>ok({limitList:[{deviceId:123,aliasName:'Ender',deviceName:'dn',tbId:'tb',deviceState:-1,connect:1,model:'Ender'}]}),
    apiReadGet:async()=>ok([{key:'connect',value:1},{key:'state',value:1}])});
  const statuses=await h.readPrinterStatuses();
  assert.equal(statuses.length,1);assert.equal(statuses[0].connected,false);assert.equal(statuses[0].active,false);
  h.apiReadGet=async()=>({ok:false,reason:'NETWORK_ERROR'});
  assert.equal(await h.readPrinterStatuses(),'browser');
  h.apiReadGet=async()=>{throw apiResultError({reason:'SECURITY_CHALLENGE'});};
  await assert.rejects(h.readPrinterStatuses(),{code:'SECURITY_CHALLENGE'});
  h.apiReadPost=()=>assert.fail('Los trabajos 3MF pendientes deben conservar su ruta anterior');
  assert.equal(await h.readPrinterStatuses([],{file:{kind:'3mf'},taskId:'saved'}),'browser');
});
