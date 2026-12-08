import { progressDay, REWARD_TITLES } from './dailyProgress.js';

// Keep a separate streak for the whole comments module and each individual reward.
export function updateTaskCatalog(config, records, now = new Date()) {
  const userId = String(config.crealityProfile?.userId || '');
  if (!userId || !records) return;
  const previous = config.dailyProgress?.catalog;
  const day = progressDay(config.timezone, now);
  const yesterday = new Date(day + 'T12:00:00Z');
  yesterday.setUTCDate(yesterday.getUTCDate() - 1);
  const priorDay = yesterday.toISOString().slice(0,10);
  const kinds = Object.keys(REWARD_TITLES).filter(id => id !== 'rateMake' && !id.startsWith('comment'));
  const entries = {};
  for (const id of [...kinds, 'commentImage', 'commentText', 'comments']) {
    const old = previous?.userId === userId ? previous.entries[id] : undefined;
    const limit = id === 'comments'
      ? (records.commentImage?.valid || 0) + (records.commentText?.valid || 0)
      : records[id]?.valid || 0;
    let missingDays = 0;
    if (!limit) {
      missingDays = 1;
      if (old?.missingDays && old.day === day) missingDays = old.missingDays;
      else if (old?.missingDays && (old.day === priorDay || old.missingDays >= 2)) missingDays = 2;
    }
    entries[id] = { day, limit, missingDays };
  }
  // A plan trimmed to the previous (smaller) quota cannot grow on its own.
  // Rebuild today's future slots using the existing planner and account progress.
  for (const [id, dateKey] of [['comments','commentPlanDate'], ['modelDownloads','downloadPlanDate'], ['finishPrint','printPlanDate']]) {
    const task = config.tasks?.[id];
    const old = previous?.userId === userId && previous.entries[id];
    const commentMixChanged = id === 'comments' && old && ['commentText','commentImage'].some(kind =>
      entries[kind].limit > (previous.entries[kind]?.limit || 0));
    if (!task || !old || !(entries[id].limit > old.limit || commentMixChanged)) continue;
    if (task[dateKey] === day) task[dateKey] = '';
    if (id === 'finishPrint') for (const profile of task.printerProfiles || []) {
      if (profile[dateKey] === day) profile[dateKey] = '';
    }
  }
  config.dailyProgress.catalog = { userId, entries, checkedAt: now.toISOString() };
}
