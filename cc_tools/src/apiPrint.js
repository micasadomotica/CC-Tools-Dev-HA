import { readPrintLifecycle } from './printLifecycle.js';
import { apiReadPost } from './apiRead.js';
import { apiAccountMatches, apiExecution, apiProgress, apiRewardAfter } from './apiDesignCommon.js';
import { parsePrinterResponse, LIMIT_DEVICE_LIST_PATH } from './finishPrintDiscovery.js';
import { printSubmissionError } from './apiPrintIntents.js';
const fail=(code,message)=>Object.assign(Error(message),{code});
export async function startApiPrint(payload,{userId,deviceId,signal,reservation,validateCheck,validateTask,busyFromTelemetry,post=apiReadPost,progress=apiProgress}) {
 const request=(p,b={})=>post(p,b,{signal,expectedUserId:userId});
 if(!await apiAccountMatches(userId,request))return null;
 const before=await progress('Finish a Print',request);if(!before)return null;
 if(before.completed)return {skipped:true,message:'La recompensa diaria de impresiones ya está completada.',execution:apiExecution,rewardVerification:{status:'already_completed',before,after:before}};
 const list=await request(LIMIT_DEVICE_LIST_PATH,{});if(!list.ok || !Array.isArray(list.result?.limitList))return null;
 const printers=parsePrinterResponse({code:0,result:list.result});
 const printer=printers.find(p=>p.deviceName===payload.deviceName && (!deviceId || p.deviceId===String(deviceId)));
 if(!printer)return null;
 if(printer.connectionState===0)throw fail('FINISH_PRINT_PRINTER_OFFLINE','La impresora está desconectada.');
 const response=await request('/api/rest/print/cluster/devices/getDeviceDetail',{dn:payload.deviceName});const detail=response.result;
 if(!response.ok || detail?.deviceName!==payload.deviceName || !Array.isArray(detail.iotAttr))return null;
 const attributes=Object.fromEntries(detail.iotAttr.filter(x=>x?.key).map(x=>[x.key,x.value]));
 if(Number(detail.deviceState)===-1 || attributes.active===false || Number(attributes.connect)===0)throw fail('FINISH_PRINT_PRINTER_OFFLINE','La impresora está desconectada.');
 const timeseries=Object.fromEntries((Array.isArray(detail.iotTelemetry)?detail.iotTelemetry:[]).filter(x=>x?.key).map(x=>[x.key,[{ts:x.lastUpdateTs,value:x.value}]]));
 const busy=busyFromTelemetry({result:detail.iotAttr},{result:timeseries});
 if(busy)return {skipped:true,printerBusy:true,busy,retryAt:busy.retryAt,message:'La impresora está ocupada o pausada; se aplaza la impresión sin interrumpirla.',execution:apiExecution};
 if(!(attributes.active===true || Number(attributes.connect)===1) || attributes.state==null || ![0,2,3,4].includes(Number(attributes.state)))return null;
 const check=await request('/api/rest/print/cluster/devices/checkGcodePrintDevice',{dn:payload.deviceName,selectedGcodeId:payload.gcodeId});
 if(!check.ok)return null;
 validateCheck({code:0,result:check.result},{printer:{deviceName:payload.deviceName},gcode:{id:payload.gcodeId,name:payload.taskName}});
 signal?.throwIfAborted();await reservation.reserve();
 const sent=await request('/api/rest/print/cluster/addSingleTask',payload);
 if(!sent.ok){
  if(['API_ERROR','NO_SESSION','ACCOUNT_UNVERIFIED','LOGIN_REQUIRED'].includes(sent.reason)){await reservation.rejected();throw fail('FINISH_PRINT_TASK_REJECTED','Creality Cloud rechazó el envío de impresión.');}
  throw printSubmissionError();
 }
 if(sent.result?.errCode!=null && Number(sent.result.errCode)!==0){await reservation.rejected();throw fail('FINISH_PRINT_TASK_REJECTED','Creality Cloud rechazó el trabajo.');}
 const accepted=validateTask({code:0,result:sent.result});if(!accepted.printId || !accepted.taskId)throw printSubmissionError();
 const result={...accepted,deviceName:payload.deviceName,file:{id:payload.gcodeId,name:payload.taskName},execution:apiExecution,rewardVerification:{status:'pending',before}};
 await reservation.accepted(result);return result;
}
export async function verifyApiPrint({userId,printId,gcodeId,deviceName,startedAt,rewardBefore,signal},{parseRecord,post=apiReadPost,reward=apiRewardAfter}={}) {
 if(!printId)return null;
 const request=(p,b={})=>post(p,b,{signal,expectedUserId:userId});if(!await apiAccountMatches(userId,request))return null;
 const response=await request('/api/cxy/v3/print/record/detail',{id:printId});if(!response.ok)return null;
 const record=await readPrintLifecycle(parseRecord({code:0,result:response.result}), {printId,gcodeId,deviceName,startedAt}, {post:request});
 if(record.printId!==printId || (gcodeId && record.gcodeId!==gcodeId) || (deviceName && record.diagnostics.deviceName && record.diagnostics.deviceName!==deviceName))throw fail('FINISH_PRINT_RECORD_IDENTITY_MISMATCH','El registro no corresponde a la impresión pendiente.');
 if(record.failed) {
   const verification=record.completionConflict && rewardBefore?.found
     ? await reward('Finish a Print',rewardBefore,{post:request,signal}) : {status:'unverified'};
   return {status:'failed',printRecord:record,execution:apiExecution,rewardVerification:verification};
 }
 if(!record.completed)return {status:'printing',printRecord:record,execution:apiExecution};
 const verification=rewardBefore?.found ? await reward('Finish a Print',rewardBefore,{post:request,signal}) : {status:'unverified',before:rewardBefore};
 return {status:verification.status,printRecord:record,rewardVerification:verification,execution:apiExecution};
}
