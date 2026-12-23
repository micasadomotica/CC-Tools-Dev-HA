import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

test('la importación queda vinculada a la cuenta y la consulta no consume boletos', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-22T10:00:00Z') });
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'cc-shine-'));
  process.env.CCTOOLS_DATA_DIR = dir;
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const { readConfig, writeConfig, readShine, readRuns } = await import('../src/storage.js');
  const { rememberApiSession } = await import('../src/apiSession.js');
  const { manageShine, shineDue, nextShineAction, shineSchedule } = await import('../src/madeToShine.js');
  const config = await readConfig();
  config.crealityProfile = { userId: '123', name: 'Test' };
  config.setup.assistantCompleted = true;
  await writeConfig(config);
  rememberApiSession({ __cxy_token_: 'fixture', __cxy_uid_: '123' });
  const award = 'a'.repeat(24);
  let balance = 1;
  let draws = 0;
  t.mock.method(globalThis, 'fetch', async (url,options) => {
    const endpoint = url.pathname.split('/').pop();
    if (endpoint === 'getInfo') return Response.json({ code: 0, result: { profileUserInfo: { base: { userId: '123' } } } });
    assert.equal(url.hostname, endpoint === 'lottery' ? 'share.crealitycloud.com' : 'www.crealitycloud.com');
    if (endpoint === 'lottery') {
      assert.equal(options.headers.__cxy_platform_,'4');
      assert.equal(options.headers.__cxy_app_ch_,'7');
      assert.equal(options.headers.__lottery_ch_,'1');
      assert.equal(options.headers.__cxy_app_id_,'creality_model');
      draws++;
      balance--;
      return Response.json({ code: 0, result: { lotteryStatus: 1, winLottery: { awardName: '100 puntos' } } });
    }
    const result = {
      info: { year: 2026, currentStageCode: 3, voteOpen: true, serverTime: Date.now(),
        currentStageStartAt: 1797822000235, currentStageEndAt: 1799337599236 },
      awards: [{ id: award, name: 'Test', openVote: true, votesPerSubmit: 2, awardType: 1 }],
      myTodayVotes: { list: [{ awardId: award, nominationIds: ['b'.repeat(24), 'c'.repeat(24)] }] },
      getBoostLottery: { lotteryType: 7, annualGala: '2026', id: 178 },
      myPrize: [{ lotteryId: 178, awardName: '500 Points', createTime: 1797960634242, volumeCode: 'private' },
        { lotteryId: 100, awardName: 'Otro sorteo' }],
      getMyLotteryTimes: { myLotteryTimes: balance }
    }[endpoint];
    assert.ok(result);
    return Response.json({ code: 0, result });
  });
  const initial = await manageShine('status');
  assert.equal(initial.settings.windowStart, '08:00');
  assert.equal(initial.settings.windowEnd, '17:00');
  const settings = { ...initial.settings, windowStart: '19:00', windowEnd: '21:00' };
  const saved = await manageShine('settings', undefined, {settings});
  assert.equal(saved.enabled, false);
  assert.deepEqual((await manageShine('status')).settings, settings);
  await assert.rejects(manageShine('draw'), /Consultar/);
  const activated = await manageShine('enable');
  assert.equal(activated.enabled, true, activated.error);
  assert.equal(await shineDue(config), false);
  assert.ok(activated.next > Date.now());
  assert.equal(await nextShineAction(config), null);
  const [planned] = await shineSchedule(config, []);
  assert.equal(planned.taskId, 'madeToShine');
  assert.equal(planned.status, 'pending');
  assert.equal(Date.parse(planned.runAt), activated.next);
  t.mock.timers.setTime(Date.parse('2026-12-22T16:01:00Z'));
  assert.equal(await nextShineAction(config), 'sync');
  const checked = await manageShine('sync', undefined, { userId: '123' });
  assert.equal(checked.currentCheck, true);
  assert.equal(checked.last.date, '2026-12-23');
  assert.equal(checked.lastRun, undefined);
  assert.equal(checked.next, activated.next);
  assert.equal(await nextShineAction(config), null);
  t.mock.timers.setTime(activated.next);
  assert.equal(await shineDue(config), true);
  assert.equal(await nextShineAction(config, {readOnly:true}), null);
  assert.equal((await readShine('456')).enabled, false);
  assert.equal(draws, 0);
  const before = await readShine('123');
  assert.deepEqual(await manageShine('prizes'), { id: 178, prizes: [{ name: '500 Points', time: 1797960634242 }] });
  assert.deepEqual(await readShine('123'), before);
  assert.equal(draws, 0);
  const completed = await manageShine('run');
  assert.equal(completed.error, '');
  const batch = (await readRuns()).filter(r => r.source === 'schedule');
  assert.deepEqual(batch.map(r=>[r.details.action,r.status]), [['draw','success'],['creators','skipped']]);
  assert.equal((await shineSchedule(config,batch)).at(-1).status,'done');
  batch[1].status = 'pending';
  assert.equal((await shineSchedule(config,batch)).at(-1).status,'failed');
  assert.deepEqual(completed.last.prizes, ['100 puntos']);
  assert.equal(draws, 1);
  assert.ok(completed.next > Date.now());
  assert.equal(await shineDue(config), false);
  const empty = await manageShine('draw', undefined, {date:completed.last.date});
  assert.equal(empty.lastPrize,'100 puntos');
  assert.deepEqual(empty.drawResult,{prizes:[], attempts:0});
  const refreshed = await manageShine('refresh');
  assert.equal(refreshed.next, completed.next);
  assert.equal(refreshed.lastRun, completed.lastRun);
  t.mock.timers.setTime(Date.parse('2026-12-22T23:01:00Z'));
  assert.equal(await nextShineAction(config), 'sync');
  balance = 1;
  const midnight = await manageShine('sync', undefined, { userId: '123' });
  assert.equal(midnight.last.tickets, 1);
  assert.equal(midnight.next, completed.next);
  assert.equal(midnight.lastRun, completed.lastRun);
  assert.equal(draws, 1);
  assert.equal(await nextShineAction(config), null);
  await manageShine('disable');
  assert.deepEqual(await shineSchedule(config, []), []);
  assert.equal(await shineDue(config), false);
});
