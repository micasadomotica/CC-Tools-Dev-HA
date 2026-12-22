import test from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { postComment } from '../src/modelCommentTask.js';
test('Chromium distingue una redirección al login antes y después del POST', async () => {
 const browser=await chromium.launch({headless:true,...(process.platform==='win32'?{channel:'chrome'}:{})});
 try {
  const page=await browser.newPage();
  let requests=0;
  await page.route('**/*',route=>{
   if(route.request().method()==='POST') {
    requests++;
    return route.abort();
   }
   const send=route.request().url().endsWith('after') ? "await fetch('/api/cxy/comment/postComment',{method:'POST'}).catch(()=>{});" : '';
   return route.fulfill({contentType:'text/html',body:`<textarea></textarea><button onclick="(async()=>{${send}location.href='https://id.creality.com/connect?lang=es'})()">Publicar</button>`});
  });
  for (const phase of ['before','after']) {
   await page.goto('https://www.crealitycloud.com/es/model-detail/'+phase);
   await assert.rejects(postComment(page,{text:'Prueba'},'text'),{
    code:phase==='before'?'COMMENT_LOGIN_BEFORE_SEND':'COMMENT_PUBLICATION_UNCERTAIN'
   });
   assert.equal(requests,phase==='before'?0:1);
  }
 } finally {await browser.close();}
});

test('Chromium publica después de guardar el intento y distingue rechazo de respuesta incierta',async()=>{
 const browser=await chromium.launch({headless:true,...(process.platform==='win32'?{channel:'chrome'}:{})});
 try {
  const page=await browser.newPage();let body={code:0,result:{id:'posted'}},requests=0,reserved=false;
  await page.route('**/*',route=>{
   if(route.request().method()==='POST') {assert.equal(reserved,true);requests++;return route.fulfill({contentType:'application/json',body:JSON.stringify(body)});}
   return route.fulfill({contentType:'text/html',body:`<textarea></textarea><button onclick="fetch('/api/cxy/comment/postComment',{method:'POST',body:'{}'})">Publicar</button>`});
  });
  await page.goto('https://www.crealitycloud.com/es/model-detail/fixture');
  const before=async()=>{reserved=true;};
  assert.equal((await postComment(page,{text:'Buen modelo'},'text',before)).response.result.id,'posted');
  body={code:1,msg:'Rejected'};await assert.rejects(postComment(page,{text:'Buen modelo'},'text',before),{code:'COMMENT_REJECTED'});
  body={code:0,result:{}};await assert.rejects(postComment(page,{text:'Buen modelo'},'text',before),{code:'COMMENT_PUBLICATION_UNCERTAIN'});
  const count=requests;await assert.rejects(postComment(page,{text:'Buen modelo'},'text',async()=>{throw Error('storage');}),/storage/);assert.equal(requests,count);
 } finally {await browser.close();}
});
