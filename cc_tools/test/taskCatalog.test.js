import test from 'node:test';
import assert from 'node:assert/strict';
import { updateTaskCatalog } from '../src/taskCatalog.js';
import { dailyProgress, catalogEntries } from '../src/dailyProgress.js';

function config() {
  return {timezone:'Europe/Madrid', crealityProfile:{userId:'A'},dailyProgress:{tasks:{}},
    tasks:{comments:{enabled:true,imageDailyLimit:5,textDailyLimit:1},modelDownloads:{enabled:true,dailyLimit:7}}};
}
const read = (c, records, iso) => updateTaskCatalog(c, records, new Date(iso));
const text = {commentText:{valid:1},modelDownloads:{valid:3}};

test('una ausencia pausa la tarea; solo un segundo día consecutivo la oculta y al volver respeta la preferencia',()=>{
  const c=config();
  const day1='2026-12-07T21:59:00Z',day2='2026-12-07T23:01:00Z';
  read(c,text,day1);
  let progress=dailyProgress(c,[],new Date(day1));
  assert.equal(progress.limits.comments,1);
  assert.equal(progress.remaining.modelDownloads,3);
  assert.equal(progress.catalog.comments.missingDays,0);
  assert.equal(progress.catalog.modelBoosts.missingDays,1);
  read(c,text,day1);
  assert.equal(catalogEntries(c).modelBoosts.missingDays,1);
  read(c,text,day2);
  assert.equal(catalogEntries(c).modelBoosts.missingDays,2);
  c.tasks.modelDownloads.enabled=false;
  read(c,{modelBoosts:{valid:2},modelDownloads:{valid:14}},day2);
  progress=dailyProgress(c,[],new Date(day2));
  assert.equal(progress.catalog.modelBoosts.missingDays,0);
  assert.equal(progress.limits.modelBoosts,2);
  assert.equal(progress.limits.modelDownloads,14);
  assert.equal(progress.remaining.modelDownloads,7);
  assert.equal(c.tasks.modelDownloads.enabled,false);
  assert.equal(progress.catalog.comments.missingDays,1);
});

test('dos consultas sin un día consecutivo no ocultan un módulo y otra cuenta no hereda la pausa',()=>{
  const c=config();
  read(c,text,'2026-12-05T12:00Z');
  read(c,text,'2026-12-07T12:00Z');
  assert.equal(catalogEntries(c).finishPrint.missingDays,1);
  c.crealityProfile.userId='B';
  assert.deepEqual(catalogEntries(c),{});
  read(c,text,'2026-12-08T12:00Z');
  assert.equal(catalogEntries(c).finishPrint.missingDays,1);
  assert.equal(catalogEntries(c).rateMake.missingDays,1);
  read(c,{rateMake:{valid:2}},'2026-12-08T12:05Z');
  assert.equal(catalogEntries(c).rateMake.missingDays,0);
  assert.equal(catalogEntries(c).rateMake.limit,2);
  assert.equal(catalogEntries(c).creality,undefined);
});
