import { randomInt } from 'node:crypto';

// End of the published 2026 voting stage, overridden by the campaign API.
export const publishedEnd = Date.parse('2027-01-07T15:59:59.236Z');

export const shineDefaults = {
  windowStart: '08:00', windowEnd: '17:00', creators: true, models: true,
  repeat: true, fill: true, replace: true, autoDraw: true
};

export function shineSettings(input) {
  const valid = value => typeof value === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(value);
  if (!valid(input?.windowStart) || !valid(input.windowEnd) || input.windowStart === input.windowEnd)
    throw new Error('Elige horas de inicio y fin distintas.');
  const settings = {};
  for (const [key, value] of Object.entries(shineDefaults)) {
    if (typeof input[key] !== typeof value) throw new Error('Falta una preferencia de votación.');
    settings[key] = input[key];
  }
  return settings;
}

export const roundDay = time => new Date(time + 8 * 3600000).toISOString().slice(0, 10);
const minute = 60000;

// Intersect the configured local window with each UTC+8 round, including overnight windows.
export function planShine(state, timezone, now = Date.now(), retry = false) {
  const { windowStart, windowEnd } = state.settings || shineDefaults;
  const zone = timezone || 'Europe/Madrid';
  const key = [zone, windowStart, windowEnd].join('/');
  const until = state.votingEnd ?? publishedEnd;
  if (!state.enabled || state.ended || now >= until) {
    state.next = null;
    return false;
  }
  if (state.next && !retry && state.attemptDay === roundDay(state.next)
      && state.windowEndAt <= now) state.doneDay = state.attemptDay;
  if (!retry && state.planKey === key && state.next && state.next < until &&
      now < state.windowEndAt && roundDay(state.next) !== state.doneDay) return now >= state.next;

  state.planKey = key;
  if (retry && state.attempts <= 3 && now + 10 * minute < Math.min(state.windowEndAt, until)
      && roundDay(now + 10 * minute) === state.attemptDay) {
    state.next = now + 10 * minute;
    return false;
  }
  if (retry) state.doneDay = state.attemptDay;
  state.next = null;
  const local = new Intl.DateTimeFormat('en-GB', { timeZone: zone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
  let first = null;
  let t = Math.floor(now / minute) * minute;
  for (; t < Math.min(until, now + 3 * 86400000); t += minute) {
    const clock = local.format(t);
    const inside = windowStart < windowEnd ? clock >= windowStart && clock < windowEnd
      : clock >= windowStart || clock < windowEnd;
    const date = roundDay(t);
    if (first !== null && (!inside || date !== roundDay(first))) break;
    if (inside && first === null && date !== state.doneDay) first = t;
  }
  if (first !== null) {
    state.windowEndAt = Math.min(t, until);
    state.next = first + minute * randomInt(Math.max(1, (t - first) / minute));
  }
  return !!state.next && now >= state.next;
}
