import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { startApiPrint, verifyApiPrint } from '../src/apiPrint.js';
import { withPrintSubmission, readPrintIntent, finishPrintIntent } from '../src/apiPrintIntents.js';
import { releaseConfirmedPrintTracking } from '../src/printTracking.js';
import { validatePrintCheck, validatePrintTask, printerBusyFromTelemetry, parsePrintRecord } from '../src/finishPrintExecution.js';
import { terminalPrintFromTelemetry, devicePrintObservation } from '../src/printLifecycle.js';
import { reconcileConfirmedPrinterState } from '../src/printerPrintState.js';
import { sendPrinterCommand } from '../src/apiPrinterControl.js';
const ok=result=>({ok:true,result});
const payload={deviceName:'dn',gcodeId:'gcode',taskName:'Test.gcode',printCount:1};
const before={found:true,done:0,valid:10,completed:false};
const printer={deviceId:'dev',deviceName:'dn',aliasName:'Test',tbId:'tb',connect:1};
const detail={...printer,iotAttr:[{key:'active',value:true},{key:'state',value:0}],iotTelemetry:[]};
const accepted={printInfo:{id:'print'},taskInfo:{taskId:'task'}};
const raw={id:'print',gcodeId:'gcode',deviceName:'dn',printState:1,printStartTime:1796370073,printEndTime:0};
const expected={printId:'print',deviceName:'dn',gcodeId:'gcode',startedAt:'2026-12-04T07:41:12.954Z'};
const terminal={...detail,iotAttr:[{key:'active',value:true},{key:'state',value:2,lastUpdateTs:1796370942551},{key:'printId',value:'print',lastUpdateTs:1796370076072}]};
async function fixture(fn){const dir=await fs.mkdtemp(path.join(os.tmpdir(),'cc-print-'));try{await fn(dir);}finally{await fs.rm(dir,{recursive:true,force:true});}}
function setup(dir,{state=detail,submission=ok(accepted),check=ok({printable:1}),progress=before}={}) {
 const calls=[];
 const post=async(p,b,o)=>{assert.equal(o.expectedUserId,'1');calls.push(p);
  if(p.endsWith('getInfo'))return ok({profileUserInfo:{base:{userId:'1'}}});
  if(p.endsWith('getLimitDeviceList'))return ok({limitList:[printer]});
  if(p.endsWith('getDeviceDetail'))return ok(state);
  if(p.endsWith('checkGcodePrintDevice'))return check;
  if(p.endsWith('addSingleTask'))return typeof submission==='function'?submission():submission;
  assert.fail(p);
 };
 return {calls,run:()=>withPrintSubmission('1','dn',reservation=>startApiPrint(payload,{userId:'1',deviceId:'dev',reservation,post,progress:async()=>progress,validateCheck:validatePrintCheck,validateTask:validatePrintTask,busyFromTelemetry:printerBusyFromTelemetry}),dir)};
}
test('impresión API confirmada se guarda y un reinicio recupera sin reenviar',()=>fixture(async dir=>{
 const h=setup(dir);const result=await h.run();assert.equal(result.printId,'print');assert.equal(result.rewardVerification.status,'pending');
 assert.equal((await h.run()).recoveredSubmission,true);assert.equal(h.calls.filter(p=>p.endsWith('addSingleTask')).length,1);
 assert.equal((await readPrintIntent('1','dn',dir)).accepted.taskId,'task');
 await finishPrintIntent('1','dn','other',dir);assert.ok(await readPrintIntent('1','dn',dir));
 await finishPrintIntent('1','dn','print',dir);assert.equal(await readPrintIntent('1','dn',dir),null);
 await h.run();assert.equal(h.calls.filter(p=>p.endsWith('addSingleTask')).length,2);
}));
for(const state of [1,5])test(`impresora en estado ${state} aplaza sin reservar ni enviar`,()=>fixture(async dir=>{
 const h=setup(dir,{state:{...detail,iotAttr:[{key:'active',value:true},{key:'state',value:state}]}});const result=await h.run();assert.equal(result.printerBusy,true);assert.ok(result.retryAt);assert.equal(await readPrintIntent('1','dn',dir),null);
}));
test('desconexión y G-code incompatible impiden el envío',()=>fixture(async dir=>{
 await assert.rejects(setup(dir,{state:{...detail,deviceState:-1}}).run(),{code:'FINISH_PRINT_PRINTER_OFFLINE'});
 await assert.rejects(setup(dir,{check:ok({printable:0})}).run(),{code:'FINISH_PRINT_NOT_PRINTABLE'});assert.equal(await readPrintIntent('1','dn',dir),null);
}));
test('datos incompletos conservan respaldo antes de enviar',()=>fixture(async dir=>{
 assert.equal(await setup(dir,{state:{deviceName:'dn'}}).run(),null);assert.equal(await readPrintIntent('1','dn',dir),null);
}));
for(const submission of [{ok:false,reason:'NETWORK_ERROR'},ok({printInfo:{id:'print'}}),()=>{throw Error('lost');}])test('respuesta incierta bloquea API y navegador tras reinicio',()=>fixture(async dir=>{
 const h = setup(dir, { submission });
 await assert.rejects(h.run());
 assert.equal((await readPrintIntent('1','dn',dir)).unconfirmedChecks, 1);
 const released = await withPrintSubmission('1','dn', () => assert.fail('second run must not send'), dir);
 assert.equal(released.skipped, true);
 assert.equal(released.releasedUnconfirmedPrint, true);
 assert.equal(await readPrintIntent('1','dn',dir), null);
 const next = setup(dir);
 assert.equal((await next.run()).printId, 'print');
}));
test('rechazo explícito libera el intento y recompensa completada no envía',()=>fixture(async dir=>{
 await assert.rejects(setup(dir,{submission:{ok:false,reason:'API_ERROR'}}).run(),{code:'FINISH_PRINT_TASK_REJECTED'});assert.equal(await readPrintIntent('1','dn',dir),null);
 assert.equal((await setup(dir,{progress:{...before,completed:true}}).run()).skipped,true);
}));
test('reservas concurrentes no envían dos trabajos',()=>fixture(async dir=>{
 let release;const barrier=new Promise(r=>release=r);let entered;const ready=new Promise(r=>entered=r);
 const one=withPrintSubmission('1','dn',async reservation=>{await reservation.reserve();entered();await barrier;},dir);await ready;
 await assert.rejects(withPrintSubmission('1','dn',async()=>assert.fail(),dir));release();await one;
}));
test('1.0.55: telemetría terminal resuelve el registro obsoleto sin inventar fecha ni puntos',()=>{
 const record=parsePrintRecord({code:0,result:raw});const resolved=terminalPrintFromTelemetry(record,expected,devicePrintObservation(terminal));
 assert.equal(resolved.completed,true);assert.equal(resolved.printEndTime,0);assert.equal(resolved.completionEvidence.reportedRecordState,1);assert.equal(resolved.rewardVerification,undefined);assert.equal(record.active,true);
 const status=reconcileConfirmedPrinterState({deviceName:'dn',connected:true,state:0,diagnostics:{stateUpdatedAt:1796370942551,printIdUpdatedAt:1796370076072}}, {...expected,file:{id:'gcode'}},record,{attributes:{state:2,printId:'print'}});
 assert.equal(status.printRecord.completed,true);assert.equal(status.stateLabel,'Inactiva');assert.ok(status.diagnostics.printStatus.reasons.includes('record-state-stale'));
});
for(const change of [{deviceName:'other'},{printId:'other'},{state:1},{stateUpdatedAt:0},{stateUpdatedAt:1796370000},{printIdentityUpdatedAt:1796371000000}])test('1.0.55: datos ajenos o antiguos no finalizan el trabajo',()=>{
 const record=parsePrintRecord({code:0,result:raw});assert.equal(terminalPrintFromTelemetry(record,expected,{...devicePrintObservation(terminal),...change}),record);
});
test('monitor confirma finalización y verifica recompensa por separado',async()=>{
 let checks=0;
 const post=async p=>p.endsWith('getInfo')?ok({profileUserInfo:{base:{userId:'1'}}}):p.endsWith('/record/detail')?ok(raw):ok(terminal);
 const result=await verifyApiPrint({...expected,userId:'1',rewardBefore:before},{parseRecord:parsePrintRecord,post,reward:async()=>{checks++;return {status:'not_credited'};}});
 assert.equal(result.printRecord.completed,true);assert.equal(result.status,'not_credited');assert.equal(checks,1);
 await assert.rejects(verifyApiPrint({...expected,userId:'1',gcodeId:'other'},{parseRecord:parsePrintRecord,post}),{code:'FINISH_PRINT_RECORD_IDENTITY_MISMATCH'});
});
test('Eliminar proceso exige finalización exacta y libera el envío para la próxima impresión',()=>fixture(async dir=>{
 const h=setup(dir);await h.run();const post=async p=>p.endsWith('getInfo')?ok({profileUserInfo:{base:{userId:'1'}}}):p.endsWith('/record/detail')?ok(raw):ok(terminal);
 const pending={...expected,file:{id:'gcode'}};
 const released=await releaseConfirmedPrintTracking(pending,{userId:'1',parseRecord:parsePrintRecord,post,directory:dir});assert.equal(released.releasedIntent,true);assert.equal(await readPrintIntent('1','dn',dir),null);
 await h.run();await assert.rejects(releaseConfirmedPrintTracking({...pending,printId:'other'},{userId:'1',parseRecord:parsePrintRecord,post,directory:dir}));assert.ok(await readPrintIntent('1','dn',dir));
 await assert.rejects(releaseConfirmedPrintTracking(pending,{userId:'1',parseRecord:parsePrintRecord,post:async p=>p.endsWith('getDeviceDetail')?ok(detail):post(p),directory:dir}));
}));
test('una orden de parada parcial no repite ni utiliza Chromium',async()=>{
 let reserved=null,calls=0;const options={userId:'1',printer:{deviceName:'dn',telemetryId:'tb',name:'Test'},action:'stop',values:{state:1,printId:'print'},stateLabel:String,validate:r=>assert.equal(r.code,0),pending:async()=>reserved,reserve:async()=>reserved={},complete:async()=>{reserved=null;},request:async()=>{if(++calls===2)throw Error('lost');return {code:0};}};
 await assert.rejects(sendPrinterCommand(options));await assert.rejects(sendPrinterCommand(options),{code:'FINISH_PRINT_CONTROL_UNCERTAIN'});assert.equal(calls,2);
});
test('la recuperación comprueba el trabajo finalizado antes de permitir otro envío',()=>fixture(async dir=>{
 const h=setup(dir);await h.run();let inspected=0,newSend=0;
 const result=await withPrintSubmission('1','dn',async reservation=>{newSend++;await reservation.reserve();const next={printId:'new',taskId:'new-task'};await reservation.accepted(next);return next;},dir,async previous=>{inspected++;assert.equal(previous.accepted.printId,'print');return true;});
 assert.equal(result.printId,'new');assert.equal(inspected,1);assert.equal(newSend,1);
}));
for(const action of ['pause','resume','stop'])test(`orden ${action} usa la impresora actual y no duplica el envío`,async()=>{
 let intent=null;const requests=[];
 const result=await sendPrinterCommand({userId:'1',printer:{deviceName:'dn',telemetryId:'tb',name:'Test'},action,values:{state:action==='resume'?5:1,printId:'print'},stateLabel:String,validate:r=>assert.equal(r.code,0),pending:async()=>intent,reserve:async()=>intent={},complete:async()=>{intent=null;},request:async(p,b)=>{requests.push([p,b]);return {code:0};}});
 assert.equal(result.action,action);assert.equal(requests.length,action==='stop'?2:1);assert.deepEqual(requests.at(-1)[1].params,action==='stop'?{stop:1}:{pause:action==='pause'?1:0});assert.equal(intent,null);
});
test('el monitor libera el envío confirmado después de guardar el resultado',async()=>{
 const vm=await import('node:vm');const {finishPrintProfileForPending,normalizeFinishPrintProfiles}=await import('../src/finishPrintProfiles.js');const {applyRewardResult}=await import('../src/dailyProgress.js');
 let config={crealityProfile:{userId:'1'},telegram:{},tasks:{finishPrint:{printerProfiles:[],pendingVerification:{...expected,taskId:'task',file:{id:'gcode',name:'Test.gcode'},source:'manual',timezone:'UTC'}}}};
 const events=[];
 const h=vm.createContext({Date,console,finishPrintProfileForPending,normalizeFinishPrintProfiles,applyRewardResult,
  readConfig:async()=>structuredClone(config),writeConfig:async c=>{config=structuredClone(c);events.push('saved');},appendRun:async()=>{},sendTelegram:async()=>{},
  finishPrintIntent:async(user,device,id)=>{assert.equal(user,'1');assert.equal(device,'dn');assert.equal(id,'print');events.push('released');},
  verifyVirtualPrint:async()=>({status:'not_credited',printRecord:{printId:'print',completed:true},rewardVerification:{status:'not_credited'}})});
 const source=await fs.readFile(new URL('../src/finishPrintMonitor.js',import.meta.url),'utf8');vm.runInContext(source.slice(source.indexOf('const CHECK_INTERVAL_MS')).replace(/^export /gm,''),h);
 await h.checkPendingFinishPrint();assert.equal(config.tasks.finishPrint.pendingVerification,null);assert.deepEqual(events,['saved','released']);
});
test('la recuperación conserva la fecha original para reconciliar telemetría terminal',()=>fixture(async dir=>{
 const h=setup(dir);await h.run();const saved=await readPrintIntent('1','dn',dir);const recovered=await h.run();assert.equal(recovered.startedAt,saved.startedAt);
 const {applyStartedVirtualPrint}=await import('../src/finishPrintTask.js');const config={fileUsageCounts:{}};applyStartedVirtualPrint(config,{details:recovered},'manual',new Date(Date.now()+3600000));assert.equal(config.pendingVerification.startedAt,saved.startedAt);assert.equal(config.pendingVerification.deviceName,'dn');
}));
import { dismissUnconfirmedPrint } from '../src/apiPrintIntents.js';
test('operator can dismiss only the matching unresolved print after the sender has finished', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'print-dismiss-'));
  try {
    let nonce;
    await withPrintSubmission('1','printer',async reservation => {
      await reservation.reserve();
      nonce = (await readPrintIntent('1','printer',dir)).nonce;
      assert.equal(await dismissUnconfirmedPrint('1','printer',nonce,dir),false);
    },dir);
    await assert.rejects(withPrintSubmission('1','printer',() => assert.fail(),dir), error => error.pendingPrint.nonce === nonce);
    assert.equal(await dismissUnconfirmedPrint('2','printer',nonce,dir),false);
    assert.equal(await dismissUnconfirmedPrint('1','printer','other',dir),false);
    assert.equal(await dismissUnconfirmedPrint('1','printer',nonce,dir),true);
    await withPrintSubmission('1','printer',async reservation => {
      await reservation.reserve();
      await reservation.accepted({printId:'p',taskId:'t'});
    },dir);
    const accepted = await readPrintIntent('1','printer',dir);
    assert.equal(await dismissUnconfirmedPrint('1','printer',accepted.nonce,dir),false);
  } finally { await fs.rm(dir,{recursive:true,force:true}); }
});

test('una reserva antigua sin contador se cierra al segundo aviso de la misma cuenta e impresora', () => fixture(async dir => {
  const neverSend = () => assert.fail('la comprobación no debe enviar una impresión');
  for (const [user, device] of [['1','dn'], ['2','dn'], ['1','otra']]) {
    await withPrintSubmission(user, device, ({ reserve }) => reserve(), dir);
  }
  await assert.rejects(withPrintSubmission('1','dn',neverSend,dir), { code:'FINISH_PRINT_SUBMISSION_UNCERTAIN' });
  assert.equal((await readPrintIntent('1','dn',dir)).unconfirmedChecks, 1);
  assert.equal((await withPrintSubmission('1','dn',neverSend,dir)).releasedUnconfirmedPrint, true);
  assert.equal(await readPrintIntent('1','dn',dir), null);
  assert.equal((await readPrintIntent('2','dn',dir)).unconfirmedChecks, undefined);
  assert.equal((await readPrintIntent('1','otra',dir)).unconfirmedChecks, undefined);
}));
