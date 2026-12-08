import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { tryApiModelAction } from '../src/apiModelActions.js';
import { discoverApiDesigns } from '../src/apiDesignDiscovery.js';
import { tryApiBoost } from '../src/apiBoost.js';
import { runApiLottery, parseApiLotteryPrize } from '../src/apiLottery.js';
import { pendingDesignIntent, reserveDesignIntent, completeDesignIntent } from '../src/apiDesignIntents.js';
const ok = result => ({ok:true,result});
const id='a'.repeat(24), other='b'.repeat(24), file='c'.repeat(24);
const model = (key=id) => ({id:key,urlAlias:key,userId:'2',isPay:false,isCommercial:false,isLike:false,isCollection:false});
const design = key => ({id:key,modelGroupId:key,url:`https://www.crealitycloud.com/es/model-detail/${key}`});
const progress={found:true,done:0,valid:10,completed:false};
function memory() { let intent=null; return {pending:async()=>intent,reserve:async()=>intent ? null : (intent={nonce:'n'}),complete:async()=>{intent=null;}}; }
function reader(path) {
 if(path.endsWith('/getInfo')) return ok({profileUserInfo:{base:{userId:'1'}}});
 if(path.endsWith('/taskResponse')) return ok({list:['Like 3D Model','Collection Models','Model Boost'].map(taskName=>({id:taskName,taskName,doneTimes:0,validTimes:1}))});
}
for(const action of ['like_model','add_to_collection']) {
 test(`${action}: respeta orden, exclusiones y registro previo al envío`,async()=>{
  const writes=[], sent=[];const lane=memory();
  const result=await tryApiModelAction(action,[design(other),design(id)],'1',{...lane,excluded:[design(other)],
   post:async(p,b)=> reader(p) || (p.endsWith('modelGroupDetail') ? ok({groupItem:model(b.id)}) : (sent.push(b.id),assert.equal(writes.at(-1),'ambiguous'),ok({}))),
   markAction:async(key,a,state)=>{writes.push(state);return design(key);},reward:async()=>({status:'credited'})});
  assert.deepEqual(sent,[id]);assert.deepEqual(writes,['ambiguous','applied_uncredited','credited']);assert.equal(result.details.acted.length,1);assert.equal(await lane.pending(),null);
 });
 test(`${action}: respuesta perdida bloquea otro envío incluso sin sesión`,async()=>{
  const lane=memory();let mutations=0;
  const options={...lane,markAction:async()=>design(id),post:async(p)=>reader(p)||(p.endsWith('modelGroupDetail')?ok({groupItem:model()}):(mutations++,Promise.reject(Error('lost'))))};
  const first=await tryApiModelAction(action,[design(id)],'1',options);assert.equal(first.success,false);
  const second=await tryApiModelAction(action,[design(id)],'1',{...options,post:async()=>{throw Error('must not send');}});
  assert.equal(second.details.pendingAction,action);assert.equal(mutations,1);
 });
}
test('una acción externa se registra sin repetirla ni inventar un punto',async()=>{
 let state;
 const result=await tryApiModelAction('like_model',[design(id)],'1',{...memory(),markAction:async(_,__,s)=>{state=s;return design(id);},post:async p=>reader(p)||(p.endsWith('modelGroupDetail')?ok({groupItem:{...model(),isLike:true}}):p.endsWith('recommendv4')?ok({list:[]}):assert.fail(p))});
 assert.equal(state,'already_applied');assert.equal(result.details.acted.length,0);assert.equal(result.skipped,true);
});
test('acción aceptada sin punto permanece aplicada y no aumenta acted',async()=>{
 let state;const result=await tryApiModelAction('like_model',[design(id)],'1',{...memory(),markAction:async(_,__,s)=>{state=s;return design(id);},post:async p=>reader(p)||(p.endsWith('modelGroupDetail')?ok({groupItem:model()}):ok({})),reward:async()=>({status:'unverified'})});
 assert.equal(state,'applied_uncredited');assert.equal(result.details.acted.length,0);assert.ok(result.details.actionAttempt);
});
test('reservas atómicas persisten, separan cuentas y no liberan otro intento',async()=>{
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'cc-intents-'));
 try {
  const intents=await Promise.all([reserveDesignIntent('1','boost',id,dir),reserveDesignIntent('1','boost',id,dir)]);
  assert.equal(intents.filter(Boolean).length,1);const intent=intents.find(Boolean);
  assert.equal((await pendingDesignIntent('1','boost',dir)).modelId,id);
  assert.equal(await pendingDesignIntent('2','boost',dir),null);
  await assert.rejects(completeDesignIntent({...intent,nonce:'wrong'}));
  await completeDesignIntent(intent);assert.equal(await pendingDesignIntent('1','boost',dir),null);
  const corrupt=await reserveDesignIntent('1','boost',id,dir);await fs.writeFile(corrupt.file,'{');
  assert.equal((await pendingDesignIntent('1','boost',dir)).unreadable,true);assert.equal(await reserveDesignIntent('1','boost',id,dir),null);
 } finally {await fs.rm(dir,{recursive:true,force:true});}
});
function discovery(extra={}) {
 const events=[];const lane=memory();
 const options={limit:1,ownUserId:'1',categories:[],previous:[],excluded:[],favorites:[],...lane,progress:async()=>progress,reward:async()=>({status:'credited'}),
 post:async(p,b)=>reader(p)||(p.endsWith('recommendv4')?ok({list:[model(other),model()]}):p.endsWith('listUsed')?ok({list:[],count:0}):p.endsWith('fileListPage')?ok({list:[{id:file}],count:1}):p.endsWith('memberDownload')?(events.push('send:'+b.modelId),ok({downloadUrls:[{url:'https://example.test/a'}]})):p.endsWith('downloadSuccess')?(events.push('confirm'),ok({})):assert.fail(p)),
 saveFiles:async()=>{events.push('save');return {name:'file.zip',size:10};},recordDesign:async r=>{events.push('record');return {...r,id:r.modelGroupId};},quarantine:async()=>{events.push('quarantine');},...extra};
 return {options,events,lane,run:()=>discoverApiDesigns(options)};
}
test('descarga favorito primero, guarda archivo antes de confirmar y no reenvía historial',async()=>{
 const d=discovery({favorites:[{...design(id),ownerUserId:'2'}]});const result=await d.run();
 assert.equal(result.result.success,true);assert.deepEqual(d.events,['send:'+id,'save','confirm','record','record']);assert.equal(await d.lane.pending(),null);
});
test('descarga respeta exclusión local y una nueva exclusión antes del envío',async()=>{
 const d=discovery({excluded:[design(id)],canUse:async()=>false});assert.ok((await d.run()).fallbackReason);assert.deepEqual(d.events,[]);
});
test('favorito sin resolver vuelve a Chromium antes de descargar otro',async()=>{
 const d=discovery({favorites:[{...design(file),ownerUserId:'bad'}]});assert.equal((await d.run()).fallbackReason,'API_FAVORITES_REQUIRE_RESOLUTION');assert.deepEqual(d.events,[]);
});
test('descarga incierta conserva reserva y no vuelve al navegador',async()=>{
 const d=discovery({saveFiles:async()=>{throw Error('disk');}});const first=await d.run();assert.equal(first.result.success,false);assert.ok(await d.lane.pending());
 assert.ok((await d.run()).result.details.pendingAction);assert.deepEqual(d.events,['send:'+other,'quarantine']);
});
test('premios API conservan puntos y almacenamiento',()=>{
 assert.equal(parseApiLotteryPrize({lotteryStatus:1,winLottery:{awardName:'10 Points'}}),'10 Points');
 assert.equal(parseApiLotteryPrize({lotteryStatus:1,winLottery:{awardId:4}},[{id:4,awardName:'1GB Cloud Storage'}]),'1GB Cloud Storage');
 assert.equal(parseApiLotteryPrize({lotteryStatus:2}),'Sin premio');assert.equal(parseApiLotteryPrize({}),null);
});
test('lotería pierde respuesta y no consume el siguiente boleto ni repite',async()=>{
 const lane=memory();let sends=0;const options={userId:'1',...lane,post:async p=>reader(p)||ok({otherSite:{site:'EU'}}),get:async p=>p.endsWith('getBoostLottery')?ok({id:'lottery'}):p.endsWith('getMyLotteryTimes')?ok({myLotteryTimes:2}):(sends++,Promise.reject(Error('lost')))};
 assert.equal((await runApiLottery(5,options)).success,false);assert.equal((await runApiLottery(5,options)).success,false);assert.equal(sends,1);
});
test('boost aplicado queda registrado aunque falle el comentario y no se repite',async()=>{
 const lane=memory();let marked=0,sends=0;
 const options={...lane,markBoosted:async()=>{marked++;return design(id);},post:async p=>reader(p)||(p.endsWith('modelGroupDetail')?ok({groupItem:model()}):p.endsWith('/list')?ok({count:1}):p.endsWith('checkPermission')?ok({failType:0}):p.endsWith('/content')?ok({list:[]}):p.endsWith('/boost')?(sends++,ok({})):Promise.reject(Error('lost')))};
 assert.equal((await tryApiBoost([design(id)],'1',options)).details.boostConsumed,true);assert.equal(marked,1);
 assert.equal((await tryApiBoost([design(id)],'1',options)).success,false);assert.equal(sends,1);
});
test('Cloudflare antes de mutar mantiene el diagnóstico sin respaldo silencioso',async()=>{
 await assert.rejects(tryApiModelAction('like_model',[design(id)],'1',{...memory(),post:async()=>{throw Object.assign(Error('challenge'),{code:'SECURITY_CHALLENGE'});}}),{code:'SECURITY_CHALLENGE'});
});
test('Explorar no recupera diseños locales ya aplicados o ambiguos',async()=>{
 const result=await tryApiModelAction('like_model',[],'1',{...memory(),knownDesigns:[{...design(id),likeActionState:'ambiguous'}],post:async p=>reader(p)||(p.endsWith('recommendv4')?ok({list:[model()]}):assert.fail('No debe leer ni enviar el modelo bloqueado'))});
 assert.equal(result,null);
});
test('rechazo explícito libera la reserva pero no usa respaldo en esa ejecución',async()=>{
 const lane=memory();let state;
 const result=await tryApiModelAction('like_model',[design(id)],'1',{...lane,markAction:async(_,__,s)=>{state=s;return design(id);},post:async p=>reader(p)||(p.endsWith('modelGroupDetail')?ok({groupItem:model()}):{ok:false,reason:'API_ERROR'})});
 assert.equal(result.success,false);assert.equal(state,'pending');assert.equal(await lane.pending(),null);assert.match(result.message,/rechazó/);
});
test('historial remoto registra descarga previa sin reenviarla',async()=>{
 const d=discovery();const original=d.options.post;
 d.options.post=async(p,b)=>p.endsWith('listUsed')?ok({list:[model(),model(other)],count:2}):original(p,b);
 const result=await d.run();assert.equal(result.result.skipped,true);assert.equal(result.result.details.alreadyApplied.length,2);assert.deepEqual(d.events,['record','record']);
});
test('historial incompleto vuelve al respaldo antes de descargar',async()=>{
 const d=discovery();const original=d.options.post;
 d.options.post=async(p,b)=>p.endsWith('listUsed')?ok({list:[],count:100}):original(p,b);
 assert.equal((await d.run()).fallbackReason,'API_DOWNLOAD_HISTORY_INCOMPLETE');assert.deepEqual(d.events,[]);
});
test('lotería confirmada consume una vez cada boleto y conserva los premios',async()=>{
 let sends=0;const lane=memory();
 const result=await runApiLottery(6,{userId:'1',...lane,post:async p=>reader(p)||ok({dtcSite:{site:'EU'}}),get:async p=>p.endsWith('getBoostLottery')?ok({id:'lottery'}):p.endsWith('getMyLotteryTimes')?ok({myLotteryTimes:2}):ok({lotteryStatus:1,winLottery:{awardName:++sends===1?'10 Points':'1GB Cloud Storage'}})});
 assert.equal(result.status,'completed');assert.deepEqual(result.prizes,['10 Points','1GB Cloud Storage']);assert.equal(sends,2);assert.equal(await lane.pending(),null);
});
test('una operación conserva la cuenta inicial aunque cambie la sesión configurada',async()=>{
 const {apiRead}=await import('../src/apiRead.js');let sent=0;
 const result=await apiRead('/api/cxy/v3/model/modelGroupLike',{id},{expectedUserId:'1',sessionUser:()=> '2',loadConfig:async()=>({crealityProfile:{userId:'2'}}),post:async()=>{sent++;return ok({});}});
 assert.equal(result.reason,'ACCOUNT_UNVERIFIED');assert.equal(sent,0);
});
test('pending download restores session once and only reads the same account history',async()=>{
  let restored = false;
  const calls = [];
  const d = discovery({
    pending: async()=>({userId:'1',modelId:id}),
    restoreSession: async()=>{restored=true;return true;},
    post: async p=>{
      calls.push(p.split('/').pop());
      if (!restored) return {ok:false,reason:'NO_SESSION'};
      return reader(p) || ok({list:[model()]});
    }
  });
  assert.equal((await d.run()).result.details.recovered,true);
  assert.deepEqual(calls,['getInfo','getInfo','listUsed']);
});

test('missing confirmation reconciles the saved download before any second send',async()=>{
  let sent=0, confirm=0, completed=0;
  const d=discovery({reserve:async(userId,action,modelId)=>({userId,action,modelId}),complete:async()=>completed++,
    post:async p=>{
      if(reader(p))return reader(p);
      if(p.endsWith('recommendv4'))return ok({list:[model(other)]});
      if(p.endsWith('listUsed'))return ok({list:sent?[model(other)]:[]});
      if(p.endsWith('fileListPage'))return ok({list:[{id:file}]});
      if(p.endsWith('memberDownload')){sent++;return ok({downloadUrls:[{url:'https://example.test/a'}]});}
      if(p.endsWith('downloadSuccess')){confirm++;return {ok:false,reason:'API_TIMEOUT'};}
      assert.fail(p);
    }});
  const result=(await d.run()).result;
  assert.equal(result.details.recovered,true);
  assert.equal(result.details.confirmation.reason,'API_TIMEOUT');
  assert.deepEqual([sent,confirm,completed],[1,1,1]);
});

test('un diseño ausente queda excluido antes de liberar la reserva y el siguiente envío usa otro ID', async () => {
  let intent = {userId:'1',modelId:other,title:'stratum • macetero',url:design(other).url};
  const excluded = [];
  const d = discovery({
    pending: async () => intent,
    reserve: async (userId, action, modelId) => (intent = {userId, action, modelId}),
    excluded,
    quarantine: async candidate => {
      assert.equal(intent.modelId, other);
      excluded.push(candidate);
      return {record:candidate};
    },
    complete: async () => { assert.equal(excluded[0].modelGroupId, other); intent = null; }
  });
  const first = (await d.run()).result;
  assert.equal(first.details.recovery.reason,'EXCLUDED_NOT_IN_HISTORY');
  assert.equal(first.skipped,true);
  assert.deepEqual(first.details.downloaded,[]);
  assert.deepEqual(d.events,[]);
  assert.equal(intent,null);
  await d.run();
  assert.ok(d.events.includes('send:'+id));
  assert.ok(!d.events.includes('send:'+other));
});

test('la reserva permanece si no se puede persistir la exclusión',async()=>{
  const d = discovery({pending:async()=>({userId:'1',modelId:id,url:design(id).url}),
    quarantine:async()=>{throw Error('disk full');},complete:async()=>assert.fail('no debe liberar la reserva')});
  const result = (await d.run()).result;
  assert.equal(result.details.recovery.reason,'EXCLUSION_FAILED');
  assert.equal(result.details.pendingAction,'download');
});
