import { normalizeGcodeFiles, normalizeGcodeRecords } from './finishPrintSelection.js';

// Temporary suspension: retain rating data and preferences for a future return.
export const RATE_PROFILE_ENABLED = false;

export function assertRateProfileEnabled() {
  if (!RATE_PROFILE_ENABLED) throw Object.assign(new Error('Valorar perfil impresión está temporalmente desactivado. Se conservan sus datos.'), {
    code: 'RATE_PROFILE_DISABLED'
  });
}

export function isProjectPrintFile(file) {
  return typeof file === 'string' ? /\.3mf$/i.test(file.trim())
    : String(file?.kind || '').toLowerCase() === '3mf' || /^3mf:/i.test(String(file?.id || ''))
      || /\.3mf$/i.test(String(file?.name || '').trim());
}

// Run before profile normalization, which deliberately discards unsupported files.
// Snapshots are kept in config.json and its backup, independently of active schedules.
export function suspendRetiredFeatures(config) {
  const rating = config.tasks?.rateMake;
  if (rating && !RATE_PROFILE_ENABLED) {
    config.retiredFeatures ||= {};
    config.retiredFeatures.rateMake ||= structuredClone(rating);
    rating.enabled = false;
    rating.nextRunAt = '';
  }
  const task = config.tasks?.finishPrint;
  if (!task) return config;
  const profiles = Array.isArray(task.printerProfiles) ? task.printerProfiles : [];
  const scopes = [task, ...profiles];
  const hasProjects = scopes.some(scope => [
    ...(scope.cloudFiles || []), ...(scope.cloudFileRecords || []), ...(scope.shuffleBag || [])
  ].some(isProjectPrintFile)) || isProjectPrintFile(task.pendingVerification?.file);
  if (hasProjects) {
    config.retiredFeatures ||= {};
    config.retiredFeatures.print3mf ||= structuredClone(task);
  }
  for (const scope of scopes) {
    const changed = [...(scope.cloudFiles || []), ...(scope.cloudFileRecords || []), ...(scope.shuffleBag || [])].some(isProjectPrintFile);
    if (!changed) continue;
    scope.cloudFileRecords = normalizeGcodeRecords(scope.cloudFileRecords);
    scope.cloudFiles = normalizeGcodeFiles(scope.cloudFiles);
    // Rebuild the remaining rotation rather than applying a 3MF cursor to G-code.
    scope.shuffleBag = [];
    scope.shuffleBagCursor = 0;
    if (!scope.cloudFiles.length) {
      scope.nextRunAt = '';
      scope.printPlan = [];
      scope.printPlanCursor = 0;
    }
  }
  if (hasProjects && !(profiles.length ? profiles : [task]).some(scope => normalizeGcodeFiles(scope.cloudFiles).length)) {
    task.enabled = false;
    task.nextRunAt = '';
  }
  // pendingVerification stays active: retiring a format must never release a job.
  return config;
}
