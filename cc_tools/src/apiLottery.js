import { apiReadPost, apiReadGet } from './apiRead.js';
import { readConfig } from './storage.js';
import { apiAccountMatches } from './apiDesignCommon.js';
import { pendingDesignIntent, reserveDesignIntent, completeDesignIntent } from './apiDesignIntents.js';

export function parseApiLotteryPrize(result, awards = []) {
  if (Number(result?.lotteryStatus) === 2) return 'Sin premio';
  if (Number(result?.lotteryStatus) !== 1) return null;
  const win = result.winLottery || {};
  const award = awards.find(item => String(item.id) === String(win.awardId));
  return String(win.awardName || award?.awardName || '').trim() || 'Premio no identificado';
}

export async function runApiLottery(activeChannel = 6, { userId, post = apiReadPost, get = apiReadGet, signal,
  pending = pendingDesignIntent, reserve = reserveDesignIntent, complete = completeDesignIntent } = {}) {
  userId ||= String((await readConfig()).crealityProfile?.userId || '');
  const lane = `lottery:${activeChannel}`;
  const failure = (prizes = [], extra = {}) => ({ success: false, status: 'draw_failed', channel: 'api', prizes,
    reason: 'Sorteo sin confirmar. No se consumirá otro boleto ni se repetirá mediante Chromium.', ...extra });
  if (await pending(userId, lane)) return failure();
  const request = (path, body = {}) => post(path, body, { signal, expectedUserId: userId });
  if (!await apiAccountMatches(userId, request)) return null;
  const region = await request('/api/rest/lottery/eshop/dtc/getIntegratedUserSite', {});
  const site = region.result?.otherSite?.site || region.result?.dtcSite?.site;
  if (!region.ok || !site) return null;
  const activity = await get('/api/rest/lottery/tLottery/getBoostLottery', { lotteryType: activeChannel, site }, { signal, expectedUserId: userId });
  const id = activity.result?.id;
  if (!activity.ok || !id) return null;
  const count = await get('/api/rest/lottery/tLottery/getMyLotteryTimes', { lotteryId: id }, { signal, expectedUserId: userId });
  const raw = count.result?.myLotteryTimes, tickets = Number(raw);
  if (!count.ok || raw == null || !Number.isInteger(tickets) || tickets < 0) return null;
  const prizes = [], prizeResults = [];
  if (!tickets) return { success: true, status: 'no_tickets', tickets: 0, prizes, channel: 'api' };
  for (let attempt = 0; attempt < Math.min(tickets, 10); attempt++) {
    signal?.throwIfAborted();
    const intent = await reserve(userId, lane, id);
    if (!intent) return failure(prizes, { tickets, prizeResults });
    try {
      // This GET consumes a ticket. It is intentionally reserved like a POST.
      const response = await get('/api/rest/lottery/tLottery/lottery', { id }, { signal, expectedUserId: userId });
      const prize = response.ok ? parseApiLotteryPrize(response.result, activity.result.lotteryAwards || []) : null;
      if (!prize) return failure(prizes, { tickets, prizeResults });
      prizes.push(prize);
      prizeResults.push({ status: response.result.lotteryStatus, awardId: response.result.winLottery?.awardId,
        prizeType: response.result.winLottery?.prizeType, awardName: response.result.winLottery?.awardName });
      await complete(intent);
      if (prize === 'Premio no identificado') return { ...failure(prizes, { tickets, prizeResults }), status: 'partial' };
    } catch (error) { return failure(prizes, { tickets, prizeResults, ...(error.diagnostic ? { diagnostic: error.diagnostic } : {}) }); }
  }
  return { success: true, status: tickets > 10 ? 'partial' : 'completed', tickets,
    remainingTickets: Math.max(0, tickets - 10), prizes, prizeResults, channel: 'api' };
}
