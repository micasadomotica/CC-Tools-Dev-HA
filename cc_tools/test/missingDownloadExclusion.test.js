import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

test('la recuperación completa una exclusión antigua y la conserva al cerrar la reserva', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'cc-exclude-download-'));
  process.env.CCTOOLS_DATA_DIR = dir;
  try {
    const { excludeModelCandidate, readExcludedDesigns } = await import('../src/storage.js');
    const { reserveDesignIntent, pendingDesignIntent } = await import('../src/apiDesignIntents.js');
    const { recoverPendingDownload } = await import('../src/apiDesignDiscovery.js');
    const modelId = '6b111867a072334418a57c25';
    const design = { title: 'stratum • macetero', url: 'https://www.crealitycloud.com/es/model-detail/stratum-planter' };
    const previous = await excludeModelCandidate(design, 'api_download_requires_review');
    const intent = await reserveDesignIntent('1','download',modelId,undefined,design);
    const result = await recoverPendingDownload(intent,{
      ownUserId:'1', quarantine:excludeModelCandidate,
      post:async endpoint => {
        if (endpoint.endsWith('/getInfo')) return {ok:true,result:{profileUserInfo:{base:{userId:'1'}}}};
        assert.ok(endpoint.endsWith('/listUsed'));
        return {ok:true,result:{list:[],count:0}};
      }
    });
    assert.equal(result.details.recovery.reason,'EXCLUDED_NOT_IN_HISTORY');
    assert.equal(await pendingDesignIntent('1','download'),null);
    const exclusions = await readExcludedDesigns();
    assert.equal(exclusions.length,1);
    assert.equal(exclusions[0].id,previous.record.id);
    assert.equal(exclusions[0].modelGroupId,modelId);
    assert.equal(exclusions[0].url,design.url);
  } finally { await fs.rm(dir,{recursive:true,force:true}); }
});
