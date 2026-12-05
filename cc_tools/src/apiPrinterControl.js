import { apiReadPost, apiReadGet } from './apiRead.js';
import { apiAccountMatches, apiExecution } from './apiDesignCommon.js';
import { parsePrinterResponse, LIMIT_DEVICE_LIST_PATH } from './finishPrintDiscovery.js';
import { pendingDesignIntent, reserveDesignIntent, completeDesignIntent } from './apiDesignIntents.js';
const uncertain=()=>Object.assign(Error('Orden de impresora pendiente de confirmar. No se repetirá automáticamente.'),{code:'FINISH_PRINT_CONTROL_UNCERTAIN'});
export async function sendPrinterCommand({userId,printer,action,values,request,validate,stateLabel,
 pending=pendingDesignIntent,reserve=reserveDesignIntent,complete=completeDesignIntent}) {
 const lane='printer-control:'+printer.deviceName;
 if(!userId || !printer.deviceName || await pending(userId,lane))throw uncertain();
 const state=Number(values.state), printId=String(values.printId||'');
 if(![1,5].includes(state))throw Object.assign(Error('No hay una impresión activa confirmada.'),{code:'FINISH_PRINT_CONTROL_NOT_ACTIVE'});
 if((action==='pause' && state===5)||(action==='resume' && state===1))return {action,printerName:printer.name,skipped:true,stateBefore:state,stateBeforeLabel:stateLabel(state)};
 const intent=await reserve(userId,lane,printId);if(!intent)throw uncertain();
 const responses={};
 if(action==='stop' && printId){responses.record=await request('/api/cxy/v2/print/setState',{id:printId,state:4});validate(responses.record,'FINISH_PRINT_STOP_RECORD_REJECTED');}
 responses.device=await request(`/api/rest/iotrouter/rpc/twoway/${encodeURIComponent(printer.telemetryId)}`,{method:'set',params:action==='stop'?{stop:1}:{pause:action==='pause'?1:0}});
 validate(responses.device,'FINISH_PRINT_DEVICE_CONTROL_REJECTED');await complete(intent);
 return {action,printerName:printer.name,deviceName:printer.deviceName,telemetryId:printer.telemetryId,printId,stateBefore:state,stateBeforeLabel:stateLabel(state),responses:{recordCode:responses.record?.code??null,deviceCode:responses.device.code,deviceResultCode:responses.device.result?.code??null}};
}
export async function tryApiPrinterControl({userId,printerName,action,signal},{validate,stateLabel,post=apiReadPost,get=apiReadGet,send=sendPrinterCommand}={}) {
 const options={signal,expectedUserId:userId};const request=(p,b={})=>post(p,b,options);
 if(!await apiAccountMatches(userId,request))return null;
 const response=await request(LIMIT_DEVICE_LIST_PATH,{});if(!response.ok || !Array.isArray(response.result?.limitList))return null;
 const matches=parsePrinterResponse({code:0,result:response.result}).filter(p=>p.name===printerName);if(matches.length!==1 || !matches[0].telemetryId)return null;const printer=matches[0];
 const attributes=await get(`/api/rest/iotrouter/plugins/telemetry/${encodeURIComponent(printer.telemetryId)}/values/attributes`,{},options);
 if(!attributes.ok || !Array.isArray(attributes.result))return null;
 const values=Object.fromEntries(attributes.result.filter(x=>x?.key).map(x=>[x.key,x.value]));
 if(printer.connectionState===0 || Number(values.connect)===0)throw Object.assign(Error('La impresora está desconectada.'),{code:'FINISH_PRINT_PRINTER_OFFLINE'});
 if(values.state==null)return null;
 const result=await send({userId,printer,action,values,validate,stateLabel,request:async(p,b)=>{const sent=await request(p,b);if(!sent.ok)throw uncertain();return {code:0,result:sent.result};}});
 return {...result,execution:apiExecution};
}
