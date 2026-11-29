// Printer used by «Valorar perfil impresión». It is one of the gen2 printers saved in
// «Mis impresoras» («Realizar una impresión»), chosen in the module settings
// (tasks.rateMake.printerProfileId). With a single gen2 printer it is picked
// automatically. A print profile fits that printer when the printer's internal name
// (deviceType.internalName, e.g. F001 for the Ender-3 V3) is in the profile's
// supported printers, which Creality already limits to printers where it fits.
import { isCxyGen2Printer } from '../public/assets/finish-print-printers.js';
import { normalizeFinishPrintProfiles } from './finishPrintProfiles.js';

export function gen2PrinterProfiles(config = {}) {
  return normalizeFinishPrintProfiles(config.tasks?.finishPrint || {})
    .filter((profile) => isCxyGen2Printer(profile) && String(profile.printerInterName || '').trim());
}

// The chosen gen2 printer, the only one when there is just one, or null.
export function rateProfilePrinter(config = {}) {
  const printers = gen2PrinterProfiles(config);
  const chosenId = String(config.tasks?.rateMake?.printerProfileId || '').trim();
  const chosen = printers.find((profile) => profile.id === chosenId);
  if (chosen) return chosen;
  return printers.length === 1 ? printers[0] : null;
}

// Internal names the print profiles are matched against. Empty when no gen2 printer
// is available: then nothing counts as compatible and designs with print profiles are
// kept.
export function rateProfileInternalNames(config = {}) {
  const printer = rateProfilePrinter(config);
  return printer ? [String(printer.printerInterName).trim()] : [];
}
