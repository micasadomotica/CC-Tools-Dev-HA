// Comments for «Valorar perfil impresión» ratings (tasks.rateMake.ratingComments):
// plain texts, no images or comment library. Each rating takes the least used
// comment, so they rotate, and its usage counter goes up once the rating is accepted.
// Without comments the rating is sent with stars only.
const MAX_COMMENTS = 100;
const MAX_LENGTH = 1000;

export function normalizeRatingComments(values = [], previous = []) {
  const counts = new Map((Array.isArray(previous) ? previous : []).map((item) => [String(item?.id || ''), Number(item?.usageCount) || 0]));
  const seen = new Set();
  return (Array.isArray(values) ? values : [])
    .map((value) => {
      const id = String(value?.id || '').trim().slice(0, 80);
      return {
        id,
        text: String(value?.text || '').trim().slice(0, MAX_LENGTH),
        // The stored counter wins over the one sent by the page.
        usageCount: Math.max(0, Math.floor(Number(counts.has(id) ? counts.get(id) : value?.usageCount) || 0))
      };
    })
    .filter((item) => item.id && item.text && !seen.has(item.id) && seen.add(item.id))
    .slice(0, MAX_COMMENTS);
}

export function pickRatingComment(comments = []) {
  const list = normalizeRatingComments(comments);
  if (!list.length) return null;
  return list.reduce((best, item) => (item.usageCount < best.usageCount ? item : best), list[0]);
}

export function countRatingCommentUse(comments = [], commentId = '') {
  return normalizeRatingComments(comments).map((item) => (item.id === commentId ? { ...item, usageCount: item.usageCount + 1 } : item));
}

export function ratingScoreValue(value) {
  const score = Math.floor(Number(value));
  return Number.isFinite(score) && score >= 1 && score <= 5 ? score : 5;
}
