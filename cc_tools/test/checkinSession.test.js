import test from 'node:test';
import assert from 'node:assert/strict';
import { runCrealityCheckin } from '../src/crealityTask.js';
import { clearApiSession, rememberApiSession } from '../src/apiSession.js';

for (const source of ['browser', 'oauth']) {
  test(`check-in por API tras recuperar sesión mediante ${source}, con un único envío`, async t => {
    clearApiSession();
    t.after(clearApiSession);
    t.mock.method(globalThis, 'fetch', async () => Response.json({ code: 0, result: {} }));
    let ready = false;
    let submissions = 0;
    const result = await runCrealityCheckin({ skipRaffle: true }, {
      post: async path => {
        if (!ready) return { ok: false, reason: 'NO_SESSION' };
        if (path.endsWith('/checkinV2')) submissions++;
        else assert.ok(path.endsWith('/getLastCheckin'));
        return { ok: true, result: { hasDid: submissions > 0 } };
      },
      recover: async () => {
        ready = source === 'oauth';
        return { authenticated: ready };
      },
      browser: async (_, callback) => {
        assert.equal(source, 'browser');
        ready = rememberApiSession({ __cxy_token_: 'fixture', __cxy_uid_: '123' });
        return callback({}, { confirmAuthenticated: true });
      }
    });
    assert.equal(result.success, true);
    assert.equal(result.details.execution.channel, 'api');
    assert.equal(result.details.checkinApiTrace.initialReason, 'NO_SESSION');
    assert.equal(submissions, 1);
  });
}
