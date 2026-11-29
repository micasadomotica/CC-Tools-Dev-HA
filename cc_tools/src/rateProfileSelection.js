// Picks the next print profile for «Valorar perfil impresión» from the downloaded
// designs. A candidate profile fits the chosen gen2 printer, can be printed, has not
// been rated by the user and is not reserved (being printed) or skipped (a launch
// already failed). Order of preference:
//   1. profiles made for that printer (`printerInternalName` equals its code),
//   2. a single plate (`plateCount`; with several plates only plate 1 is printed),
//   3. designs by favorite authors,
//   4. the most recently downloaded designs.
import { canonicalModelUrl } from './modelIdentity.js';
import { profileRatedByMe, profileSupportsPrinter } from './modelPrintProfiles.js';

export function rateProfileCandidates(designs = [], options = {}) {
  const internalName = String(options.internalName || '').trim();
  if (!internalName) return [];
  const excluded = new Set([...(options.reservedProfileIds || []), ...(options.skippedProfileIds || [])]);
  const favoriteIds = new Set((options.favorites || []).map((profile) => String(profile?.userId || '').trim()).filter(Boolean));
  const candidates = [];
  for (const design of designs) {
    if (design.indexedOnly === true || !canonicalModelUrl(design.url) || !Array.isArray(design.printProfiles)) continue;
    const rated = Array.isArray(design.ratedProfileIds) ? design.ratedProfileIds : [];
    const authorId = String(design.ownerUserId || design.favoriteProfileId || '').trim();
    for (const profile of design.printProfiles) {
      if (!profile?.id || excluded.has(profile.id)) continue;
      if (!profileSupportsPrinter(profile, internalName) || profileRatedByMe(profile, rated)) continue;
      candidates.push({
        design,
        profile,
        madeForPrinter: profile.printerInternalName === internalName,
        singlePlate: Number(profile.plateCount) === 1,
        favoriteAuthor: Boolean(authorId && favoriteIds.has(authorId)),
        downloadedAt: Date.parse(design.downloadedAt || design.updatedAt || '') || 0
      });
    }
  }
  return candidates.sort((left, right) => Number(right.madeForPrinter) - Number(left.madeForPrinter)
    || Number(right.singlePlate) - Number(left.singlePlate)
    || Number(right.favoriteAuthor) - Number(left.favoriteAuthor)
    || right.downloadedAt - left.downloadedAt);
}

export function selectRateProfileCandidate(designs = [], options = {}) {
  return rateProfileCandidates(designs, options)[0] || null;
}

// model-detail URL that opens a design on a given print profile.
export function profileModelUrl(design = {}, profileId = '') {
  const url = new URL(canonicalModelUrl(design.url));
  url.searchParams.set('profileId', String(profileId));
  return url.toString();
}
