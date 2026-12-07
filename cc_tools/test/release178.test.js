import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
const isolatedDir=await fs.mkdtemp(path.join(os.tmpdir(),'cc-178-'));
process.env.CCTOOLS_DATA_DIR=isolatedDir;
const {recoverPendingDownload}=await import('../src/apiDesignDiscovery.js');
const id='a'.repeat(24), intent={userId:'1',modelId:id};
for(const mode of ['found','missing','wrong-account','save-fails','history-fails']) test('recovery '+mode,async()=>{
 let cleared=0,saved=0;
 const result=await recoverPendingDownload(intent,{ownUserId:'1',post:async(p,b)=>{
  if(p.endsWith('getInfo'))return {ok:true,result:{profileUserInfo:{base:{userId:mode==='wrong-account'?'2':'1'}}}};
  assert.ok(p.endsWith('listUsed'),'recovery must never send a download');
  return {ok:mode!=='history-fails',result:{list:mode==='missing'?[]:[{id,groupName:'Model'}]}};
 },recordDesign:async record=>{saved++;assert.equal(record.rewardStatus,'unverified');return mode==='save-fails'?null:{...record,id:'local'};},complete:async()=>{cleared++;}});
 assert.equal(cleared,mode==='found'?1:0);
 assert.equal(result.success,mode==='found');
 if(mode==='found')assert.equal(result.details.downloaded.length,0);
});
test('clear log view preserves operational evidence and isolates time window',async()=>{
 const dir=isolatedDir;
 process.env.CCTOOLS_DATA_DIR=dir;
 const {clearVisibleRuns,readRuns,appendRun}=await import('../src/storage.js');
 try {
  const now=Date.now();
  await fs.writeFile(path.join(dir,'runs.json'),JSON.stringify([{id:'old',createdAt:new Date(now-90000000).toISOString()},{id:'recent',createdAt:new Date(now-1000).toISOString(),details:{commentUsage:{increment:1}}}]));
  assert.equal((await clearVisibleRuns('24h',now)).cleared,1);
  let runs=await readRuns();assert.equal(runs.length,2);assert.equal(runs[0].logClearedAt,undefined);assert.equal(runs[1].details.commentUsage.increment,1);
  await assert.rejects(clearVisibleRuns('invalid'));
  await Promise.all([clearVisibleRuns('all',now),appendRun({id:'new',createdAt:new Date(now+1000).toISOString()})]);
  runs=await readRuns();assert.equal(runs.filter(r=>!r.logClearedAt).length,1);
 } finally {await fs.rm(dir,{recursive:true,force:true});}
});
