// Print profiles («Configuración de impresión») of a published Creality Cloud model.
//
// The model-detail page is server-rendered with Nuxt, and its payload carries the
// model's print profiles under `window.__NUXT__.data["3mf-list_<modelGroupId>"].list`.
// Each item is one published print profile: `id` is the profileId used in
// `model-detail/...?profileId=<id>`, `secondName` is the summary shown on the page
// and on the printer card ("0.2mm layer, 2 walls, 15% infill"), `score` is the average
// rating from everybody and `supportMachineInternalNames` lists the printers it can be
// printed on (the HA Ender-3 V3 reports internal name F001). `selfScore` is NOT the
// viewer's rating (it is filled for anonymous visitors too), so the user's own ratings
// are read from the public reviews feed `/api/cxy/comment/modelFeedList`, where each
// rating carries the reviewer's `userId`, the rated profile `id3mf` and `avgScore`.
// Only prints launched from one of these profiles can be rated for Creality's
// "Add Make" task, once per profile.

export const MODEL_FEED_PATH = '/api/cxy/comment/modelFeedList';
const FEED_PAGE_SIZE = 20;
const FEED_MAX_PAGES = 5;

export function parseModelPrintProfiles(nuxtData) {
  return parseModelPrintProfilePayload(nuxtData)?.profiles ?? null;
}

export function parseModelPrintProfilePayload(nuxtData) {
  if (!nuxtData || typeof nuxtData !== 'object') return null;
  const key = Object.keys(nuxtData).find((name) => name.startsWith('3mf-list_'));
  if (!key) return null;
  const list = Array.isArray(nuxtData[key]?.list) ? nuxtData[key].list : [];
  return {
    modelGroupId: key.slice('3mf-list_'.length),
    profiles: list.map(normalizeModelPrintProfile).filter((profile) => profile.id)
  };
}

export function normalizeModelPrintProfile(item = {}) {
  return {
    id: String(item.id || '').trim(),
    summary: String(item.secondName || '').trim(),
    printerName: String(item.printerName || '').trim(),
    printerInternalName: String(item.pInternalName || '').trim(),
    supportInternalNames: parseStringList(item.supportMachineInternalNames),
    canPrint: item.isCanPrint !== false,
    plateCount: finiteNumber(item.plateCount),
    score: finiteNumber(item.score),
    myScore: 0
  };
}

// Sets `myScore` on each profile from the reviews written by `userId`.
export function applyOwnRatings(profiles = [], feedItems = [], userId = '') {
  const owner = String(userId || '').trim();
  const scores = new Map();
  if (owner) {
    for (const item of feedItems) {
      const comment = item?.comment || item || {};
      const score = finiteNumber(comment.avgScore);
      if (String(comment.userId || '') !== owner || !comment.id3mf || score <= 0) continue;
      scores.set(String(comment.id3mf), Math.max(score, scores.get(String(comment.id3mf)) || 0));
    }
  }
  return profiles.map((profile) => ({ ...profile, myScore: scores.get(profile.id) || 0 }));
}

export async function readModelPrintProfiles(page, options = {}) {
  const payload = await page.evaluate(() => {
    const data = window.__NUXT__?.data;
    if (!data || typeof data !== 'object') return null;
    const key = Object.keys(data).find((name) => name.startsWith('3mf-list_'));
    return key ? { [key]: data[key] } : {};
  });
  const parsed = parseModelPrintProfilePayload(payload);
  if (!parsed) return null;
  if (!parsed.profiles.length || !options.userId) return parsed.profiles;
  const feed = await readModelFeed(page, parsed.modelGroupId).catch(() => null);
  return feed ? applyOwnRatings(parsed.profiles, feed, options.userId) : parsed.profiles;
}

async function readModelFeed(page, modelGroupId) {
  return page.evaluate(async ({ path, modelGroupId, pageSize, maxPages }) => {
    const items = [];
    for (let pageNumber = 1; pageNumber <= maxPages; pageNumber += 1) {
      const response = await fetch(path, {
        method: 'POST',
        credentials: 'include',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ page: pageNumber, pageSize, modelGroupId })
      });
      const json = await response.json();
      if (json?.code !== 0) throw new Error(json?.msg || 'MODEL_FEED_FAILED');
      const list = Array.isArray(json.result?.list) ? json.result.list : [];
      items.push(...list.map((item) => ({
        comment: {
          userId: item?.comment?.userId,
          id3mf: item?.comment?.id3mf,
          avgScore: item?.comment?.avgScore
        }
      })));
      if (list.length < pageSize) break;
    }
    return items;
  }, { path: MODEL_FEED_PATH, modelGroupId, pageSize: FEED_PAGE_SIZE, maxPages: FEED_MAX_PAGES });
}

// True when the profile can be printed on a printer with this internal name
// (deviceType.internalName of the printer, e.g. F001 for the Ender-3 V3).
export function profileSupportsPrinter(profile = {}, internalName = '') {
  const target = String(internalName || '').trim();
  if (!target || profile.canPrint === false) return false;
  if (profile.printerInternalName === target) return true;
  return Array.isArray(profile.supportInternalNames) && profile.supportInternalNames.includes(target);
}

export function profileSupportsAnyPrinter(profile = {}, internalNames = []) {
  return internalNames.some((name) => profileSupportsPrinter(profile, name));
}

// Rated by anybody (it has an average score) / rated by the user.
export function profileIsRated(profile = {}, ratedProfileIds = []) {
  return Number(profile.score) > 0 || profileRatedByMe(profile, ratedProfileIds);
}

export function profileRatedByMe(profile = {}, ratedProfileIds = []) {
  return Number(profile.myScore) > 0 || ratedProfileIds.includes(profile.id);
}

// Star of the "Perfil" column: fill = how many profiles are rated (by anybody),
// mine = at least one profile rated by the user (shown in green).
// fill: unknown (never checked) · none (no print profile) · empty · half · full
export function designPrintProfileStar(design = {}) {
  if (!Array.isArray(design.printProfiles)) return { fill: 'unknown', mine: false };
  const profiles = design.printProfiles;
  if (!profiles.length) return { fill: 'none', mine: false };
  const rated = Array.isArray(design.ratedProfileIds) ? design.ratedProfileIds : [];
  const ratedCount = profiles.filter((profile) => profileIsRated(profile, rated)).length;
  const fill = ratedCount === 0 ? 'empty' : ratedCount < profiles.length ? 'half' : 'full';
  return { fill, mine: profiles.some((profile) => profileRatedByMe(profile, rated)) };
}

function parseStringList(value) {
  let list = value;
  if (typeof value === 'string') {
    try {
      list = JSON.parse(value);
    } catch {
      return [];
    }
  }
  return Array.isArray(list) ? list.map((item) => String(item || '').trim()).filter(Boolean) : [];
}

function finiteNumber(value) {
  const number = Number(value);
  return Number.isFinite(number) ? number : 0;
}
