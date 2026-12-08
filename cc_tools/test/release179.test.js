import test from 'node:test';
import assert from 'node:assert/strict';
import { dailyProgress, reconcileDailyPlans, commentRuntimeConfig } from '../src/dailyProgress.js';
import { buildCommentKindPlan, selectCommentKind } from '../src/modelCommentTask.js';
import { recoverPendingDownload } from '../src/apiDesignDiscovery.js';
const now = new Date('2026-12-07T18:00:00Z');
function fixture(done) {
 return { timezone:'Europe/Madrid', tasks:{comments:{enabled:true,dailyLimit:6,imageDailyLimit:5,textDailyLimit:1,commentPlanDate:'2026-12-07',commentPlanCursor:0,commentPlan:['2026-12-07T19:00:00Z','2026-12-07T20:00:00Z'],commentKindPlan:['image','text'],nextRunAt:'2026-12-07T19:00:00Z'}}, dailyProgress:{tasks:{commentText:{found:true,done,valid:1,checkedAt:now.toISOString()}}} };
}
for (const done of [0,1]) test('CC comments '+done+'/1 controls counters, selection and persisted plan',()=>{
 const config=fixture(done), p=dailyProgress(config,[],now), runtime=commentRuntimeConfig(config.tasks.comments,p);
 assert.equal(p.limits.comments,1);assert.equal(p.counters.comments,done);
 assert.deepEqual(buildCommentKindPlan(runtime,runtime.synchronizedCounts),done?[]:['text']);
 assert.equal(selectCommentKind(runtime,[{text:'hello',image:{filename:'kept.png'}}],runtime.synchronizedCounts,'image'),done?'':'text');
 reconcileDailyPlans(config,[],now);
 assert.deepEqual(config.tasks.comments.commentKindPlan,done?[]:['text']);
 assert.equal(config.tasks.comments.imageDailyLimit,5,'saved preference preserved');
 if(done)assert.equal(config.tasks.comments.nextRunAt,'');
 const tomorrow=dailyProgress(config,[],new Date('2026-12-08T10:00:00Z'));
 assert.equal(tomorrow.remaining.comments,1);
});
test('image allowance requires a positive observation from today',()=>{
 const config=fixture(0);config.dailyProgress.tasks.commentImage={found:true,done:0,valid:5,checkedAt:now.toISOString()};
 assert.equal(dailyProgress(config,[],now).limits.comments,6);
 assert.equal(dailyProgress(config,[],new Date('2026-12-08T10:00:00Z')).limits.comments,1);
});
const id='a'.repeat(24), other='b'.repeat(24), intent={userId:'1',modelId:id};
async function recover(history,{profile,record,close}={}) {
 const calls=[];let cleared=0;
 const result=await recoverPendingDownload(intent,{ownUserId:'1',post:async(p,b)=>{
 calls.push(p);if(p.endsWith('getInfo'))return profile||{ok:true,result:{profileUserInfo:{base:{userId:'1'}}}};
 assert.ok(p.endsWith('listUsed'),'read-only recovery');return history(b.page);
 }, recordDesign:record|| (async d=>({...d,id:'local'})),complete:async()=>{if(close)await close();cleared++;}});
 return {result,cleared,calls};
}
test('recovery follows server-capped pages using count and preserves quarantine',async()=>{
 const {result,cleared,calls}=await recover(page=>({ok:true,result:{count:2,list:page===1?[{id:other}]:[{model:{id}}]}}),{record:async(d,options)=>{assert.equal(options.recovery,true);return {excluded:true,modelGroupId:d.modelGroupId};}});
 assert.equal(cleared,1);assert.equal(calls.length,3);assert.equal(result.details.recovery.exclusionPreserved,true);assert.deepEqual(result.details.downloaded,[]);assert.equal(result.details.rewardVerification.status,'unverified');
});
for(const [reason,history,options] of [
 ['PROFILE_UNAVAILABLE',()=>null,{profile:{ok:false,reason:'NO_SESSION'}}],
 ['HISTORY_UNAVAILABLE',()=>({ok:false,reason:'HTTP_ERROR'}),{}],
 ['NOT_IN_HISTORY',()=>({ok:true,result:{list:[]}}),{}],
 ['INVALID_HISTORY',()=>({ok:true,result:{}}),{}],
 ['HISTORY_TRUNCATED',()=>({ok:true,result:{list:[],count:100}}),{}],
 ['REPEATED_PAGE',()=>({ok:true,result:{list:[{id:other}],count:100}}),{}],
 ['LOCAL_SAVE_FAILED',()=>({ok:true,result:{list:[{id}]}}),{record:async()=>{throw Error('private data');}}],
 ['RESERVATION_CLOSE_FAILED',()=>({ok:true,result:{list:[{id}]}}),{close:async()=>{throw Error('nonce changed');}}]
]) test('pending diagnostic '+reason+' never clears or resends',async()=>{
 const {result,cleared}=await recover(history,options);assert.equal(cleared,0);assert.equal(result.details.recovery.reason,reason);assert.ok(!JSON.stringify(result).includes('private data'));if(reason==='PROFILE_UNAVAILABLE')assert.equal(result.details.recovery.apiReason,'NO_SESSION');
});
test('Cloudflare remains a security stop',async()=>{
 await assert.rejects(recover(()=>{throw Object.assign(Error('challenge'),{code:'SECURITY_CHALLENGE'});}),{code:'SECURITY_CHALLENGE'});
});
import fs from 'node:fs';
import vm from 'node:vm';
import { generateDownloadPlan } from '../src/timeWindow.js';
import { countTodayComments } from '../src/modelCommentTask.js';
import { commentsPausedToday } from '../src/commentUsage.js';
test('scheduler regenerates only the remote remaining allowance and blocks manual completed comments',async()=>{
 const now = new Date(2026, 11, 7, 10, 0, 0);
 let launches=0;
 const source=fs.readFileSync(new URL('../src/scheduler.js',import.meta.url),'utf8').replace(/^import[\s\S]*?;\r?$/gm,'').replace(/^export /gm,'');
 const config=fixture(1);
 const context=vm.createContext({Date,console,commentRuntimeConfig,buildCommentKindPlan,countTodayComments,generateDownloadPlan,commentsPausedToday,
 readRuns:async()=>[],dailyProgress:()=>dailyProgress(config,[],now),runModelComment:async()=>{launches++;return {success:true};}});
 vm.runInContext(source,context);
 for(const source of ['manual','schedule']){
 const result=await context.executePendingTask('comments',config.tasks.comments,{source},config);
 assert.equal(result.skipped,true);
 }
 assert.equal(launches,0);
 for(const done of [0,1]){
 const c=fixture(done),task=c.tasks.comments;Object.assign(task,{commentPlanDate:'2026-12-06',timezone:'Europe/Madrid',windowStart:'08:00',windowEnd:'23:59',minIntervalMinutes:10});
 context.ensureCommentPlan(task,[],now,dailyProgress(c,[],now));
 assert.equal(task.commentPlan.length,1-done);assert.equal(task.commentKindPlan.length,1-done);
 if(!done)assert.equal(task.commentKindPlan[0],'text');else assert.equal(task.nextRunAt,'');
 }
});
import { discoverApiDesigns } from '../src/apiDesignDiscovery.js';
test('la recuperación muestra el nombre guardado también para una reserva antigua',async()=>{
  for (const saved of [true,false]) {
    const design={title:'stratum • macetero',url:'https://www.crealitycloud.com/es/model-detail/stratum-planter'};
    const {result}=await discoverApiDesigns({ownUserId:'1',pending:async()=>({...intent,...(saved?design:{})}),
      findPreviousDownload:async modelId=>{assert.equal(saved,false);assert.equal(modelId,id);return design;},
      post:async path=>path.endsWith('getInfo')?{ok:true,result:{profileUserInfo:{base:{userId:'1'}}}}:{ok:true,result:{list:[]}}});
    assert.ok(result.message.includes(design.title));assert.equal(result.details.recovery.url,design.url);
    assert.equal(result.details.recovery.reason,'NOT_IN_HISTORY');
  }
});
