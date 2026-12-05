import { apiReadPost } from './apiRead.js';
import { apiAccountMatches } from './apiDesignCommon.js';
import { readPrintLifecycle } from './printLifecycle.js';
import { readPrintIntent, finishPrintIntent, printSubmissionError } from './apiPrintIntents.js';
export async function releaseConfirmedPrintTracking(pending,{userId,parseRecord,post=apiReadPost,directory}={}) {
 const {deviceName,printId}=pending || {};if(!deviceName || !printId)throw printSubmissionError();
 const intent=await readPrintIntent(userId,deviceName,directory);
 if(intent && intent.accepted?.printId!==printId)throw printSubmissionError();
 const request=(p,b={})=>post(p,b,{expectedUserId:userId});if(!await apiAccountMatches(userId,request))throw printSubmissionError();
 const response=await request('/api/cxy/v3/print/record/detail',{id:printId});if(!response.ok)throw printSubmissionError();
 const record=await readPrintLifecycle(parseRecord({code:0,result:response.result}),{printId,deviceName,gcodeId:pending.file?.id,startedAt:pending.startedAt},{post:request});
 if(record.printId!==printId || (record.diagnostics?.deviceName && record.diagnostics.deviceName!==deviceName) || (pending.file?.kind!=='3mf' && pending.file?.id && record.gcodeId!==pending.file.id) || (!record.completed && !record.failed))throw printSubmissionError();
 await finishPrintIntent(userId,deviceName,printId,directory);
 return {printRecord:record,releasedIntent:Boolean(intent),execution:{channel:'api',label:'API',fallbackUsed:false}};
}
