import test from 'node:test';
import assert from 'node:assert/strict';
import { tryApiSession, captureBrowserApiSession } from '../src/apiSessionBridge.js';
import { clearApiSession, apiSessionUserId } from '../src/apiSession.js';
const config = () => ({crealityProfile:{userId:'123'},crealitySession:{autoLoginEnabled:true}});
const profile = id => ({ok:true,result:{profileUserInfo:{base:{userId:id}}}});
test.afterEach(clearApiSession);
test('la pausa de Cloudflare exige navegador aunque la API funcione', async () => {
  const c=config(); c.automationHealth={state:'paused',reasonCode:'SECURITY_CHALLENGE'};
  const result=await tryApiSession({loadConfig:async()=>c,post:()=>assert.fail('API no debe ejecutarse')});
  assert.equal(result.reason,'BROWSER_VERIFICATION_REQUIRED');
});
test('API confirma solo la cuenta configurada y rechaza cambios durante la petición', async () => {
  const c=config();
  assert.equal((await tryApiSession({loadConfig:async()=>c,post:async()=>profile('123')})).authenticated,true);
  assert.equal((await tryApiSession({loadConfig:async()=>c,post:async()=>profile('456')})).authenticated,false);
  assert.equal((await tryApiSession({loadConfig:async()=>c,post:async()=>{c.crealityProfile.userId='456';return profile('123');}})).authenticated,false);
});
test('desactivar autologin durante una petición impide recuperar por navegador', async () => {
  const c=config();
  const result=await tryApiSession({requireAutoLogin:true,loadConfig:async()=>c,post:async()=>{
    c.crealitySession.autoLoginEnabled=false;return {ok:false,reason:'NETWORK_ERROR'};
  },recover:()=>assert.fail('No recuperar')});
  assert.equal(result.reason,'RECOVERY_CANCELLED');
});
test('captura del navegador valida origen, perfil e identidad y no persiste con autologin apagado', async () => {
  const c=config();c.crealitySession.autoLoginEnabled=false;
  let deleted=false;
  const response={url:()=> 'https://api.crealitycloud.com/api/cxy/v3/user/getInfo',request:()=>({allHeaders:async()=>({__cxy_token_:'fake',__cxy_uid_:'123'})})};
  const opts={loadConfig:async()=>c,captureAccount:async(state,enabled)=>{assert.equal(state,null);assert.equal(enabled,false);deleted=true;}};
  assert.equal(await captureBrowserApiSession({},response,{code:0,result:profile('123').result},opts),true);
  assert.equal(apiSessionUserId(),'123');assert.equal(deleted,true);
  assert.equal(await captureBrowserApiSession({},response,{code:0,result:profile('456').result},opts),false);
  assert.equal(apiSessionUserId(),'');
  response.url=()=> 'https://other.invalid/api/cxy/v3/user/getInfo';
  assert.equal(await captureBrowserApiSession({},response,{code:0,result:profile('123').result},opts),false);
});
