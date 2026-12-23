import { randomInt } from 'node:crypto';
import { apiReadGet, apiReadPost } from './apiRead.js';
import { parseApiLotteryPrize } from './apiLottery.js';
import { verifyPersistedSession } from './browserManager.js';
import { apiResultError } from './apiTransport.js';
import { summarizeApiResponse } from './apiDiagnostics.js';
import { apiSessionUserId } from './apiSession.js';
import { readConfig, readShine, saveShine, appendRun } from './storage.js';
import { sendTelegram } from './telegram.js';
import { planShine, publishedEnd, roundDay as day, shineDefaults, shineSettings } from './shinePlan.js';

const year = 2026;
const gala = '/api/rest/lottery/annualGala/';
const lottery = '/api/rest/lottery/tLottery/';
const validId = id => typeof id === 'string' && /^[a-f0-9]{24}$/i.test(id);
let busy = false;

export function shineEnded(state, now = Date.now()) {
  return state.ended === true || now >= (state.votingEnd ?? publishedEnd);
}

function summary(state, timezone) {
  const ended = shineEnded(state);
  const enabled = !!state.enabled && !ended;
  return { enabled, ended, last: state.last, error: state.error, next: enabled ? state.next : null,
    checkedAt: state.checkedAt, currentCheck: state.checkedKey === checkKey(timezone),
    lastRun: state.lastRun, settings: state.settings || shineDefaults, timezone, lastPrize: state.lastPrize };
}

export function shineCheckDue(state, timezone, now = Date.now()) {
  if (!state.enabled || shineEnded(state, now)) return false;
  const key = checkKey(timezone, now);
  if (state.checkedKey === key) return false;
  return state.checkAttemptKey !== key ||
    (state.checkAttempts < 4 && now >= state.checkAttemptAt + 10 * 60000);
}

function checkKey(timezone, now = Date.now()) {
  return day(now) + '/' + new Intl.DateTimeFormat('sv-SE', { timeZone: timezone || 'Europe/Madrid' }).format(now);
}

export async function shineSchedule(config, runs, now = Date.now()) {
  const id = config.crealityProfile?.userId;
  if (!id) return [];
  const state = await readShine(id);
  if (!state.enabled || shineEnded(state, now)) return [];
  const zone = config.timezone || 'Europe/Madrid';
  const date = new Intl.DateTimeFormat('sv-SE', { timeZone: zone });
  const base = { taskId: 'madeToShine', label: 'Hecho para brillar', timezone: zone };
  const items = [];
  if (state.next) {
    const next = new Date(state.next);
    const detail = date.format(next) === date.format(now) ? 'Próxima ejecución'
      : 'Próxima ejecución · ' + next.toLocaleDateString('es-ES', {timeZone: zone});
    items.push({ ...base, status: 'pending', runAt: next.toISOString(), detail });
  }
  const batch = runs.filter(r => r.taskId === 'madeToShine' && r.source === 'schedule' &&
    r.startedAt === (state.lastScheduledRun || state.lastRun) && Number.isFinite(Date.parse(r.startedAt)) &&
    date.format(new Date(r.startedAt)) === date.format(now));
  if (batch.length) items.push({ ...base, status: batch.every(r => ['success', 'skipped'].includes(r.status)) ? 'done' : 'failed',
    runAt: batch[0].startedAt, detail: 'Última ejecución programada' });
  return items;
}

export async function shineDue(config) {
  return (await nextShineAction(config)) === 'run';
}

export async function nextShineAction(config, { readOnly = false } = {}) {
  const id = config.crealityProfile?.userId;
  if (!id || !config.setup?.assistantCompleted || busy) return false;
  busy = true;
  try {
    const state = await readShine(id);
    if (!state.enabled) return false;
    const previous = state.next;
    const due = planShine(state, config.timezone);
    if (previous !== state.next) await saveShine(id, state);
    if (due && !readOnly) return 'run';
    return shineCheckDue(state, config.timezone) ? 'sync' : null;
  } finally { busy = false; }
}

const actions = ['run', 'creators', 'models', 'draw'];
export function shineNotification(state, action, telegram, prizes) {
  const last = state.last;
  const lines = [];
  if (state.error) {
    if (telegram.notifyOnShineError !== false) lines.push(state.error);
  } else if (action !== 'draw') {
    const types = ['creators', 'models'];
    const groups = last.groups || [];
    const selected = types.map((type, i) => (action === 'run' ? state.settings[type] : action === type) ? i : -1)
      .filter(i => i >= 0);
    const complete = selected.every(i => groups[i]?.total > 0 && groups[i].used === groups[i].total);
    if (selected.length && telegram[complete ? 'notifyOnShineComplete' : 'notifyOnShineIncomplete'] !== false) {
      lines.push(complete ? 'Votación completada' : 'Votación incompleta');
      if (last.message) lines.push(last.message);
      groups.forEach((g, i) => lines.push((i ? 'Modelos: ' : 'Creadores: ') + g.used + '/' + g.total));
      if (!complete) lines.push(...(last.notices || []));
    }
  }
  if (prizes.length && telegram.notifyOnShinePrize !== false)
    lines.push('Boletos utilizados: ' + prizes.length, ...prizes);
  return lines.length ? ['🏆 Hecho para brillar', ...lines].join('\n') : '';
}

export async function verifyShineSession(userId, signal, {
  profile = apiReadPost, sessionId = apiSessionUserId, restore = verifyPersistedSession
} = {}) {
  const check = () => retryShineRead(() => profile('/api/cxy/v3/user/getInfo', {}, { signal, expectedUserId: userId }),
    userId, sessionId, signal);
  let response = await check();
  if (['NO_SESSION', 'LOGIN_REQUIRED'].includes(response.reason)) {
    signal?.throwIfAborted();
    // The shared session check can reuse the open browser or the persisted profile.
    const result = await restore();
    signal?.throwIfAborted();
    requireData(result.authenticated && sessionId() === userId,
      'No se pudo recuperar la sesión de la cuenta configurada. Comprueba el acceso en Creality.');
    response = await check();
  }
  if (!response.ok) throw apiResultError(response);
  requireData(sessionId() === userId && String(response.result?.profileUserInfo?.base?.userId || '') === userId,
    'La cuenta de Creality no coincide con la configurada.');
}

// A fresh token may arrive from the open browser. Never replay a vote or a draw.
async function retryShineRead(read, userId, sessionId, signal) {
  try {
    return await read();
  } catch (error) {
    if (error.code !== 'SESSION_CHANGED' || !userId || sessionId() !== userId) throw error;
    signal?.throwIfAborted();
    return read();
  }
}

export async function requestShine(method, path, body, options, call = method === 'POST' ? apiReadPost : apiReadGet) {
  const nominees = path === gala + 'vote/nominees';
  const history = path === gala + 'vote/myTodayVotes';
  const draw = path === lottery + 'lottery';
  const params = { ...options, annualGala: !draw, ...(draw ? { shineDraw: true } : {}) };
  const readOnly = [gala + 'info', gala + 'awards', gala + 'vote/myTodayVotes', gala + 'vote/nominees',
    lottery + 'getBoostLottery', lottery + 'getMyLotteryTimes', lottery + 'myPrize'].includes(path);
  const send = optionsForCall => readOnly
    ? retryShineRead(() => call(path, body, optionsForCall), options.expectedUserId, apiSessionUserId, options.signal)
    : call(path, body, optionsForCall);
  let response = await send(params);
  // Both POSTs are read-only. Never replay a vote or a draw on timeout.
  if ((nominees || history) && response.reason === 'API_TIMEOUT') {
    options.signal?.throwIfAborted();
    response = await send({ ...params, timeoutMs: 30000 });
  }
  if (!response.ok) {
    const error = apiResultError(response);
    error.diagnostic = summarizeApiResponse(response, path, method);
    const step = history ? 'Consulta del historial de votos' : nominees ? 'Consulta de candidaturas' : draw ? 'Sorteo del canal 7' :
      path.endsWith('/submit') ? 'Envío del voto' : 'Consulta de ' + path.split('/').pop();
    error.message = step + ' · ' + (response.reason === 'API_TIMEOUT' ? 'Creality no respondió a tiempo.' :
      error.diagnostic.serverMessage || error.message) + ' (' + (error.diagnostic.responseCode ?? response.reason) + ')';
    throw error;
  }
  return response.result;
}

// A single scheduled run can produce two independent ballots and a draw.
// Only use observations from this execution, never a cached success after an API error.
export function shineEvents(action, state, trace, prizes, diagnostic) {
  const events = [];
  const last = trace.initial ? state.last : null;
  const progress = last?.open ? { date: last.date, groups: last.groups, tickets: last.tickets,
    pendingDraw: !!state.pendingDraw, drawRejected: !!state.drawRejected } : undefined;
  const add = (step, status, message, extra = {}) => events.push({
    status, message, details: { execution: {channel:'api', label:'API'}, action:step, trigger:action,
      progress, ...extra, ...((status === 'error' || extra.ballot?.awaitingHistory) && diagnostic ? { diagnostic } : {}) }
  });
  const voting = ['models', 'creators', 'run'].includes(action);
  if (voting) {
    for (const [i, step] of ['creators', 'models'].entries()) {
      if (action === 'run' ? !(state.settings || shineDefaults)[step] : action !== step) continue;
      const group = progress?.groups[i];
      if (action === 'run' && group?.total === 0) continue;
      const ballot = trace[step];
      const complete = group?.total > 0 && group.used === group.total;
      const issue = state.error && !trace.lottery && (!trace.initial || trace.active === step);
      const status = issue ? (ballot?.awaitingHistory ? 'pending' : 'error') : complete ? (ballot?.confirmed ? 'success' : 'skipped')
        : ballot?.pending ? 'pending' : 'failed';
      const text = group ? 'Votos confirmados ' + group.used + '/' + group.total : 'Sin recuento confirmado';
      const reason = issue ? state.error + (ballot?.awaitingHistory ? ' Pulsa Consultar para verificar el último voto.' : '') : !state.last?.open ? state.last?.message : !ballot ? 'No se llegó a ejecutar esta categoría.'
        : complete ? (ballot.confirmed ? 'Nuevos votos: ' + ballot.confirmed : 'Ya estaba completada.')
        : ballot.reasons.join(' · ') || 'Votación incompleta.';
      add(step, status, text + ' · ' + reason, { ballot: ballot || { attempted:0, confirmed:0 } });
    }
  }
  if (action === 'draw' || trace.draws || (voting && trace.lottery && (state.error || state.pendingDraw)) || prizes.length) {
    const status = state.error && (trace.lottery || action === 'draw') ? 'error'
      : state.pendingDraw ? 'pending' : prizes.length ? 'success' : 'skipped';
    const balance = progress?.tickets ?? 'sin confirmar';
    const message = [status === 'error' ? state.error : '', ...prizes,
      status === 'pending' ? 'Sorteo pendiente de confirmación.' : '',
      'Boletos disponibles: ' + balance].filter(Boolean).join(' · ');
    add('draw', status, message, { prizes, attempts: trace.draws || 0 });
  }
  if ((!voting && action !== 'draw') || !events.length) {
    const summary = progress?.groups.map((g,i) => (i ? 'Modelos ' : 'Creadores ') + g.used + '/' + g.total).join(' · ');
    add(action, state.error ? 'error' : 'success', state.error || summary || state.last?.message || 'Consulta completada.');
  }
  return events;
}

export async function manageShine(action, signal = AbortSignal.timeout(120000), input = {}) {
  const config = await readConfig();
  const userId = String(config.crealityProfile?.userId || '');
  const view = state => summary(state, config.timezone);
  if (action === 'status') return view(await readShine(userId));
  requireData(userId, 'Confirma tu cuenta de Creality antes de consultar la campaña.');
  requireData(!busy, 'Made to Shine está actualizando los datos.');
  busy = true;
  try {
    const state = await readShine(userId);
    state.settings ||= { ...shineDefaults };
    const save = data => saveShine(userId, data);
    if (action === 'disable' || action === 'settings') {
      if (action === 'disable') state.enabled = false;
      else state.settings = shineSettings(input.settings);
      planShine(state, config.timezone);
      await save(state);
      return view(state);
    }
    if (['models', 'creators', 'draw'].includes(action)) {
      requireData(input.date && state.last?.open && input.date === state.last.date,
        'Pulsa Consultar para comprobar la ronda antes de ejecutar.');
    }
    if (input.userId && input.userId !== userId) return view(state);
    if (action === 'sync' && !shineCheckDue(state, config.timezone)) return view(state);
    if (action === 'run' && !planShine(state, config.timezone)) return view(state);
    requireData(!config.migrationReview?.required && config.automationHealth?.state !== 'paused',
      'Revisa la pausa de automatizaciones antes de continuar.');
    const startedAt = new Date().toISOString();
    if (action === 'sync') {
      const key = checkKey(config.timezone);
      state.checkAttempts = state.checkAttemptKey === key ? state.checkAttempts + 1 : 1;
      state.checkAttemptKey = key;
      state.checkAttemptAt = Date.now();
    }
    const request = (method, path, body) => requestShine(method, path, body, { signal, expectedUserId: userId });
    let diagnostic;
    const trace = {};
    const before = state.prizes?.length || 0;
    const priorDate = state.date;
    const executing = actions.includes(action);
    if (action === 'run') {
      const date = day(Date.now());
      state.attempts = state.attemptDay === date ? state.attempts + 1 : 1;
      state.attemptDay = date;
    }
    try {
      await verifyShineSession(userId, signal);
      if (action === 'prizes') return await shinePrizes(request, state.lotteryId);
      state.last = await processShine(state, action, { request, save, expectedDate: input.date, trace, recheck: input.recheck === true });
      state.checkedAt = Date.now();
      state.checkedKey = checkKey(config.timezone, state.checkedAt);
      state.error = '';
    } catch (error) {
      if (action === 'prizes') throw error;
      state.error = error.code === 'SESSION_CHANGED'
        ? 'La sesión cambió durante la operación. Pulsa Consultar para comprobar el progreso.' : error.message;
      if (error.diagnostic) diagnostic = summarizeApiResponse({diagnostic: error.diagnostic, reason: error.code});

    }
    if (executing) state.lastRun = startedAt;
    if (action === 'run') state.lastScheduledRun = startedAt;
    const retry = action === 'run' && !state.pendingDraw && !state.drawRejected && (!!state.error || !state.last?.open);
    if (action === 'run' && !retry) state.doneDay = state.attemptDay;
    planShine(state, config.timezone, Date.now(), retry);
    const prizes = (state.prizes || []).slice(priorDate === state.date ? before : 0);
    if (prizes.length) state.lastPrize = prizes.at(-1);
    await save(state);
    if (executing || state.error || action === 'sync') {
      const source = action === 'run' ? 'schedule' : action === 'sync' ? 'sync' : 'manual';
      const finishedAt = new Date().toISOString();
      for (const event of shineEvents(action, state, trace, prizes, diagnostic)) {
        await appendRun({ taskId: 'madeToShine', source, startedAt, finishedAt, screenshots: [], ...event });
      }
      if (executing && config.telegram?.enabled) {
        const text = shineNotification(state, action, config.telegram, prizes);
        if (text) await sendTelegram(config, text).catch(error => console.error('[telegram]', error.message));
      }
    }
    return action === 'draw' ? { ...view(state), drawResult: { prizes, attempts: trace.draws || 0 } } : view(state);
  } finally { busy = false; }
}

function requireData(condition, message = 'Respuesta incompleta de Made to Shine. Vuelve a consultar el estado.') {
  if (!condition) throw new Error(message);
}

export function votingProgress(awards, votes) {
  requireData(Array.isArray(awards) && Array.isArray(votes?.list));
  const entries = awards.filter(a => a.openVote === true);
  requireData(entries.length && new Set(entries.map(a => a.id)).size === entries.length);
  return entries.map(award => {
    const type = award.awardType;
    const limit = award.votesPerSubmit;
    requireData(validId(award.id) && ((type === 1 && limit === 2) || (type === 2 && limit === 3)));
    const rows = votes.list.filter(row => row.awardId === award.id);
    const ids = rows.length ? rows[0].nominationIds : [];
    requireData(rows.length <= 1 && Array.isArray(ids) && ids.every(validId)
      && new Set(ids).size === ids.length && ids.length <= limit);
    return { id: award.id, name: String(award.name), type, limit, ids };
  });
}

function firstSelection(row, list) {
  const choices = [...row.ids];
  const available = new Set();
  for (const item of list) {
    if (item?.awardId !== row.id || !validId(item.id) || choices.includes(item.id)) continue;
    if (item.votedByMe === true) return [];
    if (item.votedByMe === false) available.add(item.id);
  }
  const pool = [...available];
  if (pool.length + choices.length < row.limit) return [];
  while (choices.length < row.limit) {
    const [id] = pool.splice(randomInt(pool.length), 1);
    choices.push(id);
  }
  return choices;
}

async function shineLottery(get) {
  const activity = await get(lottery + 'getBoostLottery', { lotteryType: 7 });
  requireData(activity?.id && Number(activity.lotteryType) === 7 && Number(activity.annualGala) === year,
    'No se pudo verificar el sorteo de Made to Shine del canal 7.');
  return activity;
}

async function shinePrizes(request, knownId) {
  const get = (path, params) => request('GET', path, params);
  const id = knownId || (await shineLottery(get)).id;
  const list = await get(lottery + 'myPrize', { id });
  requireData(Array.isArray(list), 'No se pudo leer el historial de premios.');
  const tagged = list.some(item => item.lotteryId != null);
  const prizes = list.filter(item => !tagged || String(item.lotteryId) === String(id))
    .map(item => ({ name: String(item.awardName || 'Premio'), time: item.createTime || null }));
  return { id, prizes };
}

export async function processShine(state, action, { request, save, now = Date.now, expectedDate, trace = {}, recheck = false }) {
  const start = now();
  const get = (path, params) => request('GET', path, params);
  const post = (path, body) => request('POST', path, body);
  const info = await get(gala + 'info', { year });
  requireData(info.year === year && Number.isFinite(info.serverTime));
  const date = day(info.serverTime);
  const voting = info.stages?.find(stage => stage.stageCode === 3);
  const end = voting?.endAt ?? (info.currentStageCode === 3 ? info.currentStageEndAt : null);
  if (Number.isFinite(end) && end > 1e12) state.votingEnd = end;
  state.ended = info.currentStageCode > 3 || voting?.finished === true
    || info.serverTime >= (state.votingEnd ?? publishedEnd);
  const isOpen = info.voteOpen === true && info.currentStageCode === 3
    && info.serverTime >= info.currentStageStartAt && info.serverTime < info.currentStageEndAt;
  if (!isOpen || state.ended) {
    if (state.ended) state.enabled = false;
    return { open: false, date, message: 'Creality tiene cerrada la votación de 2026.' };
  }
  const checkTime = () => {
    const time = info.serverTime + now() - start;
    requireData(day(time + 30000) === date && time + 30000 < info.currentStageEndAt,
      'La ronda está a punto de terminar. Se comprobará la siguiente antes de continuar.');
  };
  const awards = await get(gala + 'awards', { year });
  const readVotes = async () => votingProgress(awards, await post(gala + 'vote/myTodayVotes', {}));
  let rows = await readVotes();
  if (state.date !== date) {
    state.date = date;
    state.sent = {};
    state.prizes = [];
    state.pendingDraw = null;
    state.drawRejected = false;
  }
  const notices = [];
  const settings = state.settings || shineDefaults;
  state.choices ||= {};
  state.names ||= {};
  const scheduled = action === 'run' && state.enabled;
  const manual = ['creators', 'models'].includes(action);
  if (manual || action === 'draw') requireData(!expectedDate || expectedDate === date,
    'Ha cambiado la ronda. Pulsa Consultar antes de continuar.');
  if (scheduled && state.attemptDay) requireData(state.attemptDay === date, 'Ha cambiado la ronda.');
  let tickets = null;
  const snapshot = () => ({
    open: true, date, tickets, pendingDraw: !!state.pendingDraw, prizes: [...state.prizes],
    notices: [...new Set(notices)],
    groups: [1, 2].map(type => {
      const items = rows.filter(row => row.type === type);
      return { used: items.reduce((sum, item) => sum + item.ids.length, 0),
        total: items.reduce((sum, item) => sum + item.limit, 0) };
    }),
    selections: rows.map(row => ({ type: row.type, award: row.name,
      names: (state.choices[row.id] || []).map(id => state.names[id] || 'Sin nombre · ' + id.slice(-6)) })),
    saved: Object.values(state.choices).flat().length
  });
  const checkpoint = async () => {
    state.last = snapshot();
    await save(state);
  };
  state.last = snapshot();
  trace.initial = true;
  for (const original of rows) {
    const row = rows.find(item => item.id === original.id);
    const type = row.type === 1 ? 'creators' : 'models';
    const vote = scheduled ? settings[type] : action === type;
    if (vote) {
      trace.active = type;
      trace[type] ||= { attempted: 0, confirmed: 0, pending: 0, reasons: [] };
    }
    const warn = text => {
      const message = row.name + ' · ' + text;
      notices.push(text);
      trace[type].reasons.push(message);
    };
    const saved = state.choices[row.id] || [];

    if (['enable', 'import'].includes(action) && row.ids.length) {
      state.choices[row.id] = [...new Set([...row.ids, ...saved])].slice(0, row.limit);
    }
    if (vote && row.ids.length === row.limit) {
      state.choices[row.id] = [...row.ids];
      continue;
    }
    if (!vote && !(action === 'choices' && saved.length)) continue;
    const nominees = await post(gala + 'vote/nominees', { year, awardId: row.id });
    const list = row.type === 1 ? nominees.creatorList : nominees.modelList;
    requireData(nominees.award?.id === row.id && Array.isArray(list));
    const find = id => list.find(item => item?.id === id && item.awardId === row.id);
    const remember = ids => {
      for (const id of ids) {
        const item = find(id);
        const name = row.type === 1 ? item?.creatorInfo?.nickName || item?.nickName : item?.modelName;
        if (name) state.names[id] = String(name).slice(0, 160);
      }
    };
    if (!vote) { remember(saved); continue; }
    const unresolved = saved.filter(id => state.sent[id] && !row.ids.includes(id));
    const conflict = list.some(item => item?.votedByMe === true && !row.ids.includes(item.id));
    if (conflict) {
      trace[type].pending++;
      warn('Creality marca un voto que no figura en el historial. No se repite.');
      continue;
    }
    if (unresolved.length) {
      const retryable = manual && recheck && unresolved.every(id => find(id)?.votedByMe === false &&
        (state.sent[id] === true || now() - state.sent[id] >= 60000));
      if (!retryable) {
        trace[type].pending++;
        warn('Envío anterior sin confirmar. Consulta la ronda antes de reintentar.');
        continue;
      }
      checkTime();
      rows = await readVotes();
      const verified = rows.find(item => item.id === row.id);
      if (!verified || verified.ids.length !== row.ids.length || verified.ids.some(id => !row.ids.includes(id))) {
        trace[type].pending++;
        warn('El recuento cambió durante la comprobación. Actualiza la ronda.');
        continue;
      }
      // Keep the guard until each individual retry is actually sent.
    }
    const prior = settings.repeat ? saved.filter(id => !row.ids.includes(id)) : [];
    const available = prior.filter(id => find(id)?.votedByMe === false);
    const missing = prior.length - available.length;
    const choices = [...row.ids, ...available].slice(0, row.limit);
    const vacancies = row.limit - choices.length;
    const retired = Math.min(vacancies, missing);
    const limit = choices.length + (settings.replace ? retired : 0) + (settings.fill ? vacancies - retired : 0);
    if (limit > choices.length) {
      const selected = firstSelection({ ...row, ids: choices, limit }, list);
      if (selected.length) choices.splice(0, choices.length, ...selected);
      else warn('No hay suficientes candidaturas verificadas.');
    }
    if (missing && !settings.replace) warn('Hay candidaturas no disponibles.');
    // Never forget prior choices just because automatic completion was turned off.
    if (!choices.length) continue;
    state.choices[row.id] = [...new Set([...choices, ...saved])].slice(0, row.limit);
    remember(choices);
    await save(state);
    for (const id of choices) {
      const current = rows.find(item => item.id === row.id);
      if (current.ids.includes(id) || current.ids.length >= row.limit) continue;
      if ((state.sent[id] && !unresolved.includes(id)) || find(id)?.votedByMe !== false) continue;
      checkTime();
      state.sent[id] = now();
      await save(state);
      trace[type].attempted++;
      await post(gala + 'vote/submit', { year, awardId: row.id, nominationIds: [id] });
      trace[type].awaitingHistory = true;
      rows = await readVotes();
      if (rows.find(item => item.id === row.id)?.ids.includes(id)) {
        trace[type].awaitingHistory = false;
        trace[type].confirmed++;
      } else {
        trace[type].pending++;
      }
      await checkpoint();
      requireData(rows.find(item => item.id === row.id).ids.includes(id),
        'Voto enviado sin confirmar. Se comprobará después sin repetirlo.');
    }
  }
  await checkpoint();
  const earned = state.last.groups.some((group, i) => (scheduled || action === (i ? 'models' : 'creators')) &&
    group.total > 0 && group.used === group.total);
  trace.lottery = true;
  const activity = await shineLottery(get);
  state.lotteryId = activity.id;
  const balance = async () => {
    const count = (await get(lottery + 'getMyLotteryTimes', { lotteryId: activity.id })).myLotteryTimes;
    requireData(/^[0-2]$/.test(String(count)), 'Saldo de boletos sin confirmar.');
    return Number(count);
  };
  tickets = await balance();
  if (action === 'enable') {
    checkTime();
    state.enabled = true;
  }
  // 1.0.86 stored the balance before the draw, even when Creality explicitly rejected it.
  if (state.pendingDraw && state.error === 'No se pudo confirmar lottery (API_ERROR).') {
    state.pendingDraw.rejected = true;
  }
  if (state.pendingDraw && tickets < state.pendingDraw.before) {
    state.prizes.push('Boleto consumido · premio sin confirmar');
    state.pendingDraw = null;
  } else if (state.pendingDraw?.rejected && tickets === state.pendingDraw.before) {
    state.pendingDraw = null;
    state.drawRejected = true;
  }
  if (action === 'draw' && !state.pendingDraw) state.drawRejected = false;
  await checkpoint();
  const automatic = (scheduled || manual) && settings.autoDraw && earned && !state.drawRejected;
  if ((action === 'draw' || automatic) && !state.pendingDraw) {
    // Prize history can span more than one allocation. Only spend the verified
    // opening balance and require a one-ticket decrease after every draw.
    const openingBalance = tickets;
    for (let used = 0; used < openingBalance && tickets > 0; used++) {
      checkTime();
      state.pendingDraw = { before: tickets };
      await checkpoint();
      let draw;
      try {
        trace.draws = (trace.draws || 0) + 1;
        draw = await get(lottery + 'lottery', { id: activity.id });
      } catch (error) {
        state.pendingDraw.rejected = error.code === 'API_ERROR';
        tickets = null;
        await checkpoint();
        if (state.pendingDraw.rejected) {
          const remaining = await balance().catch(() => null);
          tickets = remaining;
          if (remaining === state.pendingDraw.before) {
            state.drawRejected = true;
            state.pendingDraw = null;
            error.message += ' Saldo sin cambios. Pulsa Consultar antes de sortear manualmente.';
          } else if (remaining !== null && remaining < state.pendingDraw.before) {
            state.prizes.push('Boleto consumido · premio sin confirmar');
            state.pendingDraw = null;
          }
          await checkpoint();
        }
        throw error;
      }
      const prize = parseApiLotteryPrize(draw, activity.lotteryAwards || []);
      tickets = null;
      await checkpoint();
      tickets = await balance();
      await checkpoint();
      requireData(prize && tickets === state.pendingDraw.before - 1, 'Sorteo pendiente de confirmación. Se volverá a consultar el saldo.');
      state.prizes.push(prize);
      state.pendingDraw = null;
      await checkpoint();
    }
  }
  if (state.pendingDraw) notices.push('Sorteo pendiente de confirmación. No se repetirá el envío.');
  if (state.drawRejected && tickets > 0) notices.push('Sorteo automático en pausa para esta ronda. Puedes usar «Sortear ahora».');
  return snapshot();
}
