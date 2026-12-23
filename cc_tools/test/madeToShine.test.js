import test from 'node:test';
import assert from 'node:assert/strict';
import { shineEvents, processShine, shineEnded, verifyShineSession, requestShine } from '../src/madeToShine.js';
import { uniquePrinterByName } from '../src/finishPrintDiscovery.js';

const id = n => String(n).padStart(24, '0');

test('el cierre usa el calendario publicado y respeta una ampliación de Creality', () => {
  const end = Date.parse('2027-01-07T15:59:59.236Z');
  assert.equal(shineEnded({}, end - 1), false);
  assert.equal(shineEnded({}, end), true);
  assert.equal(shineEnded({ votingEnd: end + 60000 }, end), false);
  assert.equal(shineEnded({ ended: true }, end - 1), true);
});

test('una pausa temporal mantiene el módulo, el cierre confirmado detiene la programación', async () => {
  const state = { enabled: true };
  const info = { year: 2026, currentStageCode: 3, voteOpen: false, serverTime: 1797960634242 };
  const request = async () => info;
  await processShine(state, 'run', { request });
  assert.equal(state.enabled, true);
  assert.equal(shineEnded(state, info.serverTime), false);
  info.currentStageCode = 4;
  await processShine(state, 'run', { request });
  assert.equal(state.enabled, false);
  assert.equal(shineEnded(state, info.serverTime), true);
});

function campaign() {
  const awards = Array.from({ length: 9 }, (_, i) => ({ id: id(i), name: 'Premio ' + i,
    openVote: true, awardType: i < 4 ? 1 : 2, votesPerSubmit: i < 4 ? 2 : 3 }));
  const nominations = Object.fromEntries(awards.map((award, i) => [award.id,
    Array.from({ length: award.votesPerSubmit }, (_, n) => id(100 + i * 10 + n))]));
  const state = {};
  const fixture = { time: Date.parse('2026-12-22T10:00:00Z'), votes: structuredClone(nominations),
    tickets: 2, submissions: [], draws: 0, nominations, state, open: true };
  async function request(method, path, body) {
    switch (path.split('/').pop()) {
      case 'info': return { year: 2026, voteOpen: fixture.open, currentStageCode: 3,
        serverTime: fixture.time, currentStageStartAt: fixture.time - 100, currentStageEndAt: fixture.time + 86400000 };
      case 'awards': return awards;
      case 'myTodayVotes': return { list: Object.entries(fixture.votes).map(([awardId, ids]) => ({ awardId, nominationIds: [...ids] })) };
      case 'nominees': {
        if (body.awardId === fixture.slowAward) throw new Error('timeout');
        const award = awards.find(item => item.id === body.awardId);
        const list = nominations[award.id].map(value => ({ id: value, awardId: award.id, votedByMe: value === fixture.conflict }));
        return { award, creatorList: list, modelList: list };
      }
      case 'submit':
        assert.equal(method, 'POST');
        assert.equal(body.nominationIds.length, 1);
        fixture.submissions.push(body.nominationIds[0]);
        if (fixture.ignoreVote) return {};
        if (fixture.loseVote) throw new Error('timeout');
        (fixture.votes[body.awardId] ||= []).push(body.nominationIds[0]);
        return {};
      case 'getBoostLottery':
        assert.equal(body.lotteryType, 7);
        return { id: 178, lotteryType: fixture.channel ?? 7, annualGala: '2026' };
      case 'getMyLotteryTimes': return { myLotteryTimes: fixture.tickets };
      case 'lottery':
        assert.equal(body.id, 178);
        fixture.draws++;
        if (fixture.rejectDraw) throw Object.assign(new Error('rechazado'),{code:'API_ERROR'});
        if (fixture.loseDraw) throw new Error('timeout');
        fixture.tickets--;
        return { lotteryStatus: 1, winLottery: { awardName: '100 puntos' } };
      default: assert.fail(path);
    }
  }
  fixture.request = request;
  fixture.run = (action, options = {}) => processShine(state, action, { request, save: async () => {}, ...options });
  return fixture;
}

test('creadores 0/8 con modelos 15/15 distingue pendientes y solo reintenta con confirmación manual', async () => {
  const f = campaign();
  await f.run('enable');
  for (let i=0; i<4; i++) {
    for (const candidate of f.votes[id(i)]) f.state.sent[candidate] = true;
    delete f.votes[id(i)];
  }
  let trace = {};
  await f.run('creators', {trace});
  assert.equal(f.draws,0);
  assert.equal(f.submissions.length,0);
  const [event] = shineEvents('creators', f.state, trace, []);
  assert.equal(event.status,'pending');
  assert.match(event.message,/0\/8/);
  assert.equal(event.details.ballot.pending,4);
  f.conflict = f.nominations[id(0)][0];
  trace = {};
  await f.run('creators',{trace,recheck:true});
  assert.equal(f.submissions.length,6);
  assert.match(trace.creators.reasons[0],/historial/);
  f.conflict = null;
  trace = {};
  await f.run('creators',{trace,recheck:true});
  assert.equal(new Set(f.submissions).size,8);
  assert.equal(f.submissions.length,8);
  assert.equal(shineEvents('creators', f.state, trace, [])[0].status,'success');
});

test('una respuesta sin voto en el historial no permite repetirlo inmediatamente', async () => {
  const f = campaign();
  await f.run('enable');
  delete f.votes[id(0)];
  f.ignoreVote = true;
  const trace = {};
  await assert.rejects(f.run('creators', {trace}), /sin confirmar/);
  f.state.error = 'Voto enviado sin confirmar';
  assert.equal(shineEvents('creators', f.state, trace, [])[0].status,'pending');
  await f.run('creators',{recheck:true});
  assert.equal(f.submissions.length,1);
});

test('la programación separa los dos recuentos del error del sorteo', async () => {
  const f = campaign();
  await f.run('enable');
  f.votes = {};
  f.rejectDraw = true;
  const trace = {};
  await assert.rejects(f.run('run',{trace}), /rechazado/);
  f.state.error = 'rechazado';
  const events = shineEvents('run',f.state,trace,[]);
  assert.deepEqual(events.map(e=>[e.details.action,e.status,e.details.ballot?.confirmed]),
    [['creators','success',8],['models','success',15],['draw','error',undefined]]);
});

test('recupera la sesión existente de Chromium y vuelve a comprobar la identidad sin cambiar de cuenta',async()=>{
  let active = '';
  const sessionId = () => active;
  const profile = async () => active ? {ok:true,result:{profileUserInfo:{base:{userId:active}}}} : {ok:false,reason:'NO_SESSION'};
  const restore = async () => {active='123';return {authenticated:true};};
  await verifyShineSession('123', undefined, {profile,sessionId,restore});
  assert.equal(active,'123');
  active='';
  await assert.rejects(verifyShineSession('123',undefined,{profile,sessionId,restore:async()=>{
    active='456';return {authenticated:true};
  }}), /cuenta configurada/);
});

test('si cambia la sesión solo reintenta lecturas de la misma cuenta', async () => {
  const {rememberApiSession, clearApiSession} = await import('../src/apiSession.js');
  const changed = () => Object.assign(new Error('changed'), {code:'SESSION_CHANGED'});
  rememberApiSession({__cxy_uid_:'123', __cxy_token_:'test'});
  try {
    for (const [step, repeat] of [['annualGala/vote/myTodayVotes',true],['annualGala/vote/submit',false],['tLottery/lottery',false]]) {
      let count = 0;
      const response = requestShine(step.startsWith('tLottery') ? 'GET' : 'POST',
        '/api/rest/lottery/' + step, {}, {expectedUserId:'123'}, async () => {
          if (++count === 1) throw changed();
          return {ok:true,result:'ok'};
        });
      if (repeat) assert.equal(await response,'ok');
      else await assert.rejects(response,{code:'SESSION_CHANGED'});
      assert.equal(count, repeat ? 2 : 1);
    }
    let checks = 0;
    await verifyShineSession('123', undefined, {profile:async()=>{
      if (++checks === 1) throw changed();
      return {ok:true,result:{profileUserInfo:{base:{userId:'123'}}}};
    }});
    assert.equal(checks,2);
    checks=0;
    await assert.rejects(verifyShineSession('456',undefined,{profile:async()=>{checks++;throw changed();}}),{code:'SESSION_CHANGED'});
    assert.equal(checks,1);
  } finally {clearApiSession();}
});

test('solo las lecturas de candidaturas e historial permiten repetir un POST lento',async()=>{
  for (const [step,count] of [['annualGala/vote/myTodayVotes',2],['annualGala/vote/nominees',2],['annualGala/vote/submit',1],['tLottery/lottery',1]]) {
    let calls=0;
    const call=async (path,body,options)=>{
      calls++;
      if (calls===2) assert.equal(options.timeoutMs,30000);
      return {ok:false,reason:'API_TIMEOUT'};
    };
    await assert.rejects(requestShine(step.startsWith('tLottery')?'GET':'POST','/api/rest/lottery/'+step,{}, {}, call),{code:'API_TIMEOUT'});
    assert.equal(calls,count);
  }
});

test('rechazo explícito del sorteo conserva los votos y el saldo y espera una acción manual', async()=>{
  const f=campaign();
  f.votes={};
  f.tickets=1;
  await f.run('enable');
  f.rejectDraw=true;
  await assert.rejects(f.run('creators'),/Saldo sin cambios/);
  assert.equal(f.state.last.groups[0].used,8);
  assert.equal(f.state.last.tickets,1);
  assert.equal(f.state.last.pendingDraw,false);
  f.rejectDraw=false;
  await f.run('refresh');
  await f.run('run');
  assert.equal(f.draws,1);
  await f.run('draw');
  assert.equal(f.draws,2);
  assert.equal(f.tickets,0);
});

test('1.0.86 recupera el saldo pendiente tras un rechazo sin volver a sortear automáticamente',async()=>{
  const f=campaign();
  await f.run('enable');
  f.state.error='No se pudo confirmar lottery (API_ERROR).';
  f.state.pendingDraw={before:2};
  const result=await f.run('refresh');
  assert.equal(result.pendingDraw,false);
  assert.equal(result.tickets,2);
  await f.run('run');
  assert.equal(f.draws,0);
});

test('un fallo de candidaturas posterior a dos votos muestra el progreso real y saldo desconocido',async()=>{
  const f=campaign();
  f.votes={};
  f.slowAward=id(1);
  await assert.rejects(f.run('creators'),/timeout/);
  assert.equal(f.state.last.groups[0].used,2);
  assert.equal(f.state.last.tickets,null);
  assert.equal(f.draws,0);
  f.slowAward=null;
  await f.run('creators');
  assert.equal(f.submissions.length,8);
  assert.equal(new Set(f.submissions).size,8);
});

test('sin votos iniciales elige 23 candidaturas distintas y las repite en otra ronda', async () => {
  const f = campaign();
  f.votes = {};
  for (const [awardId, ids] of Object.entries(f.nominations)) {
    ids.push(id(500 + Number(awardId)), ids[0]);
  }
  await f.run('enable');
  assert.equal(f.submissions.length, 0);
  const result = await f.run('run');
  assert.equal(result.saved, 23);
  assert.equal(new Set(f.submissions).size, 23);
  assert.equal(f.draws, 2);
  for (const [award, choices] of Object.entries(f.votes)) {
    assert.equal(choices.length, Number(award) < 4 ? 2 : 3);
    assert.ok(choices.every(choice => f.nominations[award].includes(choice)));
  }
  const first = structuredClone(f.votes);
  await f.run('run');
  assert.equal(f.submissions.length, 23);
  f.votes = {};
  f.time += 86400000;
  await f.run('enable');
  await f.run('run');
  assert.deepEqual(f.votes, first);
});

test('espera si faltan candidatos y respeta votos manuales posteriores a la activación', async () => {
  const f = campaign();
  f.votes = {};
  await f.run('enable');
  f.votes[id(0)] = [id(100)];
  f.nominations[id(1)] = [id(110), id(110)];
  await f.run('run');
  assert.deepEqual(f.votes[id(0)], [id(100), id(101)]);
  assert.equal(f.submissions.includes(id(100)), false);
  assert.equal(f.votes[id(1)], undefined);
  f.nominations[id(1)].push(id(111));
  await f.run('run');
  assert.equal(f.votes[id(1)].length, 2);
});

test('una selección parcial se conserva sin completar si el usuario desactiva el relleno', async () => {
  const f = campaign();
  f.votes = { [id(0)]: [id(100)] };
  f.state.settings = { ...shineDefaults, fill: false };
  await f.run('enable');
  await f.run('run');
  assert.deepEqual(f.submissions, []);
  assert.deepEqual(f.state.choices[id(0)], f.votes[id(0)]);
});

test('importa 23 votos manuales y utiliza dos boletos sin volver a votar', async () => {
  const f = campaign();
  assert.equal((await f.run('enable')).saved, 23);
  assert.equal(f.draws, 0);
  assert.equal((await f.run('run')).tickets, 0);
  await f.run('run');
  assert.equal(f.draws, 2);
  assert.deepEqual(f.submissions, []);
});

test('otra ronda respeta el voto manual y omite la candidatura retirada', async () => {
  const f = campaign();
  await f.run('enable');
  f.time += 86400000;
  f.tickets = 1;
  f.votes = { [id(0)]: [id(100)] };
  f.nominations[id(1)].pop();
  const result = await f.run('run');
  assert.equal(f.submissions.length, 21);
  assert.equal(f.submissions.includes(id(100)), false);
  assert.equal(f.submissions.includes(id(111)), false);
  assert.deepEqual(result.groups, [{ used: 7, total: 8 }, { used: 15, total: 15 }]);
  assert.equal(f.draws, 1);
});

test('evita repetir un envío incierto y bloquea un sorteo de otro canal', async () => {
  const f = campaign();
  await f.run('enable');
  f.votes = {};
  f.loseVote = true;
  await assert.rejects(f.run('run'), /timeout/);
  f.loseVote = false;
  f.channel = 6;
  await assert.rejects(f.run('run'), /canal 7/);
  assert.equal(f.submissions.filter(n => n === id(100)).length, 1);
  assert.equal(f.draws, 0);
});

test('si caduca la lectura tras el cuarto voto recupera el recuento y termina sin reenviar', async () => {
  const f = campaign();
  await f.run('enable');
  for (let i=0;i<4;i++) delete f.votes[id(i)];
  let reads = 0;
  const request = (method,path,body) => requestShine(method,path,body,{},async () => {
    if (path.endsWith('/myTodayVotes') && f.submissions.length === 4 && ++reads === 1)
      return {ok:false,reason:'API_TIMEOUT'};
    return {ok:true,result:await f.request(method,path,body)};
  });
  const result = await f.run('creators',{request});
  assert.equal(reads,2);
  assert.equal(result.groups[0].used,8);
  assert.equal(f.submissions.length,8);
  assert.equal(new Set(f.submissions).size,8);
});

test('el saldo real permite usar un boleto aunque ya haya dos premios guardados', async () => {
  for (const action of ['draw','creators','run']) {
    const f = campaign();
    await f.run('enable');
    f.state.prizes = ['Premio anterior','Weekly Membership'];
    f.tickets = 1;
    const trace = {};
    const result = await f.run(action,{trace});
    assert.equal(result.tickets,0);
    assert.equal(trace.draws,1);
    assert.equal(result.prizes.at(-1),'100 puntos');
    await f.run('draw');
    assert.equal(f.draws,1);
  }
});

test('si se pierde la respuesta del sorteo se consulta el saldo antes de continuar', async () => {
  const f = campaign();
  await f.run('enable');
  f.loseDraw = true;
  await assert.rejects(f.run('run'), /timeout/);
  await f.run('run');
  assert.equal(f.draws, 1);
  f.loseDraw = false;
  f.tickets = 1;
  await f.run('run');
  assert.equal(f.draws, 2);
  assert.equal(f.state.prizes.length, 2);
});

test('una campaña cerrada y una consulta manual no producen acciones', async () => {
  const f = campaign();
  await f.run('refresh');
  f.open = false;
  assert.equal((await f.run('run')).open, false);
  assert.equal(f.draws, 0);
  assert.equal(f.submissions.length, 0);
});

import { shineDefaults, shineSettings, planShine, roundDay } from '../src/shinePlan.js';
import { shineNotification } from '../src/madeToShine.js';

test('15 modelos manuales y ningún creador: completa solo creadores y guarda los 23', async () => {
  const f = campaign();
  for (let i = 0; i < 4; i++) delete f.votes[id(i)];
  await f.run('enable');
  f.state.settings = { ...shineDefaults, autoDraw: false };
  const last = await f.run('run');
  assert.equal(last.saved, 23);
  assert.deepEqual(last.groups, [{used:8,total:8},{used:15,total:15}]);
  assert.equal(f.submissions.length, 8);
  assert.equal(f.draws, 0);
  await f.run('draw');
  assert.equal(f.draws, 2);
  assert.equal(f.submissions.length, 8);
});

test('la ejecución manual respeta la categoría aunque no esté programada', async () => {
  const f = campaign();
  f.votes = {};
  f.state.settings = { ...shineDefaults, creators: false, models: false, autoDraw: false };
  await f.run('refresh');
  assert.equal(f.submissions.length, 0);
  await f.run('models');
  await f.run('models');
  assert.equal(f.submissions.length, 15);
  assert.equal(f.draws, 0);
  assert.ok(!f.state.enabled);
  const last = await f.run('choices');
  assert.equal(last.saved, 15);
  assert.equal(f.submissions.length, 15);
  await f.run('creators');
  assert.equal(f.submissions.length, 23);
});

test('la programación respeta las categorías desactivadas y la sustitución opcional', async () => {
  for (const replace of [false, true]) {
    const f = campaign();
    await f.run('enable');
    f.votes = {};
    f.nominations[id(0)][1] = id(999);
    f.state.settings = { ...shineDefaults, replace, models: false };
    await f.run('run');
    assert.equal(f.submissions.includes(id(999)), replace);
    assert.equal(f.submissions.length, replace ? 8 : 7);
  }
});

test('hora aleatoria persistente, reinicio y una ejecución por ronda', () => {
  const state = { enabled: true };
  const zone = 'Europe/Madrid';
  const start = Date.parse('2026-12-22T07:00:00Z');
  assert.equal(planShine(state, zone, start - 60000), false);
  assert.ok(state.next >= start && state.next < start + 9 * 3600000);
  const clone = structuredClone(state);
  assert.equal(planShine(clone, zone, state.next + 30000), true);
  assert.equal(clone.next, state.next);
  state.doneDay = roundDay(state.next);
  assert.equal(planShine(state, zone, state.next), false);
  assert.ok(state.next >= start + 86400000);
  assert.throws(() => shineSettings({...shineDefaults, windowStart:'25:00'}));
});

test('la ventana nocturna permite recuperar una ejecución, sin reintentos fuera de horario', () => {
  const state = { enabled: true, settings: { ...shineDefaults, windowStart:'23:00', windowEnd:'02:00' } };
  const zone = 'Europe/Madrid';
  const now = Date.parse('2026-12-22T22:00:00Z');
  planShine(state, zone, now - 1000);
  assert.equal(state.windowEndAt, now + 3 * 3600000);
  state.attemptDay = roundDay(now);
  state.attempts = 1;
  planShine(state, zone, state.windowEndAt - 300000, true);
  assert.ok(state.next >= now + 86400000);
});

test('tres reintentos como máximo, separados diez minutos', () => {
  const start = Date.parse('2026-12-22T07:00:00Z');
  const state = {enabled:true, attemptDay:roundDay(start)};
  planShine(state, 'Europe/Madrid', start);
  for (let attempts=1; attempts<=4; attempts++) {
    state.attempts = attempts;
    const now = start + (attempts-1)*600000;
    planShine(state, 'Europe/Madrid', now, true);
    if (attempts < 4) assert.equal(state.next, now+600000);
    else assert.ok(state.next >= start+86400000);
  }
});

test('avisos independientes de votos, premios y errores', () => {
  const state = {settings:shineDefaults, last:{groups:[{used:8,total:8},{used:15,total:15}]}};
  assert.match(shineNotification(state, 'run', {}, []), /completada/);
  state.last.groups[0].used = 0;
  assert.match(shineNotification(state, 'run', {}, []), /incompleta/);
  assert.equal(shineNotification(state, 'run', {notifyOnShineIncomplete:false}, []), '');
  assert.match(shineNotification(state, 'draw', {}, ['500 puntos']), /500 puntos/);
  assert.equal(shineNotification(state, 'draw', {notifyOnShinePrize:false}, ['500 puntos']), '');
  state.error = 'Sesión caducada';
  assert.match(shineNotification(state, 'run', {}, []), /Sesión/);
});

test('recupera la impresora antigua solo con inventario completo y nombre único', () => {
  const device = { aliasName: 'Taller', deviceName: 'dn1', deviceId: '1', type: 1 };
  assert.equal(uniquePrinterByName({ limitList: [device] }, 'Taller')?.deviceName, 'dn1');
  assert.equal(uniquePrinterByName({ limitList: [device], deviceCount: 2 }, 'Taller'), undefined);
  assert.equal(uniquePrinterByName({ limitList: [device, { ...device, deviceId: '2', deviceName: 'dn2' }] }, 'Taller'), undefined);
});
