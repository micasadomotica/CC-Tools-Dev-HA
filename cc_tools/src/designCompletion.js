// A downloaded design is "completed" when every column of the designs table is green:
// like, collection, comment, at least one boost and its print profile. For the profile:
// - a design without print profiles counts as completed (nothing to rate);
// - a design never checked does not (it may have a profile to rate);
// - otherwise the user must have rated it, and no Ender-3 V3 compatible profile may be
//   left unrated by the user, so profiles still useful for «Valorar perfil impresión»
//   are never thrown away.
// Completed designs are removed from the list and excluded, so discovery does not
// download them again.
import { profileRatedByMe, profileSupportsPrinter } from './modelPrintProfiles.js';

export function designProfileCompleted(design = {}) {
  if (!Array.isArray(design.printProfiles)) return false;
  const profiles = design.printProfiles;
  if (!profiles.length) return true;
  const rated = Array.isArray(design.ratedProfileIds) ? design.ratedProfileIds : [];
  if (!profiles.some((profile) => profileRatedByMe(profile, rated))) return false;
  return !profiles.some((profile) => profileSupportsPrinter(profile) && !profileRatedByMe(profile, rated));
}

export function designIsCompleted(design = {}) {
  return design.indexedOnly !== true
    && design.likeCompleted === true
    && design.collectionCompleted === true
    && design.commentCompleted === true
    && Number(design.boostCount) > 0
    && designProfileCompleted(design);
}
