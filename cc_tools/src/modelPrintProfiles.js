// Print profiles («Configuración de impresión») of a published Creality Cloud model.
//
// The model-detail page is server-rendered with Nuxt, and its payload carries the
// model's print profiles under `window.__NUXT__.data["3mf-list_<modelGroupId>"].list`.
// Each item is one published print profile: `id` is the profileId used in
// `model-detail/...?profileId=<id>`, `secondName` is the summary shown on the page
// and on the printer card ("0.2mm layer, 2 walls, 15% infill"), and
// `supportMachineInternalNames` lists the printers it can be printed on (the
// HA Ender-3 V3 reports internal name F001). Only prints launched from one of these
// profiles can be rated for Creality's "Add Make" task, once per profile.

export const ENDER3_V3_INTERNAL_NAME = 'F001';

export function parseModelPrintProfiles(nuxtData) {
  if (!nuxtData || typeof nuxtData !== 'object') return null;
  const key = Object.keys(nuxtData).find((name) => name.startsWith('3mf-list_'));
  if (!key) return null;
  const list = Array.isArray(nuxtData[key]?.list) ? nuxtData[key].list : [];
  return list.map(normalizeModelPrintProfile).filter((profile) => profile.id);
}

export function normalizeModelPrintProfile(item = {}) {
  return {
    id: String(item.id || '').trim(),
    summary: String(item.secondName || '').trim(),
    printerName: String(item.printerName || '').trim(),
    printerInternalName: String(item.pInternalName || '').trim(),
    supportInternalNames: parseStringList(item.supportMachineInternalNames),
    canPrint: item.isCanPrint !== false,
    score: finiteNumber(item.score),
    selfScore: finiteNumber(item.selfScore)
  };
}

export async function readModelPrintProfiles(page) {
  const payload = await page.evaluate(() => {
    const data = window.__NUXT__?.data;
    if (!data || typeof data !== 'object') return null;
    const key = Object.keys(data).find((name) => name.startsWith('3mf-list_'));
    return key ? { [key]: data[key] } : {};
  });
  return parseModelPrintProfiles(payload);
}

export function profileSupportsPrinter(profile = {}, internalName = ENDER3_V3_INTERNAL_NAME) {
  const target = String(internalName || '').trim();
  if (!target || profile.canPrint === false) return false;
  if (profile.printerInternalName === target) return true;
  return Array.isArray(profile.supportInternalNames) && profile.supportInternalNames.includes(target);
}

export function profileIsRated(profile = {}, ratedProfileIds = []) {
  return Number(profile.selfScore) > 0 || ratedProfileIds.includes(profile.id);
}

// unknown: never checked · none: no print profile · available: has profiles, none rated · rated: at least one rated
export function designPrintProfileState(design = {}) {
  if (!Array.isArray(design.printProfiles)) return 'unknown';
  if (!design.printProfiles.length) return 'none';
  const rated = Array.isArray(design.ratedProfileIds) ? design.ratedProfileIds : [];
  return design.printProfiles.some((profile) => profileIsRated(profile, rated)) ? 'rated' : 'available';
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
