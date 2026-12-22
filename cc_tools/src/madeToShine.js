import { randomInt } from 'node:crypto';
import { apiReadGet, apiReadPost } from './apiRead.js';
import { parseApiLotteryPrize } from './apiLottery.js';
import { apiAccountMatches } from './apiDesignCommon.js';
import { tryApiSession } from './apiSessionBridge.js';
import { apiSessionUserId } from './apiSession.js';
import { readConfig, readShine, saveShine, appendRun } from './storage.js';

const year = 2026;
// Published end of stage 3, also available to accounts that never enabled the module.
const publishedEnd = Date.parse('2027-01-07T15:59:59.236Z');
const gala = '/api/rest/lottery/annualGala/';
const lottery = '/api/rest/lottery/tLottery/';
const day = time => new Date(time + 8 * 3600000).toISOString().slice(0, 10);
const validId = id => typeof id === 'string' && /^[a-f0-9]{24}$/i.test(id);
let busy = false;

export function shineEnded(state, now = Date.now()) {
  return state.ended === true || now >= (state.votingEnd ?? publishedEnd);
}

function summary(state) {
  const ended = shineEnded(state);
  const enabled = !!state.enabled && !ended;
  return { enabled, ended, last: state.last, error: state.error, next: enabled ? state.next : null };
}

export async function shineDue(config) {
  const id = config.crealityProfile?.userId;
  if (!id || !config.setup?.assistantCompleted) return false;
  const state = await readShine(id);
  return state.enabled && (!state.next || state.next <= Date.now());
}

export async function manageShine(action, signal = AbortSignal.timeout(120000)) {
  const config = await readConfig();
  const userId = String(config.crealityProfile?.userId || '');
  if (action === 'status') return summary(await readShine(userId));
  requireData(userId, 'Confirma tu cuenta de Creality antes de consultar la campaña.');
  requireData(!busy, 'Made to Shine está actualizando los datos.');
  busy = true;
  try {
    const state = await readShine(userId);
    const save = data => saveShine(userId, data);
    if (action === 'disable') {
      state.enabled = false;
      state.next = null;
      await save(state);
      return summary(state);
    }
    if (action === 'run' && !state.enabled) return summary(state);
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
    const previous = JSON.stringify(state.last);
    const priorError = state.error;
    try {
      const verified = apiSessionUserId() === userId && await apiAccountMatches(userId,
        (path, body) => apiReadPost(path, body, { signal, expectedUserId: userId }));
      const restored = !verified && !apiSessionUserId()
        ? await tryApiSession({ expectedUserId: userId, requireAutoLogin: true, signal }) : null;
      requireData(verified || (restored?.authenticated && apiSessionUserId() === userId),
        'Abre el inicio de sesión de Creality y confirma la cuenta para habilitar la API.');
      if (action === 'prizes') return await shinePrizes(request);
      state.last = await processShine(state, action, { request, save });
      state.error = '';
      if (state.enabled) state.next = Date.now() + (action === 'enable' ? 0 : 15 * 60000);
    } catch (error) {
      if (action === 'prizes') throw error;
      state.error = error.message;
      if (state.enabled) state.next = Date.now() + 15 * 60000;
    }
    await save(state);
    if (action === 'run' && (previous !== JSON.stringify(state.last) || priorError !== state.error)) {
      const last = state.last;
      await appendRun({ taskId: 'madeToShine', source: 'schedule', startedAt, finishedAt: new Date().toISOString(),
        status: state.error ? 'error' : 'success', screenshots: [],
        message: state.error || last.message || [
          'Votos ' + last.groups.map(group => group.used + '/' + group.total).join(' · '),
          'Boletos disponibles ' + last.tickets, ...last.prizes, ...last.notices
        ].join(' · '), details: { execution: { channel: 'api', label: 'API' }, campaign: last } });
    }
    return summary(state);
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

async function shinePrizes(request) {
  const get = (path, params) => request('GET', path, params);
  const { id } = await shineLottery(get);
  const list = await get(lottery + 'myPrize', { id });
  requireData(Array.isArray(list), 'No se pudo leer el historial de premios.');
  const tagged = list.some(item => item.lotteryId != null);
  const prizes = list.filter(item => !tagged || String(item.lotteryId) === String(id))
    .map(item => ({ name: String(item.awardName || 'Premio'), time: item.createTime || null }));
  return { id, prizes };
}

export async function processShine(state, action, { request, save, now = Date.now }) {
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
  if (action === 'run' && state.enabled) {
    for (const award of awards.filter(a => a.openVote === true)) {
      const row = rows.find(item => item.id === award.id);
      let saved = state.choices?.[row.id] || [];
      if (!saved.length && !state.autoSelect) continue;
      if (!saved.length && row.ids.length === row.limit) {
        state.choices[row.id] = [...row.ids];
        await save(state);
      }
      if (row.ids.length >= row.limit) continue;
      if (saved.length && row.ids.some(id => !saved.includes(id))) {
        notices.push(row.name + ' · Se respetan los votos manuales de hoy.');
        continue;
      }
      const nominees = await post(gala + 'vote/nominees', { year, awardId: row.id });
      const list = row.type === 1 ? nominees.creatorList : nominees.modelList;
      requireData(nominees.award?.id === row.id && Array.isArray(list));
      if (!saved.length) {
        saved = firstSelection(row, list);
        if (!saved.length) {
          notices.push(row.name + ' · No hay suficientes candidaturas verificadas. Se comprobará de nuevo.');
          continue;
        }
        // Persist the entire ballot before sending its first vote, even across restarts.
        checkTime();
        state.choices[row.id] = saved;
        await save(state);
      }
      for (const id of saved) {
        const current = rows.find(item => item.id === row.id);
        if (current.ids.includes(id) || current.ids.length >= current.limit) continue;
        const candidate = list.find(item => item?.id === id && item.awardId === row.id);
        if (!candidate || candidate.votedByMe !== false) {
          notices.push(row.name + ' · Candidatura no disponible o ya votada.');
          continue;
        }
        if (state.sent[id]) {
          notices.push(row.name + ' · Voto pendiente de confirmar.');
          continue;
        }
        checkTime();
        state.sent[id] = true;
        await save(state);
        await post(gala + 'vote/submit', { year, awardId: row.id, nominationIds: [id] });
        rows = await readVotes();
        requireData(rows.find(item => item.id === row.id).ids.includes(id),
          'Voto enviado sin confirmar. Se comprobará después sin repetirlo.');
      }
    }
  }
  const groups = [1, 2].map(type => {
    const items = rows.filter(row => row.type === type);
    return { used: items.reduce((sum, item) => sum + item.ids.length, 0),
      total: items.reduce((sum, item) => sum + item.limit, 0) };
  });
  const earned = groups.filter(group => group.total > 0 && group.used === group.total).length;
  const activity = await shineLottery(get);
  const balance = async () => {
    const count = (await get(lottery + 'getMyLotteryTimes', { lotteryId: activity.id })).myLotteryTimes;
    requireData(/^[0-2]$/.test(String(count)), 'Saldo de boletos sin confirmar.');
    return Number(count);
  };
  let tickets = await balance();
  if (action === 'enable') {
    checkTime();
    if (rows.some(row => row.ids.length)) {
      state.choices = Object.fromEntries(rows.filter(row => row.ids.length).map(row => [row.id, row.ids]));
      state.autoSelect = false;
    } else if (!Object.keys(state.choices || {}).length) {
      state.choices = {};
      state.autoSelect = true;
    }
    state.enabled = true;
  }
  if (state.pendingDraw && tickets < state.pendingDraw.before) {
    state.prizes.push('Boleto consumido · premio sin confirmar');
    state.pendingDraw = null;
    await save(state);
  }
  if (action === 'run' && state.enabled && earned && !state.pendingDraw) {
    while (tickets > 0 && state.prizes.length < earned) {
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
  return { open: true, date, groups, tickets, prizes: state.prizes, notices: [...new Set(notices)],
    autoSelect: !!state.autoSelect, saved: Object.values(state.choices || {}).flat().length };
}
