import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { withShopRedemption } from '../src/apiShopIntents.js';
import { tryApiShopRedemption } from '../src/apiShopRedemption.js';
import { normalizeProduct, normalizeShopRegion } from '../src/shopGoal.js';
const ok=result=>({ok:true,result});
const goal={productId:'reward',name:'Premio',region:'ES',points:100,scheduledAt:'2026-12-05T12:00:00Z'};
const product={id:'reward',name:'Premio',type:1,kwBeans:100,userKwBeans:200,currentQuanity:1,stockStatus:1,goodsStatus:0,payMethod:1,minQuantity:1};
const address={country:'ES',name:'Test',zipCode:'12345',province:'Test',phoneNumber:'000',detail:'Test address',city:'Test',isDefault:1};
async function fixture(fn){const directory=await fs.mkdtemp(path.join(os.tmpdir(),'cc-shop-'));try{await fn(directory);}finally{await fs.rm(directory,{recursive:true,force:true});}}
function harness(directory,{detail=product,addresses=[address],submission=ok({orderNo:'ORDER-1'}),override,signal}={}){
 const calls=[];let profileCalls=0,site='ES';
 const post=async(p,b,options)=>{
  assert.equal(options.expectedUserId,'1');calls.push([p,b]);const changed=await override?.(p,b,calls);if(changed)return changed;
  if(p.endsWith('getInfo')){profileCalls++;return ok({profileUserInfo:{base:{userId:'1'}},walletUserInfo:{kwbeans:profileCalls>2?100:200},memberUserInfo:{level:1}});}
  if(p.endsWith('getIntegratedSiteList'))return ok([{site:'ES'},{site:'Global'}]);
  if(p.endsWith('getIntegratedUserSite'))return ok({otherSite:{site}});
  if(p.endsWith('saveUserSite')){site=b.site;return ok({});}
  if(p.endsWith('goods/list'))return ok({list:[detail],totalCount:1});
  if(p.endsWith('clientDetail'))return ok(detail);
  if(p.endsWith('userAddressList'))return ok({list:addresses,count:addresses.length});
  if(p.endsWith('getConfig'))return ok({settings:{needTaxCountryList:[]}});
  if(p.endsWith('/buy')){assert.equal(b.buyNum,1);const accounts=await fs.readdir(directory);assert.ok(accounts.length);assert.ok(await fs.readFile(path.join(directory,accounts[0],'pending.json'),'utf8'));return typeof submission==='function'?submission():submission;}
  assert.fail(p);
 };
 return {calls,post,run:(selected=goal)=>withShopRedemption('1',selected,reservation=>tryApiShopRedemption(selected,{userId:'1',normalizeProduct,reservation,post,signal}),{directory})};
}
for(const type of [1,2])test(`tipo ${type}: confirma pedido, una unidad y saldo sin guardar dirección`,()=>fixture(async dir=>{
 const h=harness(dir,{detail:{...product,type}});const result=await h.run();assert.equal(result.orderNumber,'ORDER-1');assert.equal(result.remainingPoints,100);assert.equal(result.execution.channel,'api');
 const buy=h.calls.find(([p])=>p.endsWith('/buy'));assert.equal(buy[0],type===1?'/api/rest/lottery/goods/buy':'/api/cxy/v2/goods/buy');if(type===2)assert.equal(buy[1].address.detail,'Test address');
 const account=(await fs.readdir(dir))[0];const files=await fs.readdir(path.join(dir,account));assert.equal(files.length,1);assert.equal((await fs.readFile(path.join(dir,account,files[0]),'utf8')).includes('Test address'),false);
 const recovered=await h.run();assert.equal(recovered.recoveredSubmission,true);assert.ok(Number.isNaN(recovered.availablePoints));assert.equal(h.calls.filter(([p])=>p.endsWith('/buy')).length,1);
}));
for(const submission of [{ok:false,reason:'NETWORK_ERROR'},ok({}),()=>{throw Error('response lost');}])test('canje incierto bloquea cualquier objetivo y el respaldo tras reiniciar',()=>fixture(async dir=>{
 const h=harness(dir,{submission});await assert.rejects(h.run());let fallback=false;
 await assert.rejects(withShopRedemption('1',{...goal,productId:'other'},async()=>{fallback=true;},{directory:dir}),{code:'SHOP_REDEEM_UNVERIFIED'});assert.equal(fallback,false);
}));
test('rechazo explícito libera la reserva sin utilizar el navegador en la ejecución',()=>fixture(async dir=>{
 const h=harness(dir,{submission:{ok:false,reason:'API_ERROR',code:7}});await assert.rejects(h.run(),{code:'SHOP_REDEEM_REJECTED'});const next=harness(dir);assert.equal((await next.run()).success,true);
}));
test('fallo de saldo posterior no pierde el pedido confirmado',()=>fixture(async dir=>{
 let profiles=0;const h=harness(dir,{override:async p=>{if(p.endsWith('getInfo') && ++profiles===3)throw Error('balance unavailable');}});const result=await h.run();assert.equal(result.success,true);assert.ok(Number.isNaN(result.remainingPoints));assert.equal((await h.run()).orderNumber,result.orderNumber);
}));
for(const detail of [{...product,kwBeans:101},{...product,name:'Otro'}])test('cambio de precio o producto detiene antes de gastar puntos',()=>fixture(async dir=>{
 const h=harness(dir,{detail});await assert.rejects(h.run(),{code:'SHOP_GOAL_CHANGED'});assert.equal(h.calls.some(([p])=>p.endsWith('/buy')),false);
}));
for(const detail of [{...product,payMethod:2},{...product,minQuantity:2},{...product,type:3}])test('moneda, cantidad y tipo no compatibles no se envían',()=>fixture(async dir=>{
 await assert.rejects(harness(dir,{detail}).run(),{code:'SHOP_GOAL_UNSUPPORTED'});
}));
test('saldo insuficiente y falta de stock conservan la espera sin reservas',()=>fixture(async dir=>{
 assert.equal((await harness(dir,{detail:{...product,userKwBeans:50}}).run()).insufficient,true);
 assert.equal((await harness(dir,{detail:{...product,currentQuanity:0}}).run()).unavailable,true);
}));
test('respeta descuento de primer pedido y precio para no miembros',()=>fixture(async dir=>{
 const discounted=harness(dir,{detail:{...product,kwBeans:150,firstOrderKwBeans:100,promotionType:'first_order_discount'}});assert.equal((await discounted.run()).product.points,100);
 const member=harness(dir,{detail:{...product,memberLevel:[2],vipPrice:150}});await assert.rejects(member.run({...goal,scheduledAt:'new'}),{code:'SHOP_GOAL_CHANGED'});
}));
for(const addresses of [[],[{...address,phoneNumber:''}],[{...address,isDefault:0},{...address,isDefault:0}]])test('dirección ausente, incompleta o ambigua no gasta puntos',()=>fixture(async dir=>{
 const h=harness(dir,{detail:{...product,type:2},addresses});await assert.rejects(h.run(),{code:'SHOP_ADDRESS_REQUIRED'});assert.equal(h.calls.some(([p])=>p.endsWith('/buy')),false);
}));
test('identificador fiscal requerido se valida antes de enviar',()=>fixture(async dir=>{
 const h=harness(dir,{detail:{...product,type:2},override:async p=>p.endsWith('getConfig')?ok({settings:{needTaxCountryList:['ES']}}):null});await assert.rejects(h.run(),{code:'SHOP_ADDRESS_REQUIRED'});
}));
test('región Global se selecciona y verifica antes de consultar el premio',()=>fixture(async dir=>{
 assert.equal(normalizeShopRegion('global'),'Global');const h=harness(dir);assert.equal((await h.run({...goal,region:'Global'})).success,true);assert.ok(h.calls.some(([p,b])=>p.endsWith('saveUserSite') && b.site==='Global'));
}));
test('historial de catálogo incompleto y API sin sesión permiten respaldo sin comprar',()=>fixture(async dir=>{
 const h=harness(dir,{override:async p=>p.endsWith('goods/list')?ok({list:[],totalCount:20}):null});assert.equal(await h.run(),null);
 const missing=harness(dir,{override:async()=>({ok:false,reason:'NO_SESSION'})});assert.equal(await missing.run(),null);
}));
test('cambio de cuenta, Cloudflare y cancelación no envían pedidos',()=>fixture(async dir=>{
 const h=harness(dir,{override:async p=>p.endsWith('getInfo')?ok({profileUserInfo:{base:{userId:'2'}}}):null});await assert.rejects(h.run(),{code:'SHOP_ACCOUNT_CHANGED'});
 const cf=harness(dir,{override:async()=>{throw Object.assign(Error('challenge'),{code:'SECURITY_CHALLENGE'});}});await assert.rejects(cf.run(),{code:'SECURITY_CHALLENGE'});
 const c=new AbortController();c.abort(Error('cancelled'));await assert.rejects(harness(dir,{signal:c.signal}).run(),/cancelled/);
}));
test('dos canjes concurrentes de una cuenta no entran al envío a la vez',()=>fixture(async dir=>{
 let release,entered;const wait=new Promise(r=>release=r),ready=new Promise(r=>entered=r);
 const first=withShopRedemption('1',goal,async()=>{entered();await wait;return null;},{directory:dir});await ready;
 await assert.rejects(withShopRedemption('1',goal,async()=>assert.fail(),{directory:dir}),{code:'SHOP_REDEEM_UNVERIFIED'});release();await first;
}));
test('los pedidos confirmados anteriores siguen protegidos al programar otro objetivo',()=>fixture(async dir=>{
 const h=harness(dir);await h.run();await h.run({...goal,scheduledAt:'later'});assert.equal((await h.run()).recoveredSubmission,true);assert.equal(h.calls.filter(([p])=>p.endsWith('/buy')).length,2);
}));
test('precio y región se revalidan inmediatamente antes de reservar',()=>fixture(async dir=>{
 let details=0;const changed=harness(dir,{override:async p=>p.endsWith('clientDetail') && ++details===2?ok({...product,kwBeans:300}):null});await assert.rejects(changed.run(),{code:'SHOP_GOAL_CHANGED'});assert.equal(changed.calls.some(([p])=>p.endsWith('/buy')),false);
 let regions=0;const regional=harness(dir,{override:async p=>p.endsWith('getIntegratedUserSite') && ++regions===2?ok({otherSite:{site:'US'}}):null});await assert.rejects(regional.run(),{code:'SHOP_REGION_UNVERIFIED'});
}));
test('un registro corrupto no habilita canjes nuevos',()=>fixture(async dir=>{
 const h=harness(dir,{submission:ok({})});await assert.rejects(h.run());const account=(await fs.readdir(dir))[0];await fs.writeFile(path.join(dir,account,'pending.json'),'{');
 await assert.rejects(withShopRedemption('1',goal,async()=>assert.fail('No debe enviar'),{directory:dir}),{code:'SHOP_REDEEM_UNVERIFIED'});
}));
