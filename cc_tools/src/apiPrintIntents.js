import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
const locks = new Set();
const directory = () => path.join(process.env.CCTOOLS_DATA_DIR || path.resolve('data'), 'api-print-intents');
const filename = (user, device, dir) => path.join(dir, crypto.createHash('sha256').update(`${user}:${device}`).digest('hex')+'.json');
export const printSubmissionError = () => Object.assign(new Error('Hay un envío de impresión sin confirmar. Comprueba el Banco de trabajo; no se repetirá automáticamente.'), {code:'FINISH_PRINT_SUBMISSION_UNCERTAIN'});
export async function readPrintIntent(user, device, dir=directory()) {
 try { const record=JSON.parse(await fs.readFile(filename(user,device,dir),'utf8')); if(record.user!==user || record.device!==device || !record.nonce || (record.accepted && (!record.accepted.printId || !record.accepted.taskId)))throw printSubmissionError();return record; }
 catch(error){if(error.code==='ENOENT')return null;throw printSubmissionError();}
}
async function writePrintIntent(key, record) {
  const temp = key + '.' + crypto.randomUUID() + '.tmp';
  try {
    await fs.writeFile(temp, JSON.stringify(record), { mode: 0o600, flag: 'wx' });
    await fs.rename(temp, key);
  } finally {
    await fs.rm(temp, { force: true });
  }
}

export async function withPrintSubmission(user, device, callback, dir=directory(), inspect=null) {
 if(!user || !device)throw Object.assign(Error('No se pudo identificar la cuenta o la impresora.'),{code:'FINISH_PRINT_IDENTITY_REQUIRED'});
 const key=filename(user,device,dir);if(locks.has(key))throw printSubmissionError();locks.add(key);
 try {
  const previous=await readPrintIntent(user,device,dir);
  if(previous){
   if (!previous.accepted) {
     if (previous.unconfirmedChecks === 1) {
       await fs.rm(key);
       return {
         skipped: true, releasedUnconfirmedPrint: true, deviceName: device, startedAt: previous.startedAt,
         message: 'Reserva de impresión cerrada tras dos ejecuciones sin confirmar el envío. La siguiente ejecución podrá enviar un nuevo trabajo.'
       };
     }
     await writePrintIntent(key, { ...previous, unconfirmedChecks: 1 });
     const error = printSubmissionError();
     error.message += ' Primera comprobación de dos.';
     error.pendingPrint = { device: previous.device, nonce: previous.nonce, startedAt: previous.startedAt };
     throw error;
   }
   if(inspect && await inspect(previous))await fs.rm(key);
   else return {...previous.accepted,recoveredSubmission:true};
  }
  let intent=null;
  const reserve=async()=>{
   await fs.mkdir(dir,{recursive:true});intent={user,device,nonce:crypto.randomUUID(),startedAt:new Date().toISOString()};
   const handle=await fs.open(key,'wx',0o600);try{await handle.writeFile(JSON.stringify(intent));await handle.sync();}finally{await handle.close();}
  };
  const accepted=async result=>{
   if(!intent || !result.printId || !result.taskId)throw printSubmissionError();
   await writePrintIntent(key, { ...intent, accepted: { ...result, startedAt: intent.startedAt } });
  };
  const rejected=async()=>{if(intent && (await readPrintIntent(user,device,dir))?.nonce===intent.nonce)await fs.rm(key);};
  try {
    return await callback({ reserve, accepted, rejected });
  } catch (error) {
    // Count the original failed submission only while its own reservation is still unresolved.
    if (intent) {
      const current = await readPrintIntent(user, device, dir);
      if (current?.nonce === intent.nonce && !current.accepted) {
        await writePrintIntent(key, { ...current, unconfirmedChecks: 1 });
      }
    }
    throw error;
  }
 } finally {locks.delete(key);}
}
export async function finishPrintIntent(user,device,printId,dir=directory()) {
 if(!user || !device || !printId)return;
 const key=filename(user,device,dir);if(locks.has(key))throw printSubmissionError();locks.add(key);
 try {
  const record=await readPrintIntent(user,device,dir);
  if(record?.accepted?.printId===printId)await fs.rm(key);
 } finally {locks.delete(key);}
}

export async function dismissUnconfirmedPrint(user, device, nonce, dir = directory()) {
  if (!user || !device || !nonce) return false;
  const key = filename(user, device, dir);
  if (locks.has(key)) return false;
  locks.add(key);
  try {
    const pending = await readPrintIntent(user, device, dir);
    if (!pending || pending.accepted || pending.nonce !== nonce) return false;
    await fs.rm(key);
    return true;
  } finally {
    locks.delete(key);
  }
}
