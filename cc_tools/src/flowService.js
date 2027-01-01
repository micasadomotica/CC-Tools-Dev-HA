// Dev integration for the FlowSlicer modules from CC Tools 1.0.73 (MIT).
// Keep the experimental queue out of legacy G-code and retired 3MF schedules.
import { readConfig, writeConfig, appendRun } from './storage.js';
import { apiSessionUserId } from './apiSession.js';
import { apiReadPost } from './apiRead.js';
import { tryApiSession } from './apiSessionBridge.js';
import { apiAccountMatches, apiProgress, apiRewardAfter } from './apiDesignCommon.js';
import { readPrintIntent as readGcode } from './apiPrintIntents.js';
import { listFlowPrintIntents, settleConfirmedPrintIntent } from './flowIntents.js';
import { startFlowPrint, recoverAcceptedFlowPrint, rateFinishedFlowPrint } from './flowSlicerApi.js';
import { flowExecution, flowError } from './flowSlicerSelection.js';
import { parsePrintRecord } from './finishPrintExecution.js';
import { readPrintLifecycle, devicePrintObservation } from './printLifecycle.js';
import { parsePrinterResponse, LIMIT_DEVICE_LIST_PATH } from './finishPrintDiscovery.js';
import { readFavoritePrintCatalog, validateFavoritePrint } from './favoritePrintCatalog.js';
import { startMakePrint } from './makePrintTask.js';
import { resolveFlowPrinter } from './flowSlicerPrinter.js';
import { flowSliceRetry } from './flowSliceRetry.js';

const fail = (code, message) => { throw flowError(code, message); };
const account = config => String(config.crealityProfile?.userId || '');
const defaults = { enabled:true, scheduled:false, deviceName:'', windowStart:'09:00', windowEnd:'18:00',
  dailyLimit:1, interval:120, rating:0, general:false };
export const flowSettings = config => config.flow?.accountId === account(config)
  ? { ...defaults, ...config.flow } : { ...defaults };

function localClock(date, timezone) {
  const values = Object.fromEntries(new Intl.DateTimeFormat('en-GB',{timeZone:timezone || 'Europe/Madrid',
    year:'numeric', month:'2-digit', day:'2-digit', hour:'2-digit', minute:'2-digit',hourCycle:'h23'})
    .formatToParts(date).map(p => [p.type,p.value]));
  return {day:[values.year,values.month,values.day].join('-'), time:values.hour + ':' + values.minute};
}
export function makeDue(config, now = new Date()) {
  const settings = flowSettings(config);
  if (!settings.enabled || !settings.scheduled || !settings.deviceName || config.migrationReview?.required ||
      config.automationHealth?.state === 'paused' || config.tasks?.finishPrint?.pendingVerification ||
      Date.parse(settings.retryAt) > now.getTime() || Date.parse(settings.lastAt) + settings.interval*60000 > now.getTime()) return false;
  const {day,time} = localClock(now, config.timezone);
  if (day === settings.day && settings.done >= settings.dailyLimit) return false;
  return settings.windowStart < settings.windowEnd ? time >= settings.windowStart && time < settings.windowEnd
    : time >= settings.windowStart || time < settings.windowEnd;
}

export function changeFlowSettings(config, input) {
  const current = flowSettings(config);
  if (input.enabled === false) return {...current, accountId:account(config), enabled:false, scheduled:false, general:false, rating:0, revision:(current.revision||0)+1};
  if (!/^\d+$/.test(account(config)) || config.migrationReview?.required) fail('LOGIN_REQUIRED','Comprueba tu cuenta antes de activar FlowSlicer.');
  const validTime = value => typeof value === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(value);
  if (input.enabled !== true || input.consent !== true || !input.deviceName || typeof input.deviceName !== 'string'
      || !validTime(input.windowStart) || !validTime(input.windowEnd) || input.windowStart === input.windowEnd
      || !Number.isInteger(input.interval) || input.interval < 30 || input.interval > 1440 ||
      !Number.isInteger(input.dailyLimit) || input.dailyLimit < 1 || input.dailyLimit > 10 ||
      !Number.isInteger(input.rating) || input.rating < 0 || input.rating > 5)
    fail('FLOW_SETTINGS_INVALID','Revisa la impresora, el intervalo, el horario y la confirmación.');
  return {...current, accountId:account(config), enabled:true, scheduled:input.scheduled === true,
    deviceName:input.deviceName, windowStart:input.windowStart, windowEnd:input.windowEnd,
    general:input.general === true, interval:input.interval, dailyLimit:input.dailyLimit, rating:input.rating,
    revision:(current.revision||0)+1};
}

async function connection(config, signal) {
  const userId = account(config);
  if (!userId || config.migrationReview?.required || config.automationHealth?.state === 'paused')
    fail('FLOW_PAUSED','Revisa la sesión y las automatizaciones antes de continuar.');
  if (apiSessionUserId() !== userId && !(await tryApiSession({expectedUserId:userId,signal})).authenticated)
    fail('LOGIN_REQUIRED','Inicia sesión en Creality Cloud para usar FlowSlicer.');
  const post = (path, body = {}, opts = {}) => apiReadPost(path,body,{web:true,expectedUserId:userId,
    signal:opts.signal ? AbortSignal.any([signal,opts.signal]) : signal});
  if (!await apiAccountMatches(userId,post)) fail('FLOW_ACCOUNT','No se pudo confirmar la cuenta de Creality.');
  return post;
}

export async function assertFlowIdle(post, deviceName) {
  const response = await post('/api/rest/print/cluster/devices/getDeviceDetail',{dn:deviceName});
  const obs = devicePrintObservation(response.result || {});
  if (!response.ok || obs.deviceName !== deviceName || obs.connected !== true || ![0,2,4].includes(obs.state))
    fail('FLOW_NOT_IDLE','La impresora está ocupada, en pausa o no ha confirmado que esté disponible.');
}
async function log(source, status, message, details = {}) {
  await appendRun({taskId:'finishPrint', source, status, message, finishedAt:new Date().toISOString(),
    details:{ execution:flowExecution, ...details }});
}

export function makeRotation({makeAuthorQueue,lastFavoriteAuthorId,makeNextDuration}) {
  return {makeAuthorQueue,lastFavoriteAuthorId,makeNextDuration};
}

async function saveAccepted(intent, extra = {}) {
  const config = await readConfig();
  const settings = flowSettings(config);
  if (account(config) !== intent.tracking.accountId || settings.lastTask === intent.accepted.taskId) return;
  const {day} = localClock(new Date(intent.startedAt),config.timezone);
  config.flow = {...settings, ...extra, accountId:account(config), lastTask:intent.accepted.taskId,
    lastAt:intent.startedAt, day, done:(settings.day === day ? settings.done || 0 : 0)+1, retryAt:'',
    message:'Envío aceptado. Pendiente de confirmar el fin de ' + intent.payload.taskName};
  await writeConfig(config);
  await log(intent.tracking.source,'started',config.flow.message,{taskId:intent.accepted.taskId,
    printerName:intent.tracking.printerName, flowSlicer:intent.flowSlicer});
}

export async function sendFlow(config, row, signal) {
  const source = row ? 'manual' : 'schedule';
  const settings = flowSettings(config), device = settings.deviceName, user = account(config);
  if (!settings.enabled || !device || (!row && !makeDue(config))) fail('FLOW_OFF','FlowSlicer no está habilitado para este envío.');
  const post = await connection(config,signal);
  const check = async () => {
    signal.throwIfAborted();
    const latest = await readConfig();
    if (account(latest) !== user || !latest.flow?.enabled || latest.flow.revision !== settings.revision ||
        latest.automationHealth?.state === 'paused' || latest.migrationReview?.required || (!row && !makeDue(latest)))
      fail('FLOW_CHANGED','La programación o la sesión ha cambiado. Se detuvo el envío.');
    if (latest.tasks.finishPrint.pendingVerification || (await listFlowPrintIntents()).length || await readGcode(user,device))
      fail('FLOW_PENDING','Hay un trabajo pendiente de comprobar. No se envió otra impresión.');
    await assertFlowIdle(post,device);
  };
  await check();
  await flowSliceRetry.assertAvailable();
  const printer = await resolveFlowPrinter(device,{post});
  const tracking = {accountId:user, source, revision:settings.revision, printerName:String(printer.aliasName || printer.model || device)};
  const assertActive = () => signal.throwIfAborted();
  const execute = async (choice, target, options = {}) => startFlowPrint({...choice,rating:settings.rating},target,{
    post, tracking, assertActive, progress: title => apiProgress(title,post),
    beforeSubmit: async prepared => {
      if (prepared.profile.modelGroupId !== choice.modelGroupId || !await apiAccountMatches(user,post))
        fail('FLOW_CHANGED','El perfil o la cuenta ha cambiado.');
      await check();
      if (source === 'manual') {
        const confirmed = await validateFavoritePrint(choice,device,{config:await readConfig(),post});
        if (confirmed.profileId !== choice.profileId || confirmed.plateIndex !== choice.plateIndex)
          fail('FLOW_CHANGED','Ha cambiado la bandeja del perfil. Actualiza el catálogo.');
      }
      await options.beforeSubmit?.(prepared);
      // The ownership/rating checks can take several seconds. Never use an old idle reading.
      await check();
    }
  });
  let extra = {};
  if (row) {
    const canonical = await validateFavoritePrint(row,device,{config,post});
    if (canonical.plateIndex !== row.plateIndex || canonical.profileId !== row.profileId)
      fail('FLOW_CHANGED','El perfil ha cambiado. Actualiza el catálogo.');
    await execute(canonical,device);
  } else {
    const result = await startMakePrint({...settings, printerDeviceName:device, printerName:tracking.printerName},
      {config, ownUserId:user, post, execute, assertActive});
    extra = makeRotation(result.details);
  }
  const [intent] = await listFlowPrintIntents();
  if (!intent?.accepted?.taskId) fail('FLOW_UNCERTAIN','No se confirmó el envío. Revisa el Banco de trabajo.');
  await saveAccepted(intent,extra);
  return {message:'Envío aceptado. El seguimiento continuará automáticamente.'};
}

// Recovery never invokes prepareFlowSlice or createConvenientPrint.
export async function monitorFlow(config, intent, signal) {
  if (!intent.accepted?.taskId || account(config) !== intent.tracking?.accountId) return;
  await saveAccepted(intent);
  const deviceName = intent.payload.deviceName;
  const post = await connection(config,signal);
  const result = await recoverAcceptedFlowPrint(deviceName,{post,attempts:1});
  if (!result?.printId) return;
  const expected = {deviceName, printId:result.printId, gcodeId:result.file.id, startedAt:intent.startedAt};
  const response = await post('/api/cxy/v3/print/record/detail',{id:result.printId});
  const raw = response.result;
  if (!response.ok || raw?.id !== result.printId || raw.deviceName !== deviceName || raw.gcodeId !== expected.gcodeId ||
    raw.id3mf !== intent.flowSlicer.profileId || raw.modelGroupId !== intent.flowSlicer.modelGroupId)
    fail('FLOW_UNCERTAIN','El registro no coincide con el trabajo enviado. Se mantiene la reserva.');
  const record = await readPrintLifecycle(parsePrintRecord({code:0,result:raw}),expected,{post});
  if (!record.completed && !record.failed) return;
  const latest = await readConfig();
  const settings = flowSettings(latest);
  let rating = {status:'disabled'};
  if (record.completed && !record.printError && settings.enabled && settings.rating > 0 &&
    settings.revision === intent.tracking.revision &&
    settings.rating === intent.flowSlicer.rating && settings.deviceName === deviceName && account(latest) === intent.tracking.accountId) {
    const ratingPost = async (endpoint, body) => {
      if (endpoint === '/api/cxy/comment/postComment') {
        const active = flowSettings(await readConfig());
        if (!active.enabled || active.revision !== intent.tracking.revision || active.rating !== settings.rating)
          fail('FLOW_CHANGED','Se canceló la valoración al cambiar los ajustes.');
      }
      return post(endpoint,body);
    };
    rating = await rateFinishedFlowPrint({...result,deviceName},{post:ratingPost});
    if (['waiting','identity-unconfirmed','unavailable'].includes(rating.status)) return;
  }
  const reward = intent.rewardBefore?.found ? await apiRewardAfter('Finish a Print',intent.rewardBefore,{post,signal})
    .catch(() => ({status:'unverified'})) : {status:'unverified'};
  const message = 'FlowSlicer · ' + result.file.name + ' · ' + record.stateLabel +
    (rating.status === 'published' ? ' · Valoración publicada' : rating.status === 'unconfirmed' ? ' · Valoración sin confirmar. No se repetirá.' : '');
  await log(intent.tracking.source,record.completed ? 'success':'failed',message,{...result, printRecord:record,
    rewardVerification:reward, flowRating:rating, deviceName, printerName:intent.tracking.printerName});
  const fresh = await readConfig();
  if (account(fresh) === intent.tracking.accountId && fresh.flow) {
    fresh.flow.message = message;
    await writeConfig(fresh);
  }
  await settleConfirmedPrintIntent(expected,record);
}

let nextCheck = 0;
export async function flowTick(config, exclusive) {
  if (Date.now() < nextCheck) return false;
  nextCheck = Date.now()+60000;
  let intent;
  try { [intent] = await listFlowPrintIntents(); }
  catch (error) {
    // Invalid durable data must block printing, but must not stop unrelated tasks.
    console.error('[FlowSlicer] Revisa la reserva de impresión:',error.code || 'INVALID_STATE');
    return false;
  }
  if (intent && (!intent.accepted?.taskId || intent.tracking?.accountId !== account(config))) return false;
  if (!intent && !makeDue(config)) return false;
  try {
    await exclusive(intent ? 'monitor':'schedule', signal => intent ? monitorFlow(config,intent,signal) : sendFlow(config,null,signal));
  } catch (error) {
    if (error.code === 'TASK_ALREADY_RUNNING') return false;
    const latest = await readConfig();
    if (account(latest) !== account(config) || !latest.flow) return false;
    const message = error.message || 'No se pudo completar la comprobación.';
    if (!intent) latest.flow.retryAt = error.retryAt || new Date(Date.now()+15*60000).toISOString();
    if (latest.flow.message !== message) await log('schedule', intent ? 'pending':'error',message,
      {code:error.code, incident:error.diagnostic, technical:error.technical});
    latest.flow.message = message;
    await writeConfig(latest);
  }
  return !intent;
}

export async function flowAction(input, exclusive) {
  const config = await readConfig();
  const settings = flowSettings(config);
  const signal = AbortSignal.timeout(120000);
  if (input.action === 'status') {
    const [intent] = await listFlowPrintIntents();
    return {settings, pending:intent ? {title:intent.tracking?.accountId === account(config) ? intent.payload.taskName : 'Otra cuenta',
      accepted:Boolean(intent.accepted?.taskId),startedAt:intent.startedAt} : null};
  }
  if (input.action === 'settings') {
    const updated = changeFlowSettings(config,input);
    if (updated.enabled) {
      const post = await connection(config,signal);
      const printer = await resolveFlowPrinter(updated.deviceName,{post});
      updated.printerName = String(printer.aliasName || printer.model || updated.deviceName);
    }
    const current = await readConfig();
    if (account(current) !== account(config) || current.flow?.revision !== config.flow?.revision) fail('FLOW_CHANGED','Actualiza la configuración.');
    if (current.flow?.lastTask !== config.flow?.lastTask || current.flow?.lastAt !== config.flow?.lastAt)
      fail('FLOW_CHANGED','El seguimiento ha cambiado. Consulta el estado y vuelve a guardar.');
    current.flow = updated;
    await writeConfig(current);
    return {settings:current.flow};
  }
  if (input.action === 'devices') {
    const post = await connection(config,signal);
    const response = await post(LIMIT_DEVICE_LIST_PATH,{});
    if (!response.ok || !Array.isArray(response.result?.limitList)) fail('FLOW_DEVICES','No se pudo leer el inventario.');
    return {printers:parsePrinterResponse({code:0,result:response.result}).filter(p => p.deviceName)};
  }
  if (!settings.enabled) fail('FLOW_OFF','Activa primero FlowSlicer.');
  if (!settings.deviceName || !settings.revision) fail('FLOW_SETUP','Selecciona y guarda una impresora antes de continuar.');
  if (input.action === 'catalog') {
    const post = await connection(config,signal);
    return readFavoritePrintCatalog(settings.deviceName,{config,post,page:input.page,sort:input.sort,
      direction:input.direction,refresh:input.refresh === true,scope:account(config)});
  }
  if (input.action === 'print' && input.row && input.confirm === true && input.deviceName === settings.deviceName &&
    input.revision === settings.revision) {
    try { return await exclusive('manual', abort => sendFlow(config,input.row,abort)); }
    catch (error) {
      await log('manual','error',error.message,{code:error.code,incident:error.diagnostic,technical:error.technical});
      throw error;
    }
  }
  fail('FLOW_INVALID','Acción no válida. Vuelve a abrir FlowSlicer.');
}
