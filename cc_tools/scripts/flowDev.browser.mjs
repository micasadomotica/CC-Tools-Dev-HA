import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { chromium } from 'playwright';
import os from 'node:os';
import path from 'node:path';

test('Ingress en móvil conserva el prefijo, el consentimiento y la reserva de FlowSlicer', { timeout:45000 },async t => {
  const browser = await chromium.launch({headless:true,...(process.platform==='win32'?{channel:'chrome'}:{})});
  t.after(()=>browser.close());
  const page = await browser.newPage({viewport:{width:390,height:840}});
  page.setDefaultTimeout(6000);
  const directory = await fs.mkdtemp(path.join(os.tmpdir(),'cc-flow-browser-'));
  const previous = process.env.CCTOOLS_DATA_DIR;
  process.env.CCTOOLS_DATA_DIR = directory;
  t.after(async () => {
    if (previous === undefined) delete process.env.CCTOOLS_DATA_DIR;
    else process.env.CCTOOLS_DATA_DIR = previous;
    await fs.rm(directory,{recursive:true,force:true});
  });
  const { readConfig } = await import('../src/storage.js');
  const config = await readConfig();
  config.setup.assistantCompleted=true;
  config.crealityProfile={userId:'100',name:'Prueba'};
  const prefix='/api/hassio_ingress/test-AA_23/';
  const {flowSettings} = await import('../src/flowService.js');
  let settings = flowSettings(config);
  let pending=null, sends=0;
  const errors=[];
  page.on('pageerror', e=>errors.push(e.message));
  page.on('dialog',d=>d.accept());
  await page.route('**/*',async route=>{
    const url=new URL(route.request().url());
    if (url.origin!=='https://ha.test') return route.abort();
    if (!url.pathname.startsWith(prefix)) {errors.push(url.pathname); return route.abort();}
    const path=url.pathname.slice(prefix.length);
    if (!path.startsWith('api/')) {
      const file=path||'index.html';
      let body=await fs.readFile(new URL('../public/'+file,import.meta.url));
      if (!path) body=body.toString().replace('<head>','<head><base href="'+prefix+'">');
      return route.fulfill({body,contentType:file.endsWith('.js')?'text/javascript':file.endsWith('.css')?'text/css':!path?'text/html':'application/octet-stream'});
    }
    let result={ok:true};
    if (path==='api/status') Object.assign(result,{config,browser:{mode:'idle'},scheduler:{running:false}});
    if (path==='api/tasks/finish-print/status') result.printers=[];
    if (path==='api/flow') {
      const data=route.request().postDataJSON();
      if (data.action==='settings') {
        assert.equal(data.consent,true);
        assert.equal(data.rating,0);
        assert.equal(data.scheduled,false);
        settings={...data,revision:1,printerName:'Taller'};
      }
      if (data.action==='devices') result.printers=[{name:'Taller',deviceName:'dn-1'}];
      if (data.action==='catalog') Object.assign(result,{rows:[{title:'Prueba',author:'Favorito',url:'https://example.invalid/',printTime:1100,plateIndex:1}],page:1,totalPages:1,totalCompatible:1});
      if (data.action==='print') {
        sends++;
        assert.equal(data.deviceName,'dn-1'); assert.equal(data.confirm,true);
        pending={title:'Prueba',accepted:true,startedAt:new Date().toISOString()};
      }
      Object.assign(result,{settings,pending});
    }
    await route.fulfill({json:result});
  });
  await page.goto('https://ha.test'+prefix);
  const ws = new URL(await page.locator('#novnc-link').getAttribute('href'));
  assert.equal(ws.searchParams.get('path'),prefix.slice(1)+'novnc/websockify');
  await page.locator('#open-finish-print-config').click();
  await page.locator('#flow-dev summary').click();
  await page.locator('#flow-devices').waitFor();
  assert.equal(await page.locator('#flow-enabled').isChecked(),true);
  assert.equal(await page.locator('#flow-scheduled').isChecked(),false);
  assert.equal(await page.locator('#flow-rating').inputValue(),'0');
  assert.equal(await page.locator('#flow-load').isVisible(),false);
  assert.equal(sends,0);
  await page.locator('#flow-devices').click();
  await page.locator('#flow-device').selectOption('dn-1');
  await page.locator('#flow-save').click();
  await page.locator('#flow-load').click();
  await page.locator('#flow-list button').waitFor();
  assert.ok(await page.locator('#flow-dev').evaluate(el=>el.scrollWidth<=el.clientWidth+1));
  await page.locator('#flow-list button').click();
  await page.locator('#flow-pending').waitFor();
  assert.equal(sends,1);
  assert.equal(await page.locator('#flow-load').isVisible(),false);
  await page.locator('#dev-language').evaluate(el=>{el.value='en';el.dispatchEvent(new Event('change'));});
  assert.equal(await page.locator('html').getAttribute('lang'),'en');
  assert.match(await page.locator('#flow-dev summary').textContent(),/FlowSlicer and Make/);
  assert.deepEqual(errors,[]);
});
