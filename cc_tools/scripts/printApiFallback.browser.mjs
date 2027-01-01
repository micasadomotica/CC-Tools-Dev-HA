import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { chromium } from 'playwright';
import { parsePrinterResponse, LIMIT_DEVICE_LIST_PATH, WORKBENCH_URL } from '../src/finishPrintDiscovery.js';
import { withPrintSubmission, readPrintIntent, printSubmissionError } from '../src/apiPrintIntents.js';
test('Chromium de respaldo valida y reserva antes de enviar G-code, sin duplicar la impresión',async()=>{
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'cc-print-browser-'));
 const browser=await chromium.launch({headless:true,...(process.platform==='win32'?{channel:'chrome'}:{})});
 try {
  const page=await browser.newPage();let sends=0;
  await page.route('**/*',async route=>{
   const url=route.request().url();let result={};
   if(url.includes('getLimitDeviceList')) result={limitList:[{deviceId:'dev',deviceName:'dn',aliasName:'Test',connect:1}]};
   else if(url.includes('checkGcodePrintDevice'))result={printable:1};
   else if(url.includes('addSingleTask')){assert.ok(await readPrintIntent('1','dn',dir));sends++;result={printInfo:{id:'print'},taskInfo:{taskId:'task'}};}
   else return route.fulfill({contentType:'text/html',body:`<script>fetch('${LIMIT_DEVICE_LIST_PATH}',{method:'POST',body:'{}'})</script>`});
   return route.fulfill({contentType:'application/json',body:JSON.stringify({code:0,result})});
  });
  const source=(await fs.readFile(new URL('../src/finishPrintExecution.js',import.meta.url),'utf8')).replace(/^import[\s\S]*?;\r?$/gm,'').replace(/^export /gm,'');
  const h=vm.createContext({Date,console,listFlowPrintIntents:async()=>[],parsePrinterResponse,LIMIT_DEVICE_LIST_PATH,WORKBENCH_URL,printSubmissionError,
   readConfig:async()=>({crealityProfile:{userId:'1'}}),startApiPrint:async()=>null,verifyApiPrint:async()=>null,
   withPrintSubmission:(user,device,callback)=>withPrintSubmission(user,device,callback,dir),
   withAutomationBrowser:async(_,callback)=>callback({pages:()=>[page]}),observeCrealityPage:()=>({stop(){}}),
   readIncentiveProgress:async()=>({found:true,done:0,valid:10,completed:false})});
  vm.runInContext(source,h);
  h.fixtureNavigate=async()=>{await page.goto('https://www.crealitycloud.com/es/workbench-beta/');return {};};
  vm.runInContext('workbenchAuthenticationHeaders = fixtureNavigate;',h);
  const args={deviceId:'dev',deviceName:'dn',file:{id:'gcode',name:'Test.gcode'}};
  const result=await h.executeVirtualPrint(args);assert.equal(result.printId,'print');assert.equal(result.execution.channel,'browser');
  assert.equal((await h.executeVirtualPrint(args)).recoveredSubmission,true);assert.equal(sends,1);
 } finally {await browser.close();await fs.rm(dir,{recursive:true,force:true});}
});
