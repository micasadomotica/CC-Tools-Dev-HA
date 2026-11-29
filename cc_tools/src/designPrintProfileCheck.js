// Manual check of the print profiles of downloaded designs («Comprobar perfiles»).
// Creality answers plain server requests with a Cloudflare challenge, so each model
// page is opened in the signed-in automation browser, its Nuxt payload is read and the
// public reviews feed tells which profiles the user has rated.
//
// Order: designs never checked first, then designs with print profiles that the user
// has not rated yet (oldest check first), since ratings change over time.
import { withAutomationBrowser } from './browserManager.js';
import { navigateToCrealityPage } from './crealityNavigation.js';
import { canonicalModelUrl } from './modelIdentity.js';
import { profileRatedByMe, readModelPrintProfiles } from './modelPrintProfiles.js';
import { readConfig, readDesigns, updateDesignPrintProfiles } from './storage.js';
import { splitFavoriteAuthorDesigns } from './designSearch.js';

export const PRINT_PROFILE_CHECK_BATCH = 20;
const PAGE_SETTLE_MS = 2500;

export function profileCheckDesigns(designs, favorites = [], scope = 'all') {
  if (scope === 'all') return designs;
  if (!['favorites', 'others'].includes(scope)) {
    throw Object.assign(new Error('Elige Autores favoritos, Resto de diseños o Todos.'), { code: 'INVALID_PROFILE_CHECK_SCOPE' });
  }
  const groups = splitFavoriteAuthorDesigns(designs, favorites);
  return scope === 'favorites' ? groups.favorite : groups.others;
}

function checkableDesign(design = {}) {
  return design.indexedOnly !== true && Boolean(canonicalModelUrl(design.url));
}

export function designsNeedingProfileCheck(designs = []) {
  return designs.filter((design) => checkableDesign(design) && !Array.isArray(design.printProfiles));
}

export function designsToRecheckRatings(designs = []) {
  return designs
    .filter((design) => checkableDesign(design)
      && Array.isArray(design.printProfiles)
      && design.printProfiles.length
      && !design.printProfiles.every((profile) => profileRatedByMe(profile, design.ratedProfileIds || [])))
    .sort((left, right) => (Date.parse(left.printProfilesCheckedAt || '') || 0)
      - (Date.parse(right.printProfilesCheckedAt || '') || 0));
}

export function selectProfileCheckTargets(designs = [], limit = PRINT_PROFILE_CHECK_BATCH) {
  return [...designsNeedingProfileCheck(designs), ...designsToRecheckRatings(designs)].slice(0, limit);
}

export async function checkDesignPrintProfiles(options = {}) {
  const limit = Math.max(1, Math.min(100, Number(options.limit) || PRINT_PROFILE_CHECK_BATCH));
  const config = await readConfig();
  const scoped = designs => profileCheckDesigns(designs, config.crealityFavorites, options.scope);
  const targets = selectProfileCheckTargets(scoped(await readDesigns()), limit);
  const summary = { checked: 0, withProfile: 0, ratedByMe: 0, failed: 0, pending: 0 };
  if (targets.length) {
    await withAutomationBrowser({ diagnosticSource: 'designPrintProfiles' }, async (context, sessionCheck) => {
      const userId = String(sessionCheck?.userId || config.crealityProfile?.userId || '').trim();
      const page = context.pages()[0] || await context.newPage();
      for (const design of targets) {
        try {
          await navigateToCrealityPage(page, canonicalModelUrl(design.url));
          await page.waitForTimeout(PAGE_SETTLE_MS);
          const profiles = await readModelPrintProfiles(page, { userId });
          if (!Array.isArray(profiles)) {
            summary.failed += 1;
            continue;
          }
          await updateDesignPrintProfiles(design.id, profiles);
          summary.checked += 1;
          if (profiles.length) summary.withProfile += 1;
          if (profiles.some((profile) => profileRatedByMe(profile, design.ratedProfileIds || []))) summary.ratedByMe += 1;
        } catch (error) {
          // A browser-level failure (login, challenge, closed browser) stops the batch.
          if (['LOGIN_REQUIRED', 'SECURITY_CHALLENGE', 'BROWSER_BUSY'].includes(error?.code)) throw error;
          summary.failed += 1;
        }
      }
    });
  }
  summary.pending = designsNeedingProfileCheck(scoped(await readDesigns())).length;
  return summary;
}
