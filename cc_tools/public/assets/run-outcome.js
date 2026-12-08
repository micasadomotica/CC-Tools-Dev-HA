export function runOutcome(run) {
  const details = run.details || {};
  const rawChannel = details.execution?.channel;
  const channel = ['api', 'browser', 'mixed'].includes(rawChannel) ? rawChannel : 'unknown';
  const items = key => Array.isArray(details[key]) ? details[key] : [];
  const downloaded = items('downloaded');
  const acted = items('acted');
  const actionField = { modelLikes: 'likeActionState', modelCollections: 'collectionActionState' }[run.taskId];
  const applied = actionField && details.actionAttempt?.[actionField] === 'applied_uncredited';
  const published = details.publicationConfirmed || (run.taskId === 'comments' && details.commentUsage?.increment > 0);
  const confirmed = published || applied || items('commented').length || acted.length || downloaded.length ||
    items('attemptedDownloads').some(item => item?.downloadVerified === true) ||
    items('uploaded').length || details.boostConsumed === true || details.project?.status === 'created' || details.printId || details.printRecord?.completed ||
    details.orderNumber || details.checkin?.status === 'completed_now';
  let executed = 'unconfirmed';
  if (details.checkin?.status === 'already_done') executed = 'already_done';
  else if (confirmed) executed = 'yes';
  else if (run.status === 'skipped' || details.emptyLibrary || (run.taskId === 'rewardSync' && details.commentGoal)) executed = 'no';

  const statuses = [details.rewardVerification?.status];
  if (run.taskId === 'modelDownloads') {
    // A batch can include earlier credited downloads before the last attempt.
    for (const item of [...downloaded, ...items('attemptedDownloads')]) {
      statuses.push(item?.rewardVerification?.status || item?.rewardStatus);
    }
  } else if (!details.rewardVerification?.status) {
    // A saved design's generic rewardStatus belongs to its download.
    if (run.taskId === 'comments' && details.pointsAwarded > 0) statuses.push('credited');
    const rewardField = { modelLikes: 'likeRewardStatus', modelCollections: 'collectionRewardStatus' }[run.taskId];
    if (rewardField) for (const item of acted) statuses.push(item?.[rewardField]);
  }
  let points = 'unverified';
  if (statuses.includes('credited')) points = 'yes';
  else if (statuses.includes('pending') && details.rewardPending !== false) points = 'pending';
  else if (statuses.includes('not_credited') && !(run.taskId === 'comments' && confirmed)) points = 'no';

  return { channel, executed, points };
}
