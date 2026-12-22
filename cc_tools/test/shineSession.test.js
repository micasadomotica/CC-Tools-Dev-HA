import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

test('la importación queda vinculada a la cuenta y la consulta no consume boletos', async t => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'cc-shine-'));
  process.env.CCTOOLS_DATA_DIR = dir;
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const { readConfig, writeConfig, readShine } = await import('../src/storage.js');
  const { rememberApiSession } = await import('../src/apiSession.js');
  const { manageShine, shineDue } = await import('../src/madeToShine.js');
  const config = await readConfig();
  config.crealityProfile = { userId: '123', name: 'Test' };
  config.setup.assistantCompleted = true;
  await writeConfig(config);
  rememberApiSession({ __cxy_token_: 'fixture', __cxy_uid_: '123' });
  const award = 'a'.repeat(24);
  let balance = 1;
  let draws = 0;
  t.mock.method(globalThis, 'fetch', async url => {
    const endpoint = url.pathname.split('/').pop();
    if (endpoint === 'getInfo') return Response.json({ code: 0, result: { profileUserInfo: { base: { userId: '123' } } } });
    assert.equal(url.hostname, 'www.crealitycloud.com');
    if (endpoint === 'lottery') {
      draws++;
      balance--;
      return Response.json({ code: 0, result: { lotteryStatus: 1, winLottery: { awardName: '100 puntos' } } });
    }
    const result = {
      info: { year: 2026, currentStageCode: 3, voteOpen: true, serverTime: 1797960634242,
        currentStageStartAt: 1797822000235, currentStageEndAt: 1799337599236 },
      awards: [{ id: award, name: 'Test', openVote: true, votesPerSubmit: 2, awardType: 1 }],
      myTodayVotes: { list: [{ awardId: award, nominationIds: ['b'.repeat(24), 'c'.repeat(24)] }] },
      getBoostLottery: { lotteryType: 7, annualGala: '2026', id: 178 },
      getMyLotteryTimes: { myLotteryTimes: balance }
    }[endpoint];
    assert.ok(result);
    return Response.json({ code: 0, result });
  });
  const activated = await manageShine('enable');
  assert.equal(activated.enabled, true, activated.error);
  assert.equal(await shineDue(config), true);
  assert.equal((await readShine('456')).enabled, false);
  assert.equal(draws, 0);
  const completed = await manageShine('run');
  assert.equal(completed.error, '');
  assert.deepEqual(completed.last.prizes, ['100 puntos']);
  assert.equal(draws, 1);
  await manageShine('disable');
  assert.equal(await shineDue(config), false);
});
