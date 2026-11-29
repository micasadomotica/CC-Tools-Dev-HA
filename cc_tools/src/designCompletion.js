// A downloaded design is "completed" when every column of the designs table is green:
// like, collection, comment, at least one boost and its print profile. For the profile:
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
import { profileRatedByMe, profileSupportsAnyPrinter } from './modelPrintProfiles.js';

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
    && designProfileCompleted(design, internalNames);
}
