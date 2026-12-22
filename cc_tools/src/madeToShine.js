import { randomInt } from 'node:crypto';
import { apiReadGet, apiReadPost } from './apiRead.js';
import { parseApiLotteryPrize } from './apiLottery.js';
import { apiAccountMatches } from './apiDesignCommon.js';
import { tryApiSession } from './apiSessionBridge.js';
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
    lastRun: state.lastRun, settings: state.settings || shineDefaults, timezone, lastPrize: state.lastPrize };
}

export async function shineDue(config) {
  const id = config.crealityProfile?.userId;
  if (!id || !config.setup?.assistantCompleted || busy) return false;
  busy = true;
  try {
    const state = await readShine(id);
    if (!state.enabled) return false;
    const previous = state.next;
    const due = planShine(state, config.timezone);
    if (previous !== state.next) await saveShine(id, state);
    return due;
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
    if (action === 'run' && !planShine(state, config.timezone)) return view(state);
    requireData(!config.migrationReview?.required && config.automationHealth?.state !== 'paused',
      'Revisa la pausa de automatizaciones antes de continuar.');
    const startedAt = new Date().toISOString();
    const options = { signal, expectedUserId: userId, annualGala: true };
    const request = async (method, path, body) => {
      const call = method === 'POST' ? apiReadPost : apiReadGet;
      const response = await call(path, body, options);
      requireData(response.ok, 'No se pudo confirmar ' + path.split('/').pop() + ' (' + response.reason + ').');
      return response.result;
    };
    const before = state.prizes?.length || 0;
    const priorDate = state.date;
    const executing = actions.includes(action);
    if (action === 'run') {
      const date = day(Date.now());
      state.attempts = state.attemptDay === date ? state.attempts + 1 : 1;
      state.attemptDay = date;
    }
    try {
      const verified = apiSessionUserId() === userId && await apiAccountMatches(userId,
        (path, body) => apiReadPost(path, body, { signal, expectedUserId: userId }));
      const restored = !verified && !apiSessionUserId()
        ? await tryApiSession({ expectedUserId: userId, requireAutoLogin: true, signal }) : null;
      requireData(verified || (restored?.authenticated && apiSessionUserId() === userId),
        'Abre el inicio de sesión de Creality y confirma la cuenta para habilitar la API.');
      if (action === 'prizes') return await shinePrizes(request, state.lotteryId);
      state.last = await processShine(state, action, { request, save, expectedDate: input.date });
      state.error = '';
    } catch (error) {
      if (action === 'prizes') throw error;
      state.error = error.message;
    }
    if (executing) state.lastRun = startedAt;
    const retry = action === 'run' && (!!state.error || !state.last?.open);
    if (action === 'run' && !retry) state.doneDay = state.attemptDay;
    planShine(state, config.timezone, Date.now(), retry);
    const prizes = (state.prizes || []).slice(priorDate === state.date ? before : 0);
    if (prizes.length) state.lastPrize = prizes.at(-1);
    await save(state);
    if (executing) {
      const last = state.last;
      await appendRun({ taskId: 'madeToShine', source: action === 'run' ? 'schedule' : 'manual',
        startedAt, finishedAt: new Date().toISOString(), status: state.error ? 'error' : 'success', screenshots: [],
        message: state.error || last.message || [
          'Votos ' + last.groups.map(group => group.used + '/' + group.total).join(' · '),
          'Boletos disponibles ' + last.tickets, ...prizes, ...last.notices
        ].join(' · '), details: { execution: { channel: 'api', label: 'API' }, action } });
      if (config.telegram?.enabled) {
        const text = shineNotification(state, action, config.telegram, prizes);
        if (text) await sendTelegram(config, text).catch(error => console.error('[telegram]', error.message));
      }
    }
    return view(state);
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

export async function processShine(state, action, { request, save, now = Date.now, expectedDate }) {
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
  for (const original of rows) {
    const row = rows.find(item => item.id === original.id);
    const type = row.type === 1 ? 'creators' : 'models';
    const vote = scheduled ? settings[type] : action === type;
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
    if (saved.some(id => state.sent[id] && !row.ids.includes(id)) ||
        list.some(item => item?.votedByMe === true && !row.ids.includes(item.id))) {
      notices.push(row.name + ' · Voto pendiente de confirmar.');
      continue;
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
      else notices.push(row.name + ' · No hay suficientes candidaturas verificadas.');
    }
    if (missing && !settings.replace) notices.push(row.name + ' · Hay candidaturas no disponibles.');
    // Never forget prior choices just because automatic completion was turned off.
    if (!choices.length) continue;
    state.choices[row.id] = [...new Set([...choices, ...saved])].slice(0, row.limit);
    remember(choices);
    await save(state);
    for (const id of choices) {
      const current = rows.find(item => item.id === row.id);
      if (current.ids.includes(id) || current.ids.length >= row.limit) continue;
      if (state.sent[id] || find(id)?.votedByMe !== false) continue;
      checkTime();
      state.sent[id] = true;
      await save(state);
      await post(gala + 'vote/submit', { year, awardId: row.id, nominationIds: [id] });
      rows = await readVotes();
      requireData(rows.find(item => item.id === row.id).ids.includes(id),
        'Voto enviado sin confirmar. Se comprobará después sin repetirlo.');
    }
  }
  const groups = [1, 2].map(type => {
    const items = rows.filter(row => row.type === type);
    return { used: items.reduce((sum, item) => sum + item.ids.length, 0),
      total: items.reduce((sum, item) => sum + item.limit, 0) };
  });
  const earned = groups.filter(group => group.total > 0 && group.used === group.total).length;
  const activity = await shineLottery(get);
  state.lotteryId = activity.id;
  const balance = async () => {
    const count = (await get(lottery + 'getMyLotteryTimes', { lotteryId: activity.id })).myLotteryTimes;
    requireData(/^[0-2]$/.test(String(count)), 'Saldo de boletos sin confirmar.');
    return Number(count);
  };
  let tickets = await balance();
  if (action === 'enable') {
    checkTime();
    state.enabled = true;
  }
  if (state.pendingDraw && tickets < state.pendingDraw.before) {
    state.prizes.push('Boleto consumido · premio sin confirmar');
    state.pendingDraw = null;
    await save(state);
  }
  if ((action === 'draw' || ((scheduled || manual) && settings.autoDraw && earned)) && !state.pendingDraw) {
    while (tickets > 0 && state.prizes.length < 2) {
      checkTime();
      state.pendingDraw = { before: tickets };
      await save(state);
      const draw = await get(lottery + 'lottery', { id: activity.id });
      const prize = parseApiLotteryPrize(draw, activity.lotteryAwards || []);
      const remaining = await balance();
      requireData(prize && remaining === tickets - 1, 'Sorteo pendiente de confirmación. Se volverá a consultar el saldo.');
      state.prizes.push(prize);
      state.pendingDraw = null;
      tickets = remaining;
      await save(state);
    }
  }
  if (state.pendingDraw) notices.push('Sorteo pendiente de confirmación.');
  return { open: true, date, groups, tickets, pendingDraw: !!state.pendingDraw, prizes: state.prizes, notices: [...new Set(notices)],
    selections: rows.map(row => ({ type: row.type, award: row.name,
      names: (state.choices[row.id] || []).map(id => state.names[id] || 'Sin nombre · ' + id.slice(-6)) })),
    saved: Object.values(state.choices).flat().length };
}
