import test,{after} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

const directory = await fs.mkdtemp(path.join(os.tmpdir(),'cc-dev90-'));
const previous = process.env.CCTOOLS_DATA_DIR;
process.env.CCTOOLS_DATA_DIR=directory;
after(async()=>{
  if (previous === undefined) delete process.env.CCTOOLS_DATA_DIR;
  else process.env.CCTOOLS_DATA_DIR=previous;
  await fs.rm(directory,{recursive:true,force:true});
});
const storage=await import('../src/storage.js');
const {changeFlowSettings,makeDue,flowSettings,assertFlowIdle,flowAction,monitorFlow}=await import('../src/flowService.js');
const {writePrintIntent,readPrintIntent}=await import('../src/flowIntents.js');
const {executeVirtualPrint,parsePrintRecord}=await import('../src/finishPrintExecution.js');
const {terminalPrintFromTelemetry}=await import('../src/printLifecycle.js');
const {buildHealthMetrics}=await import('../src/healthMetrics.js');
const {buildHomeAssistantEvents}=await import('../src/homeAssistantApi.js');
const {selectBoostCandidates}=await import('../src/modelBoostTask.js');
const {refreshProfilesFromPrinters}=await import('../public/assets/finish-print-printers.js');
const {createFavoriteFollowingService}=await import('../src/favoriteFollowing.js');
const {rememberApiSession,clearApiSession}=await import('../src/apiSession.js');
const account={userId:'123'};
const plan={enabled:true,scheduled:true,deviceName:'dn',consent:true,dailyLimit:1,rating:0,interval:90,windowStart:'09:00',windowEnd:'18:00'};

test('la actualización activa FlowSlicer manual sin heredar la impresora, las valoraciones ni la programación G-code',async()=>{
  const config=await storage.readConfig();
  config.crealityProfile=account;
  config.tasks.finishPrint.printerProfiles=[{id:'p',printerDeviceName:'dn',printerName:'Taller',cloudFiles:['pieza.gcode'],printMode:'ordered',windowStart:'11:00',windowEnd:'15:00'}];
  await storage.writeConfig(config);
  const loaded=await storage.readConfig();
  assert.equal(flowSettings(loaded).enabled,true);
  assert.equal(flowSettings(loaded).deviceName,'');
  assert.equal(flowSettings(loaded).scheduled,false);
  assert.equal(flowSettings(loaded).general,false);
  for (const action of ['catalog','print']) {
    await assert.rejects(flowAction({action,confirm:true,row:{},deviceName:''},()=>assert.fail('envío prematuro')), {code:'FLOW_SETUP'});
  }
  const disabled = changeFlowSettings(loaded,{enabled:false});
  assert.equal(flowSettings({...loaded,flow:disabled}).enabled,false);
  assert.equal(flowSettings(loaded).rating,0);
  assert.equal(makeDue(loaded),false);
  assert.throws(()=>changeFlowSettings(loaded,{...plan,consent:false}));
  for (const change of [{dailyLimit:11},{windowStart:'32:00'},{interval:1},{rating:6}])
    assert.throws(()=>changeFlowSettings(loaded,{...plan,...change}));
  const saved=structuredClone(loaded.tasks.finishPrint);
  loaded.flow=changeFlowSettings(loaded,plan);
  await storage.writeConfig(loaded);
  assert.deepEqual((await storage.readConfig()).tasks.finishPrint,saved);
  const other = flowSettings({...loaded,crealityProfile:{userId:'456'}});
  assert.equal(other.enabled,true);
  assert.equal(other.scheduled,false);
  assert.equal(other.deviceName,'');
  assert.equal(other.rating,0);
});

test('Make aplica horario, cupo diario, cambio de día, pausas, intervalos y reintentos',()=>{
  const now=new Date('2027-01-02T09:00:00Z');
  const config={timezone:'Europe/Madrid',crealityProfile:account,tasks:{finishPrint:{}}};
  config.flow=changeFlowSettings(config,plan);
  assert.equal(makeDue(config,now),true);
  for (const state of [{day:'2027-01-02',done:1},{lastAt:'2027-01-02T08:00:00Z'},{retryAt:'2027-01-02T10:00:00Z'},{scheduled:false}])
    assert.equal(makeDue({...config,flow:{...config.flow,...state}},now),false);
  assert.equal(makeDue({...config,flow:{...config.flow,day:'2027-01-01',done:1}},now),true);
  assert.equal(makeDue({...config,automationHealth:{state:'paused'}},now),false);
  assert.equal(makeDue({...config,migrationReview:{required:true}},now),false);
  assert.equal(makeDue(config,new Date('2027-01-02T17:00:00Z')),false);
  config.flow.windowStart='22:00'; config.flow.windowEnd='03:00';
  assert.equal(makeDue(config,new Date('2027-01-02T00:01:00Z')),true);
  config.tasks.finishPrint.pendingVerification={printId:'p'};
  assert.equal(makeDue(config,new Date('2027-01-02T00:01:00Z')),false);
});

test('se exige telemetría identificada, conexión activa y máquina disponible',async()=>{
  const response=(state,connect=1,deviceName='dn')=>async()=>({ok:true,result:{deviceName,iotAttr:[{key:'state',value:state},{key:'connect',value:connect}]}});
  await assertFlowIdle(response(0),'dn');
  for(const request of [response(1),response(3),response(5),response(0,0),response(0,1,'other'),response(null)])
    await assert.rejects(assertFlowIdle(request,'dn'),{code:'FLOW_NOT_IDLE'});
});

test('estado contradictorio requiere evidencia del mismo trabajo y nunca oculta una avería',()=>{
  const raw={id:'print',deviceName:'dn',gcodeId:'g',printState:2,printErr:1,printStartTime:1798442000,printEndTime:1798444000};
  const obs={deviceName:'dn',printId:'print',state:2,stateUpdatedAt:1798444001000};
  const check=(record={},sample={})=>terminalPrintFromTelemetry(parsePrintRecord({code:0,result:{...raw,...record}}),
    {printId:raw.id,deviceName:'dn',gcodeId:'g'},{...obs,...sample});
  assert.equal(check().completed,true);
  assert.equal(check().printError,1);
  assert.equal(check().rewardVerification,undefined);
  for(const change of [{printErr:3},{printState:4},{errorMessage:'Thermal runaway'},{gcodeId:'other'},{printStartTime:0}])
    assert.equal(check(change).completed,false);
  for(const change of [{connected:false},{printId:'wrong'},{deviceName:'other'},{stateUpdatedAt:1798443000000}])
    assert.equal(check({},change).completed,false);
});

test('los cierres manuales antiguos se separan de los errores reales en los eventos y métricas',async()=>{
  for (const [action,status] of [['kill','failed'],['stop','failed'],['stop','error']])
    await storage.appendRun({taskId:'finishPrint',source:'manual',finishedAt:new Date().toISOString(),status,details:{controlAction:action}});
  const runs=await storage.readRuns();
  assert.equal(runs.filter(r=>r.status==='cancelled').length,2);
  assert.equal(buildHealthMetrics({},runs).failures,1);
  assert.deepEqual(buildHomeAssistantEvents(runs).map(e=>e.type),['task_failed']);
});

test('dos alias iguales no asignan la máquina equivocada, y un cambio de nombre conserva los ficheros',()=>{
  const inventory=[{name:'Taller',deviceId:'a',deviceName:'01'},{name:'Taller',deviceId:'b',deviceName:'02'}];
  const profiles=[{printerName:'Taller'},{printerName:'Viejo',printerDeviceName:'02',cloudFiles:['a.gcode'],shuffleBagCursor:2}];
  const [unresolved,renamed]=refreshProfilesFromPrinters(profiles,inventory);
  assert.deepEqual(unresolved,profiles[0]);
  assert.equal(renamed.printerName,'Taller');
  assert.equal(renamed.printerDeviceId,'b');
  assert.deepEqual(renamed.cloudFiles,['a.gcode']);
  assert.equal(renamed.shuffleBagCursor,2);
});

test('los impulsos sobreviven al borrado del diseño, y la prioridad local desempata',async()=>{
  const {record}=await storage.appendDesign({url:'https://www.crealitycloud.com/es/model-detail/abc',title:'Modelo',ownerUserId:'10',favoriteProfileId:'10'});
  await storage.markDesignBoosted(record.id,{accountId:'123'});
  await storage.excludeDesign(record.id);
  const totals=await storage.boostTotals('123');
  assert.equal(totals['10'].count,1);
  assert.deepEqual(await storage.boostTotals('456'),{});
  const rows=['10','20','30'].map(id=>({id,ownerUserId:id,url:'https://example.test/'+id,favoriteActive:true,localPriority:id==='30'}));
  assert.deepEqual(selectBoostCandidates(rows,'123',true,totals).map(row=>row.id),['30','20','10']);
  rows[2].favoriteActive=false;
  assert.equal(selectBoostCandidates(rows,'123',true,totals)[0].id,'20');
  assert.equal(selectBoostCandidates(rows,'123',false,totals).length,3);
});

test('el seguimiento individual por API confirma la cuenta y nunca duplica una acción',async()=>{
  const config={crealityProfile:account,crealityFavorites:[{userId:'456'}]};
  let sends=0;
  const service=createFavoriteFollowingService({read:async()=>config,write:async()=>{},sessionId:()=>account.userId,
    withBrowser:()=>assert.fail('Chromium no debe repetir una petición aceptada'),post:async (endpoint,body)=>{
      if(endpoint.endsWith('getInfo'))return {ok:true,result:{profileUserInfo:{base:account}}};
      if(endpoint.endsWith('getOtherInfo'))return {ok:true,result:{userInfo:{userId:'456',relationship:sends?1:0}}};
      assert.equal(endpoint,'/api/user/follow');assert.equal(body.action,true);sends++; return {ok:false,reason:'NETWORK_ERROR'};
    }});
  for(let i=0;i<2;i++){service.start('456');await service.settled();}
  assert.equal(sends,1);assert.equal(config.crealityFavoriteFollowing['456'].status,'following');
});

test('un envío sin confirmar bloquea solo su máquina. Recuperar la tarea no repite el envío',async()=>{
  const dn='dn',id='a'.repeat(24),task='b'.repeat(24),gcode='c'.repeat(24),profile='d'.repeat(24),group='e'.repeat(24);
  const startedAt=new Date(Date.now()-60000).toISOString();
  const intent={payload:{deviceName:dn,gcodeId:gcode,taskName:'Pieza'},startedAt,tracking:{accountId:'123',source:'manual',printerName:'Taller'},
    flowSlicer:{title:'Pieza',profileId:profile,plateIndex:1,modelGroupId:group,rating:0}};
  await writePrintIntent(intent);
  assert.equal((await flowAction({action:'status'})).pending.accepted,false);
  await assert.rejects(executeVirtualPrint({deviceName:dn,file:{id:gcode,name:'pieza.gcode'}}),{code:'FLOW_PENDING'});
  const config=await storage.readConfig();
  // The job was rated at submission, then consent was withdrawn and granted
  // again for future jobs. Recovery must not rate this earlier print.
  config.flow=changeFlowSettings(config,{...plan,rating:5});
  intent.tracking.revision=config.flow.revision;
  intent.flowSlicer.rating=5;
  config.flow=changeFlowSettings(config,{enabled:false});
  config.flow=changeFlowSettings(config,{...plan,rating:5});
  await storage.writeConfig(config);
  intent.accepted={taskId:task};
  await writePrintIntent(intent);
  const original=globalThis.fetch;
  const calls=[];
  try {
    rememberApiSession({__cxy_uid_:'123',__cxy_token_:'fake-only'});
    globalThis.fetch=async input=>{
      const endpoint=new URL(input).pathname.split('/').pop();
      calls.push(endpoint);
      const result={getInfo:{profileUserInfo:{base:account}},queryPrintTask:{taskInfo:{taskId:task,gcodeId:gcode},printInfo:{id}},
        detail:{id,deviceName:dn,id3mf:profile,modelGroupId:group,gcodeId:gcode,printState:2,printErr:0,
          printStartTime:Math.floor(Date.parse(startedAt)/1000),printEndTime:Math.floor(Date.now()/1000)}}[endpoint];
      assert.ok(result,endpoint);
      return Response.json({code:0,result});
    };
    await monitorFlow(config,intent,AbortSignal.timeout(6000));
    assert.equal(await readPrintIntent(dn),null);
    assert.deepEqual(calls,['getInfo','queryPrintTask','detail','detail']);
    assert.equal((await storage.readConfig()).flow.done,1);
  } finally {globalThis.fetch=original;clearApiSession();}
});
