import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { normalizeGcodeRecords, buildPrintShuffleBag } from '../src/finishPrintSelection.js';
import { normalizeFinishPrintProfiles } from '../src/finishPrintProfiles.js';
import { manualVirtualPrintConfig, applyStartedVirtualPrint, startVirtualPrint } from '../src/finishPrintTask.js';
import { validateProjectPrinter } from '../src/finishPrintExecution.js';
import { buildProjectPrintUrl, ensurePrinterSelected, launchProfilePrint, CREATE_CONVENIENT_PRINT_PATH,
  QUERY_PRINT_TASK_PATH, USER_SLICE_RIGHT_PATH, readPrintIdForTask } from '../src/rateProfileFlow.js';
import { isCxyGen2Printer } from '../public/assets/finish-print-printers.js';

const project = { id: '3mf:project-1', projectId: 'project-1', kind: '3mf', name: 'Caja.3mf',
  printerInternalName: 'F001', printerName: 'Ender-3 V3', plateIndex: 1, quantity: 2 };
const printer = { name: 'Taller', model: 'Ender-3 V3', printerInterName: 'F001', deviceName: 'device-1' };

test('la comprobación espera el registro del 3MF y descarta tareas anteriores', async () => {
  let result = { taskInfo: { taskId: 'old' }, printInfo: { id: 'previous-print' } };
  const page = { evaluate: async () => ({ status: 200, text: JSON.stringify({ code: 0, result }) }) };
  assert.equal(await readPrintIdForTask(page, {}, 'device-1', 'new'), '');
  result = { taskInfo: { taskId: 'new' } };
  assert.equal(await readPrintIdForTask(page, {}, 'device-1', 'new'), '');
  result.printInfo = { id: 'new-print' };
  assert.equal(await readPrintIdForTask(page, {}, 'device-1', 'new'), 'new-print');
});

test('3MF conserva identidad, compatibilidad y cantidades al guardar y recuperar una programación', () => {
  const files = normalizeGcodeRecords([project, { id: 'g1', name: 'Prueba.gcode', quantity: 1 }]);
  const [saved] = normalizeFinishPrintProfiles({ printerProfiles: [{ id: 'p1', printerName: printer.name,
    cloudFiles: files.map((file) => file.name), cloudFileRecords: files, printMode: 'quantities' }] });
  const [loaded] = normalizeFinishPrintProfiles(JSON.parse(JSON.stringify({ printerProfiles: [saved] })));
  assert.deepEqual(loaded.cloudFileRecords, files);
  assert.deepEqual(buildPrintShuffleBag(loaded), ['Caja.3mf', 'Caja.3mf', 'Prueba.gcode']);
  assert.equal(loaded.cloudFileRecords[0].projectId, 'project-1');
});

test('impresión manual usa el proyecto elegido y su impresora', () => {
  const config = manualVirtualPrintConfig({}, { printer, file: project });
  assert.equal(config.printerModel, 'Ender-3 V3');
  assert.equal(config.cloudFileRecords[0].kind, '3mf');
  assert.equal(config.cloudFileRecords[0].projectId, 'project-1');
  assert.match(buildProjectPrintUrl('project-1'), /saveProjectId=project-1$/);
});

test('un proyecto rechaza impresoras clásicas y otros modelos Gen2', () => {
  assert.doesNotThrow(() => validateProjectPrinter(project, printer));
  assert.throws(() => validateProjectPrinter(project, { model: 'Ender-3' }), { code: 'FINISH_PRINT_3MF_GEN2_REQUIRED' });
  assert.throws(() => validateProjectPrinter(project, { model: 'K2' }), { code: 'FINISH_PRINT_3MF_INCOMPATIBLE' });
  assert.equal(isCxyGen2Printer({ model: 'K1C' }), true);
});

test('laminado en la nube sin printId conserva el bloqueo y no vuelve a enviar', async () => {
  const config = manualVirtualPrintConfig({}, { printer, file: project });
  applyStartedVirtualPrint(config, { details: { taskId: 'task-1', printId: '', deviceName: 'device-1', file: project } });
  assert.equal(config.pendingVerification.taskId, 'task-1');
  assert.equal(config.pendingVerification.deviceName, 'device-1');
  await assert.rejects(startVirtualPrint(config), { code: 'FINISH_PRINT_VERIFICATION_PENDING' });
});

function uiContext(names, extra = {}) {
  const source = fs.readFileSync(new URL('../public/assets/app.js', import.meta.url), 'utf8');
  const context = vm.createContext(extra);
  for (const name of names) {
    const start = source.indexOf(`function ${name}(`);
    assert.ok(start >= 0, name);
    const next = source.slice(start + 1).search(/\n(?:async )?function /);
    vm.runInContext(source.slice(start, next < 0 ? undefined : start + 1 + next), context);
  }
  return context;
}

test('selector combinado filtra los proyectos por impresora y conserva los G-code', () => {
  const context = uiContext(['finishStatusFilesForPrinter', 'finishPrinterIsOffline'], {
    state: { finishPrintStatusFiles: { files: [{ id: 'g', name: 'Prueba.gcode' },
      { ...project, targetPrinterName: 'Taller' }] },
    finishPrintStatuses: [{ printerName: 'Clásica', connected: false }, { printerName: 'Taller', connected: true }] }
  });
  assert.equal(context.finishStatusFilesForPrinter('Taller').length, 2);
  assert.equal(context.finishStatusFilesForPrinter('Clásica').length, 1);
  assert.equal(context.finishPrinterIsOffline({ name: 'Clásica' }), true);
  assert.equal(context.finishPrinterIsOffline({ name: 'Taller', connectionState: 0 }), true);
  assert.equal(context.finishPrinterIsOffline({ name: 'Clásica', connectionState: 1 }), false);
  assert.equal(context.finishPrinterIsOffline({ name: 'Otra', connectionState: 0 }), true);
});

test('selección programada de 3MF preserva metadatos al cambiar modo o cantidad', () => {
  const previous = { id: 'p1', printerName: 'Taller', available3mf: [project] };
  const input = { dataset: { fileId: project.id, fileName: project.name, printTime: '0' },
    closest: () => ({ querySelector: () => ({ textContent: '3' }) }) };
  const values = { windowStart: '08:00', windowEnd: '20:00', dailyLimit: '2', minIntervalMinutes: '10', printMode: 'quantities' };
  const card = { dataset: { printerProfileId: 'p1', printerName: 'Taller' }, querySelectorAll: () => [input],
    querySelector: (selector) => ({ value: values[selector.match(/="(.*?)"/)[1]] }) };
  const context = uiContext(['collectFinishPrinterProfiles'], { $$: () => [card],
    state: { finishPrintDraftProfiles: [previous], finishPrintDiscovery: { printers: [printer] } } });
  const [profile] = context.collectFinishPrinterProfiles();
  assert.equal(profile.cloudFileRecords[0].kind, '3mf');
  assert.equal(profile.cloudFileRecords[0].projectId, 'project-1');
  assert.equal(profile.cloudFileRecords[0].quantity, 3);
});

function flowFixture({ selected = 'Taller 2', targetState = 'Idle', taskPrintId = 'print-1' } = {}) {
  let picker = false;
  let url = '';
  const clicks = [];
  const locator = (labels) => ({
    first() { return this; }, count: async () => labels().length,
    getAttribute: async () => labels()[0] || '', textContent: async () => labels()[0] || '',
    click: async () => {
      const label = labels()[0]; clicks.push(label);
      if (label === `Taller\n${targetState}`) { selected = 'Taller'; picker = false; }
      else if (label === `${selected}\nIdle`) picker = true;
    }
  });
  const frame = {
    url: () => 'https://www.crealitycloud.com/flow-slicer/slice/edit',
    page: () => page,
    locator: () => locator(() => []),
    getByText: (pattern) => locator(() => pattern.test('Ready to Print') ? ['Ready to Print'] : []),
    getByRole: (_, { name }) => locator(() => {
      const labels = picker ? [`Taller\n${targetState}`, 'Taller 2\nIdle', 'Confirm']
        : [`${selected}\n${selected === 'Taller' ? targetState : 'Idle'}`, 'Send Print', 'Start Printing', 'Confirm'];
      return labels.filter((label) => name.test(label));
    })
  };
  const responses = [
    [CREATE_CONVENIENT_PRINT_PATH, { code: 0, result: { taskInfo: { taskId: 'task-1' } } }],
    [QUERY_PRINT_TASK_PATH, { code: 0, result: { taskInfo: { taskId: 'task-1' }, printInfo: { id: taskPrintId } } }],
    [USER_SLICE_RIGHT_PATH, { code: 0, result: {} }]
  ].map(([path, body]) => ({ url: () => path, body: async () => Buffer.from(JSON.stringify(body)) }));
  const page = { goto: async (value) => { url = value; }, url: () => url,
    frames: () => [frame], waitForTimeout: async () => {},
    waitForResponse: async (predicate) => responses.find(predicate) };
  return { page, frame, clicks };
}

test('FlowSlicer cambia a la impresora exacta y evita la impresora con nombre parecido', async () => {
  const { frame, clicks } = flowFixture();
  await ensurePrinterSelected(frame, 'Taller', { allowSelection: true });
  assert.deepEqual(clicks, ['Taller 2\nIdle', 'Taller\nIdle', 'Confirm']);
});

test('FlowSlicer no selecciona una impresora desconectada', async () => {
  const { frame, clicks } = flowFixture({ targetState: 'Offline' });
  await assert.rejects(ensurePrinterSelected(frame, 'Taller', { allowSelection: true }), { code: 'RATE_PROFILE_PRINTER_BUSY' });
  assert.deepEqual(clicks, ['Taller 2\nIdle']);
});

test('envío de proyecto usa saveProjectId y conserva la tarea mientras se lamina', async () => {
  const { page, clicks } = flowFixture({ selected: 'Taller', taskPrintId: '' });
  const result = await launchProfilePrint(page, { projectId: 'project-1', printerAlias: 'Taller' });
  assert.equal(page.url(), buildProjectPrintUrl('project-1'));
  assert.deepEqual(clicks, ['Send Print', 'Start Printing', 'Confirm']);
  assert.equal(result.taskId, 'task-1');
  assert.equal(result.printId, '');
});
