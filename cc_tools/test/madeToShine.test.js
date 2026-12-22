import test from 'node:test';
import assert from 'node:assert/strict';
import { processShine, shineEnded } from '../src/madeToShine.js';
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
        const award = awards.find(item => item.id === body.awardId);
        const list = nominations[award.id].map(value => ({ id: value, awardId: award.id, votedByMe: false }));
        return { award, creatorList: list, modelList: list };
      }
      case 'submit':
        assert.equal(method, 'POST');
        assert.equal(body.nominationIds.length, 1);
        fixture.submissions.push(body.nominationIds[0]);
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
        if (fixture.loseDraw) throw new Error('timeout');
        fixture.tickets--;
        return { lotteryStatus: 1, winLottery: { awardName: '100 puntos' } };
      default: assert.fail(path);
    }
  }
  fixture.run = action => processShine(state, action, { request, save: async () => {} });
  return fixture;
}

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

test('una selección inicial manual parcial no se rellena al azar', async () => {
  const f = campaign();
  f.votes = { [id(0)]: [id(100)] };
  await f.run('enable');
  await f.run('run');
  assert.deepEqual(f.submissions, []);
  assert.deepEqual(f.state.choices, f.votes);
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

test('recupera la impresora antigua solo con inventario completo y nombre único', () => {
  const device = { aliasName: 'Taller', deviceName: 'dn1', deviceId: '1', type: 1 };
  assert.equal(uniquePrinterByName({ limitList: [device] }, 'Taller')?.deviceName, 'dn1');
  assert.equal(uniquePrinterByName({ limitList: [device], deviceCount: 2 }, 'Taller'), undefined);
  assert.equal(uniquePrinterByName({ limitList: [device, { ...device, deviceId: '2', deviceName: 'dn2' }] }, 'Taller'), undefined);
});
