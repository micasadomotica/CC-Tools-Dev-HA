// Manual check of the print profiles of designs downloaded before the "Perfil" column
// existed. Creality answers plain server requests with a Cloudflare challenge, so each
// model page is opened in the signed-in automation browser and its Nuxt payload is read
// (which also brings the user's own rating in `selfScore`).
import { withAutomationBrowser } from './browserManager.js';
import { navigateToCrealityPage } from './crealityNavigation.js';
import { canonicalModelUrl } from './modelIdentity.js';
import { readModelPrintProfiles } from './modelPrintProfiles.js';
import { readDesigns, updateDesignPrintProfiles } from './storage.js';

export const PRINT_PROFILE_CHECK_BATCH = 20;
const PAGE_SETTLE_MS = 2500;

export function designsNeedingProfileCheck(designs = []) {
  return designs.filter((design) => design.indexedOnly !== true
    && canonicalModelUrl(design.url)
    && !Array.isArray(design.printProfiles));
}

export async function checkDesignPrintProfiles(options = {}) {
  const limit = Math.max(1, Math.min(100, Number(options.limit) || PRINT_PROFILE_CHECK_BATCH));
  const targets = designsNeedingProfileCheck(await readDesigns()).slice(0, limit);
  const summary = { checked: 0, withProfile: 0, failed: 0, pending: 0 };
  if (targets.length) {
    await withAutomationBrowser({ diagnosticSource: 'designPrintProfiles' }, async (context) => {
      const page = context.pages()[0] || await context.newPage();
      for (const design of targets) {
        try {
          await navigateToCrealityPage(page, canonicalModelUrl(design.url));
          await page.waitForTimeout(PAGE_SETTLE_MS);
          const profiles = await readModelPrintProfiles(page);
          if (!Array.isArray(profiles)) {
            summary.failed += 1;
            continue;
          }
          await updateDesignPrintProfiles(design.id, profiles);
          summary.checked += 1;
          if (profiles.length) summary.withProfile += 1;
        } catch (error) {
          // A browser-level failure (login, challenge, closed browser) stops the batch.
          if (['LOGIN_REQUIRED', 'SECURITY_CHALLENGE', 'BROWSER_BUSY'].includes(error?.code)) throw error;
          summary.failed += 1;
        }
      }
    });
  }
  summary.pending = designsNeedingProfileCheck(await readDesigns()).length;
  return summary;
}
