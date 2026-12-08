// A downloaded design is "completed" when every column of the designs table is green:
// like, collection, comment and at least one boost. While rating is available:
// - a design without print profiles counts as completed (nothing to rate);
// - a design never checked does not (it may have a profile to rate);
// - with no gen2 printer configured for «Valorar perfil impresión» (empty
//   `internalNames`), a design with print profiles is kept: its profiles could be
//   printed once a printer is added;
// - otherwise the user must have rated one, and no profile that fits the chosen
//   printer may be left unrated by the user, so profiles still useful for
//   «Valorar perfil impresión» are never thrown away.
// Completed designs are removed from the list and excluded, so discovery does not
// download them again.
import { RATE_PROFILE_ENABLED } from './retiredFeatures.js';
import { profileRatedByMe, profileSupportsAnyPrinter } from './modelPrintProfiles.js';
import { rateProfileInternalNames } from './rateProfilePrinter.js';

export function designCleanupSettings(config = {}) {
  return { enabled: config.designCleanup?.enabled !== false, scope: config.designCleanup?.scope === 'others' ? 'others' : 'all' };
}

export function designCleanupPredicate(config = {}) {
  const settings = designCleanupSettings(config);
  const internalNames = RATE_PROFILE_ENABLED ? rateProfileInternalNames(config) : [];
  const favorites = new Set((config.crealityFavorites || []).map(profile => String(profile.userId || '').trim()).filter(Boolean));
  return design => settings.enabled
    && (settings.scope === 'all' || !favorites.has(String(design.ownerUserId || design.favoriteProfileId || '').trim()))
    && designIsCompleted(design, internalNames);
}

// Serialize settings changes with automatic cleanup so a completed disable is
// never followed by deletion using an earlier configuration snapshot.
let cleanupQueue = Promise.resolve();
export function withDesignCleanupLock(action) {
  const result = cleanupQueue.then(action);
  cleanupQueue = result.catch(() => {});
  return result;
}

export function designProfileCompleted(design = {}, internalNames = []) {
  if (!Array.isArray(design.printProfiles)) return false;
  const profiles = design.printProfiles;
  if (!profiles.length) return true;
  if (!internalNames.length) return false;
  const rated = Array.isArray(design.ratedProfileIds) ? design.ratedProfileIds : [];
  if (!profiles.some((profile) => profileRatedByMe(profile, rated))) return false;
  return !profiles.some((profile) => profileSupportsAnyPrinter(profile, internalNames)
    && !profileRatedByMe(profile, rated));
}

export function designIsCompleted(design = {}, internalNames = []) {
  return design.indexedOnly !== true
    && design.likeCompleted === true
    && design.collectionCompleted === true
    && design.commentCompleted === true
    && Number(design.boostCount) > 0
    && (!RATE_PROFILE_ENABLED || designProfileCompleted(design, internalNames));
}
