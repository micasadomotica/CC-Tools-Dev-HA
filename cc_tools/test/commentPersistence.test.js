import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
test('estados de comentarios persisten sin perder datos anteriores del diseño',async()=>{
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'cc-comments-'));
 const previous=process.env.CCTOOLS_DATA_DIR;process.env.CCTOOLS_DATA_DIR=dir;
 try {
  const storage=await import('../src/storage.js');
  const {record}=await storage.appendDesign({url:'https://www.crealitycloud.com/es/model-detail/test-comment',title:'Favorito',downloadVerified:true,favoriteActive:true});
  let value=await storage.markDesignCommented(record.id,{kind:'image',actionState:'ambiguous'});
  assert.equal(value.commentCompleted,false);assert.equal(Boolean(value.commentCompletedAt),false);
  assert.equal((await storage.readDesigns())[0].commentActionState,'ambiguous');
  await storage.markDesignCommented(record.id,{kind:'image',actionState:'rejected'});
  assert.equal((await storage.readDesigns())[0].commentCompleted,false);
  await storage.markDesignCommented(record.id,{kind:'image',publicationId:'remote-id'});
  value=(await storage.readDesigns())[0];assert.equal(value.commentCompleted,true);assert.equal(value.commentPublicationId,'remote-id');assert.equal(value.downloadVerified,true);assert.equal(value.favoriteActive,true);assert.equal(value.title,'Favorito');
 } finally {if(previous===undefined)delete process.env.CCTOOLS_DATA_DIR;else process.env.CCTOOLS_DATA_DIR=previous;await fs.rm(dir,{recursive:true,force:true});}
});
