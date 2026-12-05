import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { MAKENOW_TOOLS, selectAndCreateMakeNowProject, acceptMakeNowFeatureNotice, inspectMakeNowToolBrowser, createMakeNowProjectBrowser } from '../src/makeNowProjects.js';

let browser;
before(async () => { browser = await chromium.launch({ headless: true, ...(process.platform === 'win32' ? { channel: 'chrome' } : {}) }); });
after(async () => { await browser?.close(); });

// Reproduce the inspected iframe, including the transient 0/30 while projects load.
// All requests are intercepted: these tests never create a project in a real account.
async function withCatalogue(full, callback, notice = null) {
  const page = await browser.newPage();
  const popupScript = `function showNotice(accepted) {
    const overlay = document.createElement('div');
    overlay.style.cssText = 'position:fixed;inset:0;background:#0008;z-index:9999;display:grid;place-items:center';
    overlay.innerHTML = '<section style="background:white;padding:25px"><h3>AI Feature Notice</h3><p>This feature uses AI to convert your uploaded image into a 3D model. By uploading an image, you consent to the processing of that image for this purpose, as described in our Privacy Policy.</p><button>Refuse</button><button>Agree</button></section>';
    overlay.querySelectorAll('button')[1].onclick = () => { overlay.remove(); accepted(); };
    document.body.appendChild(overlay);
  }`;
  const html = `<!doctype html><html><body><div id="app"></div><script>
    ${popupScript}
    const notice = ${JSON.stringify(notice)};
    const tools = ${JSON.stringify(MAKENOW_TOOLS)};
    const full = ${JSON.stringify(full)};
    const app = document.getElementById('app');
    for (const tool of tools) {
      const link = document.createElement('button');
      link.textContent = tool.name;
      const openTool = () => {
        history.pushState({}, '', '/makenow/ModelingTools/ProjectInfoManage/' + tool.id);
        app.innerHTML = '<div class="container-Loading">Loading...</div><div class="project-num">My Projects <span>(0/30)</span></div><button id="create">New Project</button>';
        setTimeout(() => {
          const used = full ? 30 : tool.id === '17' ? 30 : tool.id === '13' ? 2 : 0;
          document.querySelector('.project-num span').textContent = '(' + used + '/30)';
          document.querySelector('.container-Loading').style.display = 'none';
          const create = document.getElementById('create');
          create.disabled = used >= 30;
          create.onclick = () => {
            history.pushState({}, '', '/makenow/ModelingTools/ProjectEdit/' + tool.id + '/fixture-project');
            app.textContent = 'Project editor';
          };
        }, 800);
      };
      link.onclick = () => {
        if (notice && !sessionStorage.getItem('noticeAccepted')) {
          showNotice(() => {
            sessionStorage.setItem('noticeAccepted', 'yes');
            if (notice.navigate) openTool();
          });
        } else openTool();
      };
      app.appendChild(link);
    }
  </script></body></html>`;
  await page.route('**/*', route => {
    const host = new URL(route.request().url()).hostname;
    if (host === 'www.crealitycloud.com') return route.fulfill({ contentType: 'text/html', body: `<!doctype html><html><body><iframe style="width:100%;height:600px" id="makenowIframe" src="https://makenow.crealitycloud.com/makenow/ModelingTools/Home"></iframe><script>${popupScript}
      if (${Boolean(notice?.wrapper)} && !sessionStorage.getItem('noticeAccepted')) showNotice(() => sessionStorage.setItem('noticeAccepted', 'yes'));
    </script></body></html>` });
    if (host === 'makenow.crealitycloud.com') return route.fulfill({ contentType: 'text/html', body: html });
    return route.abort();
  });
  try { await callback(page); } finally { await page.close(); }
}

test('espera la carga real del cupo, elige la menor ocupación y registra un único proyecto', async () => withCatalogue(false, async page => {
  const reservations = [], updates = [], records = [];
  const result = await selectAndCreateMakeNowProject(page, {
    record: message => records.push(message),
    reserveAttempt: async tool => { reservations.push(tool); return { attemptId: 'attempt-1' }; },
    updateAttempt: async (_attempt, patch) => updates.push(patch)
  });
  assert.equal(result.inventory[0].used, 30);
  assert.equal(result.inventory[0].status, 'full');
  assert.equal(result.inventory[1].used, 2);
  assert.equal(result.tool, 'ClickerMaker');
  assert.equal(reservations.length, 1);
  assert.equal(result.project.projectId, 'fixture-project');
  assert.ok(updates.some(patch => patch.status === 'created'));
  assert.ok(records.some(message => message.includes('Editor abierto con identificador fixture-project') && message.includes('recompensa todavía no está confirmada')));
  assert.equal(records.some(message => message.includes('Proyecto registrado')), false);
}));

test('con ocho cupos de 30/30 y botones deshabilitados avisa sin reservar ni pulsar', async () => withCatalogue(true, async page => {
  await assert.rejects(selectAndCreateMakeNowProject(page, {
    record: () => {}, reserveAttempt: async () => assert.fail('Must not reserve')
  }), { code: 'MAKENOW_ALL_TOOLS_FULL' });
}));

for (const notice of [{ navigate: true }, { navigate: false, wrapper: true }]) {
  test(`primer uso: acepta el aviso y crea solo un proyecto (${notice.wrapper ? 'página e iframe; vuelve al catálogo' : 'iframe; continúa automáticamente'})`, async () => {
    await withCatalogue(false, async page => {
      const records = [], reservations = [];
      const result = await selectAndCreateMakeNowProject(page, {
        record: message => records.push(message),
        reserveAttempt: async tool => { reservations.push(tool); return { attemptId: 'first-use' }; }
      });
      assert.equal(result.tool, 'ClickerMaker');
      assert.equal(result.project.projectId, 'fixture-project');
      assert.equal(result.inventory[0].status, 'full');
      assert.equal(reservations.length, 1);
      assert.equal(records.filter(text => text.includes('aceptado el aviso')).length, notice.wrapper ? 2 : 1);
      assert.equal(records.filter(text => text.includes('Pulsado New Project')).length, 1);
    }, notice);
  });
}

test('no acepta un Agree de otro popup ni un aviso sin los controles esperados', async () => {
  const page = await browser.newPage();
  try {
    await page.setContent('<iframe id="makenowIframe"></iframe><section><h3>Upgrade to commercial access</h3><button>Refuse</button><button onclick="window.wrong=true">Agree</button></section>');
    assert.equal(await acceptMakeNowFeatureNotice(page), false);
    assert.equal(await page.evaluate(() => window.wrong), undefined);
    await page.setContent('<iframe id="makenowIframe"></iframe><section><h3>AI Feature Notice</h3><button>Purchase</button></section>');
    await assert.rejects(acceptMakeNowFeatureNotice(page), { code: 'MAKENOW_AI_NOTICE_BLOCKED' });
  } finally { await page.close(); }
});

// Current guide -> My Works -> list -> back -> Create Custom flow, observed 2026-12-05.
async function withModernTool({ used = 7, limit = 50, saved = true, disabled = false } = {}, callback) {
  const page = await browser.newPage();
  await page.route('**/*', route => {
    const url = new URL(route.request().url());
    if (url.hostname === 'www.crealitycloud.com') return route.fulfill({ contentType: 'text/html', body: '<iframe id="makenowIframe" src="https://makenow.crealitycloud.com/makenow/ModelingTools/Home"></iframe>' });
    if (url.hostname !== 'makenow.crealitycloud.com') return route.abort();
    return route.fulfill({ contentType: 'text/html', body: `<!doctype html><body><button onclick="guide()">SnapForm</button><script>
      function guide() {
        history.replaceState({}, '', '/makenow/ModelingTools/ProjectEdit/10/-1');
        document.body.innerHTML = '<h1>SnapForm</h1><button id="custom" ${disabled ? 'disabled' : ''}>plus Create Custom</button><button id="works">folder-open My Works (${used})</button><button id="generate">Make Your Own</button>';
        document.getElementById('works').onclick = () => {
          history.replaceState({}, '', '/makenow/ModelingTools/ProjectInfoManage/10');
          document.body.innerHTML = '<button onclick="guide()">arrow-left SnapForm</button><div class="container-Loading">Loading...</div><span class="project-num-main"><span class="title">My Works</span><span class="count">(0/50)</span></span>';
          setTimeout(() => { document.querySelector('.count').textContent = '(${used}/${limit})'; document.querySelector('.container-Loading').remove(); }, 800);
        };
        document.getElementById('custom').onclick = () => {
          window.created = (window.created || 0) + 1;
          history.replaceState({}, '', '/makenow/ModelingTools/ProjectEdit/10/${saved ? 'saved-project' : '-1'}');
          document.body.innerHTML = '<h1>Blank editor</h1><button>Generate Now</button>';
        };
        document.getElementById('generate').onclick = () => { window.generated = true; };
      }
    </script>` });
  });
  try { await callback(page); } finally { await page.close(); }
}

test('My Works lee el cupo real, vuelve a Create Custom y no pulsa generar', async () => withModernTool({}, async page => {
  const tool = MAKENOW_TOOLS.find(tool => tool.id === '10');
  const state = await inspectMakeNowToolBrowser(page, tool);
  assert.equal(state.used, 7); assert.equal(state.limit, 50); assert.equal(state.creationAction, 'custom');
  const project = await createMakeNowProjectBrowser(page, state, { record: () => {}, reserveAttempt: async () => ({ attemptId: 'modern' }) });
  assert.equal(project.projectId, 'saved-project');
  const frame = page.frames().find(frame => frame.url().includes('makenow.crealitycloud.com'));
  assert.equal(await frame.evaluate(() => window.created), 1); assert.equal(await frame.evaluate(() => window.generated), undefined);
}));

test('My Works lleno o con Create Custom deshabilitado no permite crear', async () => {
  for (const fixture of [{ used: 50 }, { disabled: true }]) await withModernTool(fixture, async page => {
    const state = await inspectMakeNowToolBrowser(page, MAKENOW_TOOLS.find(tool => tool.id === '10'));
    assert.equal(state.status, fixture.disabled ? 'restricted' : 'full');
  });
});

test('abrir el editor -1 no registra un proyecto guardado', async () => withModernTool({ saved: false }, async page => {
  const state = await inspectMakeNowToolBrowser(page, MAKENOW_TOOLS.find(tool => tool.id === '10'));
  const updates = [];
  const project = await createMakeNowProjectBrowser(page, state, { record: () => {}, reserveAttempt: async () => ({ attemptId: 'draft' }), updateAttempt: async (_a, patch) => updates.push(patch) });
  assert.equal(project.projectId, undefined); assert.equal(project.status, 'clicked');
  assert.equal(updates.some(patch => patch.status === 'created'), false);
}));
