import test from 'node:test';
import assert from 'node:assert/strict';
import { tryApiComment, readApiCommentHistory, reconcileCommentIntent } from '../src/apiComments.js';
import { uploadCommentImage, signImageUpload, assertCommentValidation } from '../src/apiCommentImage.js';
import { findUserCommentInFeed, eligibleCommentDesigns } from '../src/modelCommentTask.js';
const id='a'.repeat(24), next='b'.repeat(24), ok=result=>({ok:true,result});
const design=(key=id)=>({id:key,modelGroupId:key,url:`https://www.crealitycloud.com/es/model-detail/${key}`,downloadVerified:true});
const entry={id:'library',text:'Me gusta el diseño',image:{filename:'test.png'}};
function harness({kind='text', overrides={}}={}) {
 let intent=null;const calls=[],states=[];
 const options={markCommented:async(id,change)=>{states.push(change.actionState);return {...design(id),commentCompleted:change.actionState!=='ambiguous',...change};},findExisting:findUserCommentInFeed,
 pending:async()=>intent,reserve:async()=>intent?null:(intent={nonce:'n'}),complete:async()=>{intent=null;},reward:async()=>({status:'credited'}),uploadImage:async()=> 'https://pic2-cdn.creality.com/test.png',
 post:async(p,b,options)=>{
  assert.equal(options.expectedUserId,'1');calls.push([p,b]);
  if(p.endsWith('getInfo'))return ok({profileUserInfo:{base:{userId:'1'}}});
  if(p.endsWith('taskResponse'))return ok({list:[{id:'task',taskName:kind==='image'?'Image comments':'Comment on models',doneTimes:0,validTimes:kind==='image'?5:1}]});
  if(p.endsWith('modelGroupDetail'))return ok({groupItem:{id:b.id,userId:'2'}});
  if(p.endsWith('modelFeedList'))return ok({list:[],count:0});
  if(p.endsWith('/content'))return ok({list:[]});
  if(p.endsWith('postComment')){assert.equal(states.at(-1),'ambiguous');return ok({id:'publication'});}
  assert.fail(p);
 },...overrides};
 return {options,calls,states,run:(candidates=[design()])=>tryApiComment(candidates,entry,kind,'1',options)};
}
function legacyAttempt() {
 const h = harness();
 const model = { ...design(), id:'local', title:'Model T Speedster', commentKind:'text', commentActionState:'ambiguous' };
 const intent = { nonce:'old', action:'comments', userId:'1', modelId:'local', createdAt:'2026-01-01T15:39:46Z' };
 const runs = [{taskId:'comments',startedAt:'2026-01-01T15:39:00Z',finishedAt:'2026-01-01T15:40:01Z',
  details:{execution:{channel:'browser'},failures:[{code:'LOGIN_REQUIRED',url:model.url}]}}];
 const options = {...h.options, source:'manual', runs, pending:async()=>intent,
  complete:async stored=>{assert.equal(stored,intent);h.cleared=true;},
  markCommented:async (key,change)=>{assert.equal(key,model.id);return {...model,commentActionState:change.actionState,
    commentCompleted:change.actionState==='already_applied'};}};
 return Object.assign(h,{model,intent,options,resolve:()=>reconcileCommentIntent([model],'1',options)});
}

test('la ejecución manual recupera el bloqueo de Chromium de 1.0.85 tras verificar la cuenta y el historial vacío',async()=>{
 const h=legacyAttempt();
 assert.equal(await h.resolve(),null);
 assert.ok(h.cleared);
 assert.equal(h.model.commentActionState,'rejected');
 assert.equal(eligibleCommentDesigns([h.model]).length,1);
 assert.deepEqual(h.calls.map(([p])=>p.split('/').pop()),['getInfo','modelFeedList']);
 assert.equal(h.calls[1][1].modelGroupId,id);
});

test('la recuperación registra el comentario existente y termina sin publicar ni atribuir puntos',async()=>{
 const h=legacyAttempt();
 const post=h.options.post;
 h.options.post=async(...a)=>a[0].endsWith('modelFeedList')?ok({list:[{comment:{id:'posted',userId:'1'}}],count:1}):post(...a);
 const result=await h.resolve();
 assert.equal(result.skipped,true);
 assert.equal(result.details.rewardVerification.status,'unverified');
 assert.equal(h.model.commentActionState,'already_applied');
 assert.ok(h.cleared);
});

test('una respuesta perdida no habilita otro envío al mismo modelo ni bloquea otros diseños',async()=>{
 const h=legacyAttempt();
 h.intent.channel='api';
 assert.equal(await h.resolve(),null);
 assert.ok(h.cleared);
 assert.equal(h.model.commentActionState,'ambiguous');
 assert.deepEqual(eligibleCommentDesigns([h.model,design(next)]).map(d=>d.id),[next]);
});

test('una cuenta diferente, una reserva reciente o un historial incompleto no permiten repetir',async()=>{
 for(const mode of ['account','recent','partial','schedule']){
  const h=legacyAttempt();
  if(mode==='recent') h.intent.createdAt=new Date().toISOString();
  if(mode==='account') h.intent.userId='2';
  if(mode==='schedule') h.options.source='schedule';
  if(mode==='partial'){
   h.options.runs=[];
   const post=h.options.post;
   h.options.post=async(...a)=>a[0].endsWith('modelFeedList')?ok({count:5,list:[]}):post(...a);
  }
  assert.equal((await h.resolve()).details.pendingAction,'comments');
  assert.equal(h.cleared,undefined);
  assert.equal(h.model.commentActionState,'ambiguous');
 }
});

for(const kind of ['text','image']) test(`API ${kind}: publica una vez y conserva uso, puntos y adjuntos`,async()=>{
 const h=harness({kind});const r=await h.run();assert.equal(r.success,true);assert.equal(r.details.commentUsage.id,'library');assert.equal(r.details.pointsAwarded,kind==='image'?2:1);
 const mutations=h.calls.filter(([p])=>p.endsWith('postComment'));assert.equal(mutations.length,1);assert.deepEqual(mutations[0][1].item.pictures,kind==='image'?['https://pic2-cdn.creality.com/test.png']:[]);assert.deepEqual(h.states,['ambiguous','published']);assert.equal(await h.options.pending(),null);
});
test('la pérdida de respuesta bloquea repeticiones y Chromium incluso con otra clase de comentario',async()=>{
 const h=harness();const post=h.options.post;let mutations=0;
 h.options.post=async(...args)=>args[0].endsWith('postComment')?(mutations++,Promise.reject(Error('lost'))):post(...args);
 assert.equal((await h.run()).success,false);assert.equal((await h.run()).details.pendingAction,'comments');
 assert.equal((await tryApiComment([design()],entry,'image','1',h.options)).details.pendingAction,'comments');assert.equal(mutations,1);
});
test('respuesta sin ID no confirma publicación ni consume un uso',async()=>{
 const h=harness();const post=h.options.post;h.options.post=async(...a)=>a[0].endsWith('postComment')?ok({}):post(...a);
 const r=await h.run();assert.equal(r.success,false);assert.equal(r.details.commentUsage,undefined);assert.ok(await h.options.pending());
});
test('rechazo explícito permite revisión sin duplicar mediante el navegador',async()=>{
 const h=harness();const post=h.options.post;h.options.post=async(...a)=>a[0].endsWith('postComment')?{ok:false,reason:'API_ERROR'}:post(...a);
 assert.equal((await h.run()).success,false);assert.deepEqual(h.states,['ambiguous','rejected']);assert.equal(await h.options.pending(),null);
});
test('publicación sin recompensa consume uso pero no suma puntos',async()=>{
 const h=harness({overrides:{reward:async()=>({status:'not_credited'})}});const r=await h.run();assert.equal(r.success,false);assert.equal(r.details.acted.length,0);assert.equal(r.details.commented.length,1);assert.equal(r.details.commentUsage.increment,1);
});
test('fallo de recompensa conserva la publicación y el uso de biblioteca',async()=>{
 const h=harness({overrides:{reward:async()=>{throw Error('timeout');}}});const r=await h.run();assert.equal(r.success,false);assert.equal(r.details.commentUsage.increment,1);assert.equal(r.details.commented.length,1);assert.equal(await h.options.pending(),null);
});
test('comentario externo se registra sin consumir la biblioteca',async()=>{
 const h=harness();const post=h.options.post;h.options.post=async(...a)=>a[0].endsWith('modelFeedList')?ok({list:[{comment:{id:'old',userId:'1',content:'externo'}}],count:1}):post(...a);
 const r=await h.run();assert.equal(r.skipped,true);assert.deepEqual(h.states,['already_applied']);assert.equal(r.details.commentUsage,undefined);assert.equal(h.calls.some(([p])=>p.endsWith('postComment')),false);
});
test('favorito no verificable conserva prioridad y vuelve al navegador antes de otro diseño',async()=>{
 const h=harness();const post=h.options.post;h.options.post=async(...a)=>a[0].endsWith('modelFeedList')?ok({list:[],count:3}):post(...a);
 assert.equal(await h.run([design(),design(next)]),null);assert.equal(h.calls.filter(([p])=>p.endsWith('modelGroupDetail')).length,1);assert.equal(h.states.length,0);
});
test('exclusiones, propietario y exclusión añadida durante la consulta impiden publicaciones',async()=>{
 for(const overrides of [{excluded:[design()]},{canUse:async()=>false}]) {
  const h=harness({overrides});assert.equal((await h.run()).skipped,true);assert.equal(h.states.length,0);
 }
 const h=harness();const post=h.options.post;h.options.post=async(...a)=>a[0].endsWith('modelGroupDetail')?ok({groupItem:{id,userId:'1'}}):post(...a);
 assert.equal((await h.run()).skipped,true);assert.equal(h.states.length,0);
});
test('historial exige páginas completas sin repeticiones ni cambios de total',async()=>{
 const list=Array.from({length:100},(_,i)=>({comment:{id:String(i),userId:'2'}}));
 for(const feed of [{list:[],count:1},{list,count:200},{list:[],count:-1},{list:[]},{list:[{}],count:2}]) assert.equal(await readApiCommentHistory(id,'1',{post:async()=>ok(feed),findExisting:findUserCommentInFeed}),null);
 let pages=0;assert.deepEqual(await readApiCommentHistory(id,'1',{post:async()=>ok(++pages===1?{list,count:101}:{list:[{comment:{id:'last',userId:'2'}}],count:101}),findExisting:findUserCommentInFeed}),{existing:null});assert.equal(pages,2);
});
test('Cloudflare y cancelación no activan respaldo silencioso',async()=>{
 const h=harness({overrides:{post:async()=>{throw Object.assign(Error('challenge'),{code:'SECURITY_CHALLENGE'});}}});await assert.rejects(h.run(),{code:'SECURITY_CHALLENGE'});
});
test('contenido rechazado no se publica ni se reintenta en Chromium',async()=>{
 const h=harness();const post=h.options.post;h.options.post=async(...a)=>a[0].endsWith('/content')?ok({list:[{riskLevel:'block'}]}):post(...a);
 assert.equal((await h.run()).success,false);assert.equal(h.states.length,0);
});
test('subida de imagen usa autorización temporal, validación y prohíbe redirecciones',async()=>{
 const credentials={accessKeyId:'temporary',secretAccessKey:'test-secret',sessionToken:'session'};let uploaded=false,validated=false;
 const url=await uploadCommentImage(entry.image,'/images',{readFile:async()=>Buffer.from('fixture'),post:async(p,b)=>p.endsWith('getAliyunInfo')?ok({aliyunInfo:credentials}):(validated=true,assert.match(b.images[0].imageUrl,/^https:\/\/pic2-cdn.creality.com\//),ok({list:[]})),fetch:async(url,options)=>{uploaded=true;assert.match(url,/^https:\/\/pic2-creality.oss-us-east-1.aliyuncs.com\//);assert.equal(options.redirect,'error');assert.equal(options.method,'PUT');assert.match(options.headers.Authorization,/^OSS temporary:/);return {ok:true};}});
 assert.equal(uploaded,true);assert.equal(validated,true);assert.match(url,/\.png$/);
 assert.equal(signImageUpload(Buffer.from('x'),'image/png','key',credentials,new Date(0)).Date,'Thu, 01 Jan 1970 00:00:00 GMT');
});
test('validación rechaza listas inválidas y la subida fallida nunca publica',async()=>{
 for(const list of [false,[null],[{isPorn:true}]]) assert.throws(()=>assertCommentValidation(ok({list}),'imagen'));
 await assert.rejects(uploadCommentImage({filename:'test.exe'},'/images'));
 const h=harness({kind:'image',overrides:{uploadImage:async()=>{throw Error('upload');}}});assert.equal((await h.run()).success,false);assert.equal(h.states.length,0);
});
test('un intento ambiguo no vuelve a ser candidato aunque no esté completado',()=>{
 assert.equal(eligibleCommentDesigns([{...design(),commentActionState:'ambiguous'}],'1').length,0);
});
test('subida API no disponible permite respaldo antes de publicar',async()=>{
 const h=harness({kind:'image',overrides:{uploadImage:async()=>{throw Object.assign(Error('unavailable'),{code:'COMMENT_IMAGE_API_UNAVAILABLE'});}}});assert.equal(await h.run(),null);assert.equal(h.states.length,0);
});
test('una API sin sesión conserva el respaldo sin enviar comentarios',async()=>{
 const h=harness({overrides:{post:async()=>({ok:false,reason:'NO_SESSION'})}});assert.equal(await h.run(),null);assert.equal(h.states.length,0);
});
