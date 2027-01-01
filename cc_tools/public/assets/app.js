import { resolvePrinter } from './printerIdentity.js';
import { runOutcome } from './run-outcome.js';
import { commentImageType, pairCommentFiles } from './comment-import.js';
import { appUrl, remoteBrowserUrl } from './webPaths.js';
import { isCxyGen2Printer, refreshProfilesFromPrinters } from './finish-print-printers.js';
let designCleanupSaving = false;
const designSelection = { active: false, selected: new Set(), busy: false, error: '' };

const state = {
  config: null,
  scheduler: { running: false, runningTask: '' },
  nextExecutions: {},
  runtimePaths: {},
  dailyCounters: {},
  dailyLimits: {},
  healthMetrics: {},
  latestRuns: [],
  logs: {
    page: 1,
    pageSize: 20,
    total: 0,
    totalPages: 1,
    items: []
  },
  activeView: 'home',
  activeSettingsTab: 'session',
  designs: {
    page: 1,
    totalPages: 1,
    total: 0,
    items: [],
    query: '',
    sort: { key: 'date', direction: 'desc' },
    filters: emptyDesignFilters()
  },
  finishPrintDiscovery: {
    printers: [],
    files: []
  },
  finishPrintPrinterPicker: '',
  finishPrintDraftProfiles: [],
  finishPrintStatuses: [],
  finishPrintStatusSelections: {},
  finishPrintStatusFiles: { files: [], loading: false, error: '' },
  favoriteProfilesRefreshRunning: false,
  favoriteFollowing: { running: false },
  commentDrafts: [],
  commentEditingId: '',
  schedule: {
    items: [],
    status: 'all',
    taskId: 'all'
  },
  pointsHistory: {
    unit: 'days',
    offset: 0,
    selectedKey: ''
  },
  modelCategories: {
    available: [],
    selected: []
  },
  shopCatalog: [],
  shopRegions: [{ code: 'ES', name: 'España', area: 'Europe', imageUrl: '' }],
  shopRegionsLoaded: false,
  shopCatalogLoading: false,
  shopOrdersLoading: false,
  shopGoalInitialized: false,
  selectedShopProductId: '',
  selectedShopRegion: ''
};

let profileRefreshAttempted = false;
let setupAccountRefreshPromise = null;
let favoriteRefreshPollTimer = null;
let favoriteRefreshPollCount = 0;
let favoriteFollowingPollTimer = null;
const DEFAULT_FAVORITE_USER_ID = '7963944884';

const $ = (selector) => document.querySelector(selector);
const $$ = (selector) => Array.from(document.querySelectorAll(selector));

const fields = {
  lastRun: $('#last-run'),
  nextRun: $('#next-run'),
  crealityEnabled: $('#creality-enabled'),
  windowStart: $('#window-start'),
  windowEnd: $('#window-end'),
  sessionTimezone: $('#session-timezone'),
  sessionAutoLogin: $('#session-auto-login'),
  crealityDailyBadge: $('#creality-daily-badge'),
  finishPrintLastRun: $('#finish-print-last-run'),
  finishPrintNextRun: $('#finish-print-next-run'),
  finishPrintEnabled: $('#finish-print-enabled'),
  finishPrintDailyBadge: $('#finish-print-daily-badge'),
  finishPrintConfigModal: $('#finish-print-config-modal'),
  finishPrintRequirements: $('#finish-print-requirements'),
  finishPrintSetup: $('#finish-print-setup'),
  finishPrinterStatusList: $('#finish-printer-status-list'),
  printerErrorModal: $('#printer-error-modal'),
  printerErrorName: $('#printer-error-name'),
  printerErrorMessage: $('#printer-error-message'),
  printerErrorGuidance: $('#printer-error-guidance'),
  printerErrorState: $('#printer-error-state'),
  printerErrorGcode: $('#printer-error-gcode'),
  printerErrorObserved: $('#printer-error-observed'),
  printerErrorDetails: $('#printer-error-details'),
  finishPrinterSelect: $('#finish-printer-select'),
  finishFilesList: $('#finish-files-list'),
  finishPrintWindowStart: $('#finish-print-window-start'),
  finishPrintWindowEnd: $('#finish-print-window-end'),
  finishPrintDailyLimit: $('#finish-print-daily-limit'),
  finishPrintMinInterval: $('#finish-print-min-interval'),
  modelsLastRun: $('#models-last-run'),
  modelsNextRun: $('#models-next-run'),
  modelsEnabled: $('#models-enabled'),
  modelsDailyBadge: $('#models-daily-badge'),
  modelsWindowStart: $('#models-window-start'),
  modelsWindowEnd: $('#models-window-end'),
  modelsDailyLimit: $('#models-daily-limit'),
  modelsMinInterval: $('#models-min-interval'),
  modelsDownloadsPath: $('#models-downloads-path'),
  modelsCleanupHours: $('#models-cleanup-hours'),
  modelsPrioritizeFavorites: $('#models-prioritize-favorites'),
  modelsCategoryPicker: $('#models-category-picker'),
  modelsCategorySummary: $('#models-category-summary'),
  modelsCategoryOptions: $('#models-category-options'),
  commentsLastRun: $('#comments-last-run'),
  commentsNextRun: $('#comments-next-run'),
  commentsEnabled: $('#comments-enabled'),
  commentsDailyBadge: $('#comments-daily-badge'),
  commentsConfigModal: $('#comments-config-modal'),
  commentsWindowStart: $('#comments-window-start'),
  commentsWindowEnd: $('#comments-window-end'),
  commentsPrioritizeFavorites: $('#comments-prioritize-favorites'),
  commentsImageLimit: $('#comments-image-limit'),
  commentsTextLimit: $('#comments-text-limit'),
  commentsMinInterval: $('#comments-min-interval'),
  commentsMaxUses: $('#comments-max-uses'),
  importCommentsFiles: $('#import-comments-files'),
  commentText: $('#comment-text'),
  commentImage: $('#comment-image'),
  commentImageName: $('#comment-image-name'),
  commentComposer: $('#comment-composer'),
  commentsList: $('#comments-list'),
  boostsLastRun: $('#boosts-last-run'),
  boostsNextRun: $('#boosts-next-run'),
  boostsEnabled: $('#boosts-enabled'),
  uploadsDailyBadge: $('#uploads-daily-badge'),
  boostsDailyBadge: $('#boosts-daily-badge'),
  boostsConfigModal: $('#boosts-config-modal'),
  boostsWindowStart: $('#boosts-window-start'),
  boostsWindowEnd: $('#boosts-window-end'),
  boostsFavoritesOnly: $('#boosts-favorites-only'),
  likesLastRun: $('#likes-last-run'),
  likesNextRun: $('#likes-next-run'),
  likesEnabled: $('#likes-enabled'),
  likesDailyBadge: $('#likes-daily-badge'),
  likesWindowStart: $('#likes-window-start'),
  likesWindowEnd: $('#likes-window-end'),
  likesPrioritizeFavorites: $('#likes-prioritize-favorites'),
  makeNowLastRun: $('#makenow-last-run'),
  makeNowNextRun: $('#makenow-next-run'),
  makeNowEnabled: $('#makenow-enabled'),
  makeNowDailyBadge: $('#makenow-daily-badge'),
  makeNowWindowStart: $('#makenow-window-start'),
  makeNowWindowEnd: $('#makenow-window-end'),
  makeNowConfigModal: $('#makenow-config-modal'),
  rateMakeLastRun: $('#ratemake-last-run'),
  rateMakeNextRun: $('#ratemake-next-run'),
  rateMakeDailyBadge: $('#ratemake-daily-badge'),
  rateMakeWindowStart: $('#ratemake-window-start'),
  rateMakeWindowEnd: $('#ratemake-window-end'),
  rateMakeConfigModal: $('#ratemake-config-modal'),
  rateMakeEnabled: $('#ratemake-enabled'),
  rateMakeScore: $('#ratemake-score'),
  rateMakeCommentsList: $('#ratemake-comments-list'),
  rateMakeCommentText: $('#ratemake-comment-text'),
  rateMakePrinter: $('#ratemake-printer'),
  rateMakePrinterWarning: $('#ratemake-printer-warning'),
  rateMakeCardWarning: $('#ratemake-card-warning'),
  notifyMakeNow: $('#notify-makenow'),
  notifyMakeNowError: $('#notify-makenow-error'),
  notifyRateMake: $('#notify-ratemake'),
  notifyRateMakeError: $('#notify-ratemake-error'),
  notifyRateMakeWarning: $('#notify-ratemake-warning'),
  notifyDesignCompleted: $('#notify-design-completed'),
  collectionsLastRun: $('#collections-last-run'),
  collectionsNextRun: $('#collections-next-run'),
  collectionsEnabled: $('#collections-enabled'),
  collectionsDailyBadge: $('#collections-daily-badge'),
  collectionsWindowStart: $('#collections-window-start'),
  collectionsWindowEnd: $('#collections-window-end'),
  telegramEnabled: $('#telegram-enabled'),
  telegramToken: $('#telegram-token'),
  telegramChat: $('#telegram-chat'),
  notifyAllSuccess: $('#notify-all-success'),
  notifyAllError: $('#notify-all-error'),
  notifySuccess: $('#notify-success'),
  notifyError: $('#notify-error'),
  notifyDesignDownload: $('#notify-design-download'),
  notifyDesignError: $('#notify-design-error'),
  notifyModelLike: $('#notify-model-like'),
  notifyModelCollection: $('#notify-model-collection'),
  notifyModelCollectionError: $('#notify-model-collection-error'),
  notifyUploadDesign: $('#notify-upload-design'),
  notifyUploadDesignError: $('#notify-upload-design-error'),
  notifyModelLikeError: $('#notify-model-like-error'),
  notifyFinishPrint: $('#notify-finish-print'),
  notifyFinishPrintError: $('#notify-finish-print-error'),
  notifyComment: $('#notify-comment'),
  notifyCommentError: $('#notify-comment-error'),
  notifyCommentLimit: $('#notify-comment-limit'),
  notifyCommentScheduleDisabled: $('#notify-comment-schedule-disabled'),
  notifyMakeNowToolFull: $('#notify-makenow-tool-full'),
  notifyModelBoost: $('#notify-model-boost'),
  notifyModelBoostError: $('#notify-model-boost-error'),
  notifyShopRedemption: $('#notify-shop-redemption'),
  notifyShopRedemptionError: $('#notify-shop-redemption-error'),
  notifyShopOrderShipped: $('#notify-shop-order-shipped'),
  runs: $('#runs'),
  healthSummary: $('#health-summary'),
  logsPage: $('#logs-page'),
  logsPrev: $('#logs-prev'),
  logsNext: $('#logs-next'),
  downloadVisibleLogs: $('#download-visible-logs'),
  pointsCounter: $('#points-counter'),
  pointsTotal: $('#points-total'),
  pointsToday: $('#points-today'),
  pointsHistoryModal: $('#points-history-modal'),
  pointsHistoryChart: $('#points-history-chart'),
  refreshPointsHistoryFull: $('#refresh-points-history-full'),
  pointsSummaryPeriod: $('#points-summary-period'),
  pointsTaskSummary: $('#points-task-summary'),
  pointsGoalProgress: $('#points-goal-progress'),
  pointsShopProduct: $('#points-shop-product'),
  pointsShopRegionPicker: $('#points-shop-region-picker'),
  pointsShopRegionTrigger: $('#points-shop-region-trigger'),
  pointsShopRegionValue: $('#points-shop-region-value'),
  pointsShopRegionMenu: $('#points-shop-region-menu'),
  pointsShopProductPreview: $('#points-shop-product-preview'),
  pointsShopGoalStatus: $('#points-shop-goal-status'),
  pointsShopOrdersList: $('#points-shop-orders-list'),
  refreshShopOrders: $('#refresh-shop-orders'),
  programPointsShopGoal: $('#program-points-shop-goal'),
  favoriteProfileUrl: $('#favorite-profile-url'),
  favoriteProfilesList: $('#favorite-profiles-list'),
  designsTableBody: $('#designs-table-body'),
  designsFavoriteBody: $('#designs-favorite-body'),
  designsPage: $('#designs-page'),
  designsSearch: $('#designs-search'),
  designsFilterPanel: $('#designs-filter-panel'),
  designsFilterFrom: $('#designs-filter-from'),
  designsFilterTo: $('#designs-filter-to'),
  designsFilterLike: $('#designs-filter-like'),
  designsFilterCollection: $('#designs-filter-collection'),
  designsFilterComment: $('#designs-filter-comment'),
  designsFilterBoost: $('#designs-filter-boost'),
  designsFilterProfile: $('#designs-filter-profile'),
  designsFilterFavoriteAuthor: $('#designs-filter-favorite-author'),
  toolConfigModal: $('#tool-config-modal'),
  modelsConfigModal: $('#models-config-modal'),
  scheduleModal: $('#schedule-modal'),
  scheduleStatusFilter: $('#schedule-status-filter'),
  scheduleTaskFilter: $('#schedule-task-filter'),
  scheduleList: $('#schedule-list'),
  likesConfigModal: $('#likes-config-modal'),
  collectionsConfigModal: $('#collections-config-modal'),
  runProgressModal: $('#run-progress-modal'),
  wizardModal: $('#wizard-modal')
};

fields.crealityUserAvatar = $('#creality-user-avatar');
fields.crealityUserAvatarImage = $('#creality-user-avatar-image');
fields.crealityUserAvatarFallback = $('#creality-user-avatar-fallback');
fields.crealitySessionIndicator = $('#creality-session-indicator');
fields.crealityUserMenu = $('#creality-user-menu');
fields.crealityProfileLink = $('#creality-profile-link');
fields.crealityUserAvatarImage.addEventListener('error', () => {
  fields.crealityUserAvatarImage.hidden = true;
  fields.crealityUserAvatarFallback.hidden = false;
});

fields.crealityUserAvatar.addEventListener('click', (event) => {
  event.stopPropagation();
  setCrealityUserMenu(fields.crealityUserMenu.hidden);
});

fields.crealityUserMenu.addEventListener('click', (event) => {
  if (event.target.closest('[role="menuitem"]')) setCrealityUserMenu(false);
});

document.addEventListener('click', (event) => {
  if (!event.target.closest('.creality-user-menu-wrap')) setCrealityUserMenu(false);
});

document.addEventListener('keydown', (event) => {
  if (event.key !== 'Escape' || fields.crealityUserMenu.hidden) return;
  setCrealityUserMenu(false);
  fields.crealityUserAvatar.focus();
});

await refresh();
let progressSyncInFlight = false;
async function syncRemoteProgress() {
  if (progressSyncInFlight || !state.config?.setup?.assistantCompleted || state.scheduler?.running) return;
  progressSyncInFlight = true;
  try {
    await api('/api/progress/refresh', { method: 'POST' });
    await refreshLiveCounters();
  } finally { progressSyncInFlight = false; }
}
syncRemoteProgress().catch(() => {});
setInterval(() => { syncRemoteProgress().catch(() => {}); }, 60 * 1000);
setInterval(() => {
  refreshLiveCounters().catch(() => {});
}, 60 * 1000);

setInterval(() => {
  if (state.activeView === 'logs') refreshLiveCounters().catch(() => {});
}, 10 * 1000);

$('#brand-home').addEventListener('click', (event) => {
  event.preventDefault();
  showView('home');
});

$('#nav-home').addEventListener('click', () => showView('home'));
$('#nav-designs').addEventListener('click', async () => {
  showView('designs');
  await loadDesigns(1);
});
$('#nav-schedule').addEventListener('click', showSchedulePreview);
$('#creality-menu-settings').addEventListener('click', () => showView('settings'));
$('#creality-menu-logs').addEventListener('click', () => showView('logs'));
fields.logsPrev.addEventListener('click', () => loadLogs(state.logs.page - 1));
fields.logsNext.addEventListener('click', () => loadLogs(state.logs.page + 1));
fields.downloadVisibleLogs.addEventListener('click', downloadVisibleLogs);
fields.pointsCounter.addEventListener('click', () => openPointsHistory());
$('#close-points-history').addEventListener('click', closePointsHistory);
for (const button of $$('.points-unit-button')) {
  button.addEventListener('click', () => {
    state.pointsHistory.unit = button.dataset.pointsUnit || 'days';
    state.pointsHistory.offset = 0;
    state.pointsHistory.selectedKey = '';
    renderPointsHistory(state.config?.points || {});
  });
}
$('#points-history-prev').addEventListener('click', () => {
  state.pointsHistory.offset -= 1;
  state.pointsHistory.selectedKey = '';
  renderPointsHistory(state.config?.points || {});
});
$('#points-history-next').addEventListener('click', () => {
  if (state.pointsHistory.offset >= 0) return;
  state.pointsHistory.offset += 1;
  state.pointsHistory.selectedKey = '';
  renderPointsHistory(state.config?.points || {});
});
fields.pointsHistoryChart.addEventListener('click', (event) => {
  const bar = event.target.closest('[data-period-key]');
  if (!bar) return;
  state.pointsHistory.selectedKey = bar.dataset.periodKey;
  renderPointsHistory(state.config?.points || {});
});
fields.pointsHistoryChart.addEventListener('keydown', (event) => {
  if (event.key !== 'Enter' && event.key !== ' ') return;
  const bar = event.target.closest('[data-period-key]');
  if (!bar) return;
  event.preventDefault();
  state.pointsHistory.selectedKey = bar.dataset.periodKey;
  renderPointsHistory(state.config?.points || {});
});
fields.pointsHistoryModal.addEventListener('click', (event) => {
  if (event.target === fields.pointsHistoryModal) closePointsHistory();
});
fields.refreshPointsHistoryFull.addEventListener('click', async () => {
  fields.refreshPointsHistoryFull.disabled = true;
  try {
    await refreshPointsHistory(true, true);
  } finally {
    fields.refreshPointsHistoryFull.disabled = false;
  }
});
fields.pointsShopProduct.addEventListener('pointerdown', () => {
  loadShopCatalog().catch(() => {});
});
fields.pointsShopProduct.addEventListener('change', () => {
  state.selectedShopProductId = fields.pointsShopProduct.value;
  renderShopGoal(state.config?.shopGoal || {});
});
fields.pointsShopRegionTrigger.addEventListener('click', async (event) => {
  event.stopPropagation();
  if (!state.shopRegionsLoaded) {
    const loaded = await loadShopCatalog();
    if (!loaded) return;
  }
  setShopRegionMenu(fields.pointsShopRegionMenu.hidden);
});
fields.pointsShopRegionMenu.addEventListener('click', async (event) => {
  const option = event.target.closest('[data-shop-region]');
  if (!option) return;
  const previousRegion = state.selectedShopRegion;
  const preferredProduct = state.shopCatalog.find((item) => item.id === state.selectedShopProductId) || null;
  state.selectedShopRegion = option.dataset.shopRegion || '';
  setShopRegionMenu(false);
  renderShopGoal(state.config?.shopGoal || {});
  const loaded = await loadShopCatalog({ force: true, preferredProduct });
  if (!loaded) {
    state.selectedShopRegion = previousRegion;
    renderShopGoal(state.config?.shopGoal || {});
  }
});
document.addEventListener('click', (event) => {
  if (!event.target.closest('.points-shop-region-picker')) setShopRegionMenu(false);
});
document.addEventListener('keydown', (event) => {
  if (event.key !== 'Escape' || fields.pointsShopRegionMenu.hidden) return;
  setShopRegionMenu(false);
  fields.pointsShopRegionTrigger.focus();
});
fields.programPointsShopGoal.addEventListener('click', async () => {
  const product = state.shopCatalog.find((item) => item.id === state.selectedShopProductId);
  if (!product) return toast('Selecciona primero tu objetivo.');
  if (!state.selectedShopRegion) return toast('Selecciona primero tu región.');
  const region = state.shopRegions.find((item) => item.code === state.selectedShopRegion);
  fields.programPointsShopGoal.disabled = true;
  const result = await api('/api/shop/goal', {
    method: 'PUT',
    body: { product: { ...product, region: state.selectedShopRegion, regionName: region?.name || state.selectedShopRegion } }
  });
  if (!result.ok) {
    fields.programPointsShopGoal.disabled = false;
    return toast(errorMessage(result.error, result));
  }
  state.config.shopGoal = result.goal;
  renderShopGoal(result.goal);
  renderPointsCounter(state.config.points || {});
  toast('Canje automático programado.');
});
fields.pointsShopProductPreview.addEventListener('click', async (event) => {
  const cancelButton = event.target.closest('[data-cancel-shop-goal]');
  if (!cancelButton) return;
  cancelButton.disabled = true;
  const result = await api('/api/shop/goal', { method: 'DELETE' });
  if (!result.ok) {
    cancelButton.disabled = false;
    return toast(errorMessage(result.error, result));
  }
  state.config.shopGoal = result.goal;
  renderShopGoal(result.goal);
  renderPointsCounter(state.config.points || {});
  toast('Programación del canje eliminada.');
});
fields.pointsShopOrdersList.addEventListener('click', async (event) => {
  const button = event.target.closest('[data-archive-shop-order], [data-dismiss-shop-order]');
  if (!button) return;
  button.disabled = true;
  const dismissing = Boolean(button.dataset.dismissShopOrder);
  const orderId = dismissing ? button.dataset.dismissShopOrder : button.dataset.archiveShopOrder;
  const action = dismissing ? 'dismiss' : 'archive';
  const result = await api(`/api/shop/orders/${encodeURIComponent(orderId)}/${action}`, {
    method: 'PATCH'
  });
  if (!result.ok) {
    button.disabled = false;
    return toast(errorMessage(result.error, result));
  }
  state.config.shopOrders = result.orders;
  renderShopOrders(result.orders);
  toast(dismissing ? 'Pedido eliminado del seguimiento.' : 'Pedido archivado.');
});

fields.refreshShopOrders.addEventListener('click', () => {
  refreshShopOrders({ force: true, announce: true });
});

async function openPointsHistory() {
  fields.pointsHistoryModal.hidden = false;
  renderPointsHistory(state.config?.points || {});
  renderShopGoal(state.config?.shopGoal || {});
  renderShopOrders(state.config?.shopOrders || {});
  refreshShopOrders().catch(() => {});
}

async function refreshShopOrders({ force = false, announce = false } = {}) {
  if (state.shopOrdersLoading) {
    if (announce) toast('Ya se están actualizando los pedidos.');
    return false;
  }
  state.shopOrdersLoading = true;
  fields.refreshShopOrders.disabled = true;
  fields.refreshShopOrders.classList.add('is-loading');
  try {
    const endpoint = `/api/shop/orders/refresh${force ? '?force=1' : ''}`;
    const result = await api(endpoint, { method: 'POST' });
    if (result.orders) {
      state.config.shopOrders = result.orders;
      renderShopOrders(result.orders);
    }
    if (!result.ok) {
      if (announce) toast(errorMessage(result.error, result));
      return false;
    }
    if (announce) toast('Pedidos actualizados.');
    return true;
  } catch (error) {
    if (announce) toast('No se pudieron actualizar los pedidos.');
    return false;
  } finally {
    state.shopOrdersLoading = false;
    fields.refreshShopOrders.disabled = false;
    fields.refreshShopOrders.classList.remove('is-loading');
  }
}

async function loadShopCatalog({ force = false, preferredProduct = null } = {}) {
  if (state.shopCatalogLoading) {
    while (state.shopCatalogLoading && !fields.pointsHistoryModal.hidden) await pause(100);
    if (!force || fields.pointsHistoryModal.hidden) return state.shopRegionsLoaded;
    return loadShopCatalog({ force, preferredProduct });
  }
  if (!force && state.shopCatalog.length && state.shopRegionsLoaded) return true;
  state.shopCatalogLoading = true;
  fields.pointsShopProduct.disabled = true;
  const keepVisibleProduct = preferredProduct
    || state.shopCatalog.find((item) => item.id === state.selectedShopProductId)
    || null;
  if (!keepVisibleProduct) fields.pointsShopProduct.innerHTML = '<option value="">Consultando la tienda...</option>';
  try {
    const catalogUrl = `/api/shop/catalog?region=${encodeURIComponent(state.selectedShopRegion || 'ES')}`;
    const browserWaitDeadline = Date.now() + 2 * 60 * 1000;
    let result;
    while (!fields.pointsHistoryModal.hidden) {
      result = await api(catalogUrl);
      if (result.error !== 'BROWSER_BUSY') break;
      if (!keepVisibleProduct) fields.pointsShopProduct.innerHTML = '<option value="">Esperando al navegador...</option>';
      if (Date.now() >= browserWaitDeadline) {
        renderShopGoal(state.config?.shopGoal || {});
        toast('El navegador sigue ocupado. Vuelve a abrir el selector cuando termine la ejecución en curso.');
        return false;
      }
      await new Promise((resolve) => setTimeout(resolve, 1500));
    }
    if (!result || (fields.pointsHistoryModal.hidden && result.error === 'BROWSER_BUSY')) return false;
    if (!result.ok) {
      renderShopGoal(state.config?.shopGoal || {});
      toast(result.message || errorMessage(result.error, result));
      return false;
    }
    const nextCatalog = Array.isArray(result.products) ? result.products : [];
    const equivalentProduct = keepVisibleProduct
      ? findEquivalentShopProduct(nextCatalog, keepVisibleProduct)
      : null;
    state.shopCatalog = nextCatalog;
    if (keepVisibleProduct) state.selectedShopProductId = equivalentProduct?.id || '';
    if (Array.isArray(result.regions) && result.regions.length) {
      state.shopRegions = result.regions;
      state.shopRegionsLoaded = true;
    }
    const storedId = state.config?.shopGoal?.productId || '';
    if (!keepVisibleProduct && !state.selectedShopProductId && storedId) state.selectedShopProductId = storedId;
    renderShopGoal(state.config?.shopGoal || {});
    toast(keepVisibleProduct && !equivalentProduct
      ? 'El objetivo seleccionado no está disponible en esta región.'
      : `${state.shopCatalog.length} objetivos disponibles.`);
    return true;
  } catch (error) {
    renderShopGoal(state.config?.shopGoal || {});
    toast(error?.message || 'No se pudo consultar la tienda de Creality Cloud.');
    return false;
  } finally {
    state.shopCatalogLoading = false;
    fields.pointsShopProduct.disabled = false;
  }
}

function findEquivalentShopProduct(products, target) {
  if (!target) return null;
  return products.find((product) => product.id === target.id)
    || products.find((product) => product.name.localeCompare(target.name, 'es', { sensitivity: 'base' }) === 0
      && Number(product.points) === Number(target.points))
    || products.find((product) => product.name.localeCompare(target.name, 'es', { sensitivity: 'base' }) === 0)
    || null;
}

function closePointsHistory() {
  fields.pointsHistoryModal.hidden = true;
}

async function refreshPointsHistory(showToast = false, fullHistory = false) {
  fields.pointsCounter.disabled = true;
  const result = await api('/api/points/refresh', {
    method: 'POST',
    body: fullHistory ? { fullHistory: true } : undefined
  });
  fields.pointsCounter.disabled = false;
  if (result.points) {
    state.config.points = result.points;
    renderPointsCounter(result.points);
    renderPointsHistory(result.points);
  }
  await refreshLiveCounters();
  if (showToast) toast(result.ok ? (result.progressSynced ? 'Historial y progreso diario actualizados.' : 'Historial actualizado; progreso diario pendiente de sincronizar.') : `No se pudo actualizar el historial: ${errorMessage(result.error, result)}`);
}

fields.healthSummary.addEventListener('click', async (event) => {
  const button = event.target.closest('[data-action="resume-automations"]');
  if (!button) return;
  button.disabled = true;
  const result = await api('/api/automation/resume', { method: 'POST' });
  if (!result.ok) {
    button.disabled = false;
    toast(errorMessage(result.error, result));
    return;
  }
  toast(result.message || 'Automatizaciones reactivadas.');
  await refresh();
});

for (const button of $$('.tab-button')) {
  button.addEventListener('click', () => showSettingsTab(button.dataset.tab));
}

$('#add-favorite-profile').addEventListener('click', addFavoriteProfile);
$('#refresh-favorite-profiles').addEventListener('click', refreshFavoriteProfiles);
$('#review-favorite-following').addEventListener('click', () => startFavoriteFollowing());
fields.favoriteProfileUrl.addEventListener('keydown', (event) => {
  if (event.key !== 'Enter') return;
  event.preventDefault();
  addFavoriteProfile();
});
fields.favoriteProfilesList.addEventListener('click', async (event) => {
  const priority = event.target.closest('[data-priority-author]');
  if (priority) {
    priority.disabled = true;
    try {
      const result = await api('/api/creality/favorites/' + encodeURIComponent(priority.dataset.priorityAuthor) + '/priority',
        {method:'POST', body:{priority:priority.getAttribute('aria-pressed') !== 'true'}});
      if (!result.ok) return toast('No se pudo guardar la prioridad.');
      state.config.priorityAuthors = result.priorityAuthors;
      renderFavoriteProfiles(state.config.crealityFavorites);
    } finally { priority.disabled = false; }
    return;
  }
  const followButton = event.target.closest('[data-follow-favorite]');
  if (followButton) {
    await startFavoriteFollowing(followButton.dataset.followFavorite);
    return;
  }
  const button = event.target.closest('[data-remove-favorite]');
  if (!button) return;
  if (button.dataset.removeFavorite === DEFAULT_FAVORITE_USER_ID) return;
  button.disabled = true;
  const result = await api(`/api/creality/favorites/${encodeURIComponent(button.dataset.removeFavorite)}`, {
    method: 'DELETE'
  });
  if (!result.ok) {
    button.disabled = false;
    toast(errorMessage(result.error, result));
    return;
  }
  state.config.crealityFavorites = result.favorites;
  renderFavoriteProfiles(result.favorites);
  toast('Perfil eliminado de favoritos. Su seguimiento en Creality Cloud se mantiene.');
});

fields.crealityEnabled.addEventListener('change', async () => {
  if (await saveConfig({ includeCreality: true })) {
    toast(fields.crealityEnabled.checked ? 'Check-in diario activado.' : 'Check-in diario desactivado.');
  }
});

fields.finishPrintEnabled.addEventListener('change', async () => {
  if (await saveConfig({ includeFinishPrint: true })) {
    toast(fields.finishPrintEnabled.checked ? 'Envío de impresiones activado.' : 'Envío de impresiones desactivado.');
  }
});

fields.modelsEnabled.addEventListener('change', async () => {
  if (!fields.modelsEnabled.checked) {
    fields.likesEnabled.checked = false;
    fields.collectionsEnabled.checked = false;
  }
  if (await saveConfig({ includeModels: true })) {
    toast(fields.modelsEnabled.checked ? 'Descarga de diseños activada.' : 'Descarga de diseños desactivada.');
  }
});

fields.likesEnabled.addEventListener('change', async () => {
  if (fields.likesEnabled.checked && !fields.modelsEnabled.checked) {
    fields.likesEnabled.checked = false;
    toast('Activa primero la descarga de diseños.');
    return;
  }
  if (await saveConfig({ includeLikes: true })) {
    toast(fields.likesEnabled.checked ? 'Me gusta activado.' : 'Me gusta desactivado.');
  }
});

fields.collectionsEnabled.addEventListener('change', async () => {
  if (fields.collectionsEnabled.checked && !fields.modelsEnabled.checked) {
    fields.collectionsEnabled.checked = false;
    toast('Activa primero la descarga de diseños.');
    return;
  }
  if (await saveConfig({ includeCollections: true })) {
    toast(fields.collectionsEnabled.checked ? 'Colección activada.' : 'Colección desactivada.');
  }
});

$('#open-tool-config').addEventListener('click', () => {
  fields.toolConfigModal.hidden = false;
});

$('#close-tool-config').addEventListener('click', () => {
  fields.toolConfigModal.hidden = true;
});

fields.toolConfigModal.addEventListener('click', (event) => {
  if (event.target === fields.toolConfigModal) fields.toolConfigModal.hidden = true;
});

$('#open-finish-print-config').addEventListener('click', async () => {
  collapseFinishPrintSections();
  fields.finishPrintConfigModal.hidden = false;
  try {
    await refresh();
    state.finishPrintDraftProfiles = finishPrintProfilesFromConfig();
    renderFinishPrinterProfiles();
    loadFinishPrinterStatuses();
  } catch (error) {
    toast(`No se pudo preparar la configuración: ${error.message}`);
  }
});

fields.commentsEnabled.addEventListener('change', async () => {
  if (await saveConfig({ includeComments: true })) {
    toast(fields.commentsEnabled.checked ? 'Comentarios activados.' : 'Comentarios desactivados.');
  }
});

fields.boostsEnabled.addEventListener('change', async () => {
  if (await saveConfig({ includeModelBoosts: true })) {
    toast(fields.boostsEnabled.checked ? 'Impulsar diseños activado.' : 'Impulsar diseños desactivado.');
  }
});

$('#close-finish-print-config').addEventListener('click', () => {
  closeFinishPrintConfig();
});

fields.finishPrintConfigModal.addEventListener('click', (event) => {
  if (event.target === fields.finishPrintConfigModal) closeFinishPrintConfig();
});

function closeFinishPrintConfig() {
  closePrinterErrorModal();
  fields.finishPrintConfigModal.hidden = true;
  collapseFinishPrintSections();
}

function collapseFinishPrintSections() {
  fields.finishPrintRequirements.hidden = true;
  fields.finishPrintSetup.hidden = true;
  $('#toggle-finish-print-requirements').setAttribute('aria-expanded', 'false');
  $('#toggle-finish-print-setup').setAttribute('aria-expanded', 'false');
}

$('#toggle-finish-print-requirements').addEventListener('click', () => {
  fields.finishPrintRequirements.hidden = !fields.finishPrintRequirements.hidden;
  $('#toggle-finish-print-requirements').setAttribute('aria-expanded', String(!fields.finishPrintRequirements.hidden));
});

$('#toggle-finish-print-setup').addEventListener('click', () => {
  fields.finishPrintSetup.hidden = !fields.finishPrintSetup.hidden;
  $('#toggle-finish-print-setup').setAttribute('aria-expanded', String(!fields.finishPrintSetup.hidden));
});

fields.finishPrintSetup.addEventListener('click', handleFinishPrintProfileAction);
fields.finishPrintSetup.addEventListener('change', handleFinishPrintProfileChange);
fields.finishPrinterStatusList.addEventListener('click', handleFinishPrinterStatusAction);
fields.finishPrinterStatusList.addEventListener('change', handleFinishPrinterStatusChange);
$('#refresh-finish-printer-status').addEventListener('click', () => loadFinishPrinterStatuses({ notify: true }));
$('#close-printer-error').addEventListener('click', closePrinterErrorModal);
fields.printerErrorModal.addEventListener('click', (event) => {
  if (event.target === fields.printerErrorModal) closePrinterErrorModal();
});
$('#open-models-config').addEventListener('click', async () => {
  fields.modelsConfigModal.hidden = false;
  await loadModelCategories();
});

$('#close-models-config').addEventListener('click', () => {
  fields.modelsConfigModal.hidden = true;
});

for (const link of $$('.favorite-settings-link')) {
  link.addEventListener('click', (event) => {
    event.preventDefault();
    event.stopPropagation();
    link.closest('.modal').hidden = true;
    showView('settings');
    showSettingsTab('favorites');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  });
}

fields.modelsConfigModal.addEventListener('click', (event) => {
  if (event.target === fields.modelsConfigModal) fields.modelsConfigModal.hidden = true;
});

fields.modelsCategoryOptions.addEventListener('change', () => {
  state.modelCategories.selected = Array.from(
    fields.modelsCategoryOptions.querySelectorAll('input[type="checkbox"]:checked'),
    (input) => input.value
  );
  renderModelCategorySummary();
});

$('#open-likes-config').addEventListener('click', () => {
  fields.likesConfigModal.hidden = false;
});

$('#close-likes-config').addEventListener('click', () => {
  fields.likesConfigModal.hidden = true;
});

fields.likesConfigModal.addEventListener('click', (event) => {
  if (event.target === fields.likesConfigModal) fields.likesConfigModal.hidden = true;
});

fields.makeNowEnabled.addEventListener('change', async () => {
  if (await saveConfig({ includeMakeNow: true })) toast(fields.makeNowEnabled.checked ? 'Crear un proyecto activado.' : 'Crear un proyecto desactivado.');
});
$('#open-ratemake-config').addEventListener('click', () => {
  const stored = state.config?.tasks?.rateMake?.ratingComments;
  state.rateMakeComments = structuredClone(Array.isArray(stored) ? stored : []);
  renderRateMakeComments();
  fields.rateMakeConfigModal.hidden = false;
});
$('#close-ratemake-config').addEventListener('click', () => { fields.rateMakeConfigModal.hidden = true; });
fields.rateMakeConfigModal.addEventListener('click', (event) => {
  if (event.target === fields.rateMakeConfigModal) fields.rateMakeConfigModal.hidden = true;
});
// Rating comments of «Valorar perfil impresión»: a plain list with a usage counter.
function renderRateMakeComments() {
  const comments = state.rateMakeComments || [];
  fields.rateMakeCommentsList.innerHTML = comments.length ? '' : '<p class="muted">Sin comentarios: solo se pondrán las estrellas.</p>';
  for (const comment of comments) {
    const count = Math.max(0, Number(comment.usageCount) || 0);
    const row = document.createElement('div');
    row.className = 'comment-library-item ratemake-comment-item';
    row.innerHTML = `
      <div class="comment-library-copy"><strong title="${escapeHtml(comment.text)}">${escapeHtml(comment.text)}</strong></div>
      <span class="comment-usage-badge" title="${escapeHtml(`Usado en ${count} valoración${count === 1 ? '' : 'es'}`)}">x${count}</span>
      <button class="comment-delete-button" type="button" data-ratemake-comment-delete="${escapeHtml(comment.id)}" title="Eliminar comentario" aria-label="Eliminar comentario">×</button>
    `;
    fields.rateMakeCommentsList.append(row);
  }
}

$('#add-ratemake-comment').addEventListener('click', () => {
  const text = fields.rateMakeCommentText.value.trim();
  if (!text) {
    toast('Escribe un comentario.');
    return;
  }
  state.rateMakeComments = [...(state.rateMakeComments || []), { id: createClientId('rating'), text, usageCount: 0 }];
  fields.rateMakeCommentText.value = '';
  renderRateMakeComments();
});

fields.rateMakeCommentsList.addEventListener('click', (event) => {
  const button = event.target.closest('[data-ratemake-comment-delete]');
  if (!button) return;
  state.rateMakeComments = (state.rateMakeComments || []).filter((comment) => comment.id !== button.dataset.ratemakeCommentDelete);
  renderRateMakeComments();
});

// Checking the remaining library is optional when usable profiles already exist.
function askRateProfileCheck({ pending, total, available = 0 }) {
  const dialog = $('#ratemake-profile-check-dialog');
  if (dialog.open) return Promise.resolve('cancel');
  $('#ratemake-profile-check-summary').textContent = `Hay ${pending} diseños descargados sin comprobar de ${total} en total.`;
  $('#ratemake-profile-check-estimate').textContent = available > 0
    ? `Hay ${available} perfiles compatibles disponibles sin valorar. Puedes continuar con ellos sin comprobar los demás diseños.`
    : 'No hay perfiles compatibles disponibles sin valorar. Puedes comprobar hasta 20 diseños o revisar los descargados.';
  $('#ratemake-profile-check-continue').hidden = available < 1;
  dialog.returnValue = 'cancel';
  return new Promise(resolve => {
    dialog.addEventListener('close', () => resolve(['continue', 'check', 'designs'].includes(dialog.returnValue) ? dialog.returnValue : 'cancel'), { once: true });
    dialog.showModal();
  });
}

async function ensureDesignProfilesChecked() {
  const status = await api('/api/designs/print-profiles/pending');
  if (!status?.ok) {
    toast('No se pudo consultar cuántos diseños quedan sin comprobar. Vuelve a intentarlo.');
    return false;
  }
  const pending = Number(status.pending) || 0;
  if (!pending) return true;
  const decision = await askRateProfileCheck({ pending, total: Number(status.total) || pending, available: Number(status.available) || 0 });
  if (decision === 'continue') return Number(status.available) > 0;
  if (decision === 'designs') {
    fields.rateMakeConfigModal.hidden = true;
    showView('designs');
    await loadDesigns(1);
    return false;
  }
  if (decision !== 'check') return false;
  toast('Comprobando hasta 20 diseños...');
  const result = await api('/api/designs/print-profiles/check', { method: 'POST', body: { limit: 20 } });
  if (!result.ok) {
    toast(errorMessage(result.error, result));
    return false;
  }
  toast(result.message || 'Comprobación terminada.');
  if (typeof loadDesigns === 'function') await loadDesigns().catch(() => {});
  // Checking a batch does not also launch a print. The user can continue afterwards.
  return false;
}

fields.rateMakeEnabled.addEventListener('change', async () => {
  if (fields.rateMakeEnabled.checked && !rateMakeSelectedPrinter()) {
    fields.rateMakeEnabled.checked = false;
    toast('Elige primero una impresora gen2 en la configuración de Valorar perfil impresión.');
    return;
  }
  if (fields.rateMakeEnabled.checked && !(await ensureDesignProfilesChecked())) {
    fields.rateMakeEnabled.checked = false;
    return;
  }
  if (await saveConfig({ includeRateMake: true })) toast(fields.rateMakeEnabled.checked ? 'Valorar perfil impresión activado.' : 'Valorar perfil impresión desactivado.');
});

$('#run-ratemake-now').addEventListener('click', async () => {
  if (!rateMakeSelectedPrinter()) {
    toast('Elige primero una impresora gen2 de Mis impresoras.');
    return;
  }
  if (!(await saveConfig({ includeRateMake: true }))) return;
  if (!(await ensureDesignProfilesChecked())) return;
  fields.rateMakeConfigModal.hidden = true;
  await runWithProgress({
    title: 'Valorar perfil impresión',
    steps: ['Eligiendo un perfil sin valorar', 'Lanzando o valorando la impresión', 'Verificando'],
    activeMessage: 'Si hay una impresión pendiente y ha terminado, se valora; si no, se lanza un perfil nuevo en FlowSlicer (puede tardar unos minutos)...',
    endpoint: '/api/tasks/ratemake/run'
  });
});

$('#save-ratemake-config').addEventListener('click', async () => {
  if (await saveConfig({ includeRateMake: true })) toast('Configuración de Valorar perfil impresión guardada.');
});
$('#open-makenow-config').addEventListener('click', () => { fields.makeNowConfigModal.hidden = false; });
$('#close-makenow-config').addEventListener('click', () => { fields.makeNowConfigModal.hidden = true; });
fields.makeNowConfigModal.addEventListener('click', (event) => {
  if (event.target === fields.makeNowConfigModal) fields.makeNowConfigModal.hidden = true;
});
$('#save-makenow-config').addEventListener('click', async () => {
  if (await saveConfig({ includeMakeNow: true })) toast('Configuración guardada.');
});
$('#refresh-makenow-capacity').addEventListener('click', async () => {
  fields.makeNowConfigModal.hidden = true;
  await runWithProgress({
    title: 'Actualizar cupos de MakeNow',
    steps: ['Abriendo MakeNow', 'Consultando las herramientas', 'Guardando los cupos'],
    activeMessage: 'Consultando el cupo de cada herramienta de MakeNow. No se crea ningún proyecto...',
    endpoint: '/api/tasks/makenow/refresh-capacity'
  });
});
$('#run-makenow-now').addEventListener('click', async () => {
  if (!(await saveConfig({ includeMakeNow: true }))) return;
  fields.makeNowConfigModal.hidden = true;
  await runWithProgress({
    title: 'Crear un proyecto',
    steps: ['Consultando recompensa...', 'Abriendo New Project', 'Verificando recompensa'],
    activeMessage: 'Seleccionando una herramienta con espacio según los cupos guardados...',
    endpoint: '/api/tasks/makenow/run'
  });
});

$('#open-collections-config').addEventListener('click', () => {
  fields.collectionsConfigModal.hidden = false;
});

$('#close-collections-config').addEventListener('click', () => {
  fields.collectionsConfigModal.hidden = true;
});

fields.collectionsConfigModal.addEventListener('click', (event) => {
  if (event.target === fields.collectionsConfigModal) fields.collectionsConfigModal.hidden = true;
});

$('#save-config').addEventListener('click', async () => {
  if (await programTool(fields.crealityEnabled, () => saveConfig({ includeCreality: true }))) {
    toast('Configuración guardada.');
  }
});

$('#save-models-config').addEventListener('click', async () => {
  if (await programTool(fields.modelsEnabled, () => saveConfig({ includeModels: true }))) {
    toast('Configuración guardada.');
  }
});

$('#save-likes-config').addEventListener('click', async () => {
  if (await programTool(fields.likesEnabled, () => saveConfig({ includeLikes: true }))) {
    toast('Configuración guardada.');
  }
});

$('#save-collections-config').addEventListener('click', async () => {
  if (await saveConfig({ includeCollections: true })) toast('Configuración guardada.');
});

$('#save-telegram').addEventListener('click', async () => {
  if (await saveConfig({ includeTelegram: true })) toast('Ajustes de notificaciones guardados.');
});

$('#test-telegram').addEventListener('click', async () => {
  const result = await api('/api/telegram/test', { method: 'POST' });
  toast(result.ok ? 'Mensaje enviado.' : result.error);
});

fields.notifyAllSuccess.addEventListener('change', () => {
  setNotificationGroup(notificationSuccessFields(), fields.notifyAllSuccess.checked);
  syncNotificationMasters();
});

fields.notifyAllError.addEventListener('change', () => {
  setNotificationGroup(notificationErrorFields(), fields.notifyAllError.checked);
  syncNotificationMasters();
});

for (const field of [...notificationSuccessFields(), ...notificationErrorFields()]) {
  field.addEventListener('change', syncNotificationMasters);
}

$('#run-now').addEventListener('click', runCheckinWithProgress);
$('#run-models-now').addEventListener('click', runModelsWithProgress);
$('#run-likes-now').addEventListener('click', runLikesWithProgress);
$('#run-collections-now').addEventListener('click', runCollectionsWithProgress);

$('#close-run-progress').addEventListener('click', () => {
  fields.runProgressModal.hidden = true;
});

$('#close-schedule').addEventListener('click', () => {
  fields.scheduleModal.hidden = true;
});

fields.scheduleModal.addEventListener('click', (event) => {
  if (event.target === fields.scheduleModal) fields.scheduleModal.hidden = true;
});

fields.scheduleStatusFilter.addEventListener('change', () => {
  state.schedule.status = fields.scheduleStatusFilter.value;
  renderScheduleItems();
});

fields.scheduleTaskFilter.addEventListener('change', () => {
  state.schedule.taskId = fields.scheduleTaskFilter.value;
  renderScheduleItems();
});

$('#designs-prev').addEventListener('click', async () => {
  await loadDesigns(Math.max(1, state.designs.page - 1));
});

$('#designs-next').addEventListener('click', async () => {
  await loadDesigns(Math.min(state.designs.totalPages, state.designs.page + 1));
});

$('#designs-page-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  if (designSelection.busy) return;
  const input = $('#designs-page-number');
  const page = input.valueAsNumber;
  if (!input.reportValidity() || !Number.isInteger(page) || page < 1 || page > state.designs.totalPages) return;
  if (page !== state.designs.page) await loadDesigns(page);
});

$('#open-comments-config').addEventListener('click', () => {
  state.commentDrafts = structuredClone(state.config.tasks.comments.comments || []);
  renderCommentDrafts();
  collapseCommentComposer();
  fields.commentsConfigModal.hidden = false;
});

$('#close-comments-config').addEventListener('click', () => {
  closeCommentsConfig();
});

fields.commentsConfigModal.addEventListener('click', (event) => {
  if (event.target === fields.commentsConfigModal) closeCommentsConfig();
});

$('#toggle-comment-composer').addEventListener('click', () => {
  if (fields.commentComposer.hidden) openCommentComposer();
  else collapseCommentComposer();
});

function closeCommentsConfig() {
  fields.commentsConfigModal.hidden = true;
  collapseCommentComposer();
}

function collapseCommentComposer() {
  fields.commentComposer.hidden = true;
  state.commentEditingId = '';
  fields.commentText.value = '';
  fields.commentImage.value = '';
  updateCommentImageName();
  $('#comment-composer-title').textContent = 'Añadir comentario';
  $('#add-comment').textContent = 'Añadir';
  $('#toggle-comment-composer').setAttribute('aria-expanded', 'false');
}

function openCommentComposer(comment = null) {
  state.commentEditingId = comment?.id || '';
  fields.commentText.value = comment?.text || '';
  fields.commentImage.value = '';
  updateCommentImageName(comment?.image?.name || '');
  $('#comment-composer-title').textContent = comment ? 'Editar comentario' : 'Añadir comentario';
  $('#add-comment').textContent = comment ? 'Guardar cambios' : 'Añadir';
  fields.commentComposer.hidden = false;
  $('#toggle-comment-composer').setAttribute('aria-expanded', 'true');
  fields.commentText.focus();
}

$('#add-comment').addEventListener('click', addCommentDraft);
$('#import-comments').addEventListener('click', () => fields.importCommentsFiles.click());
fields.importCommentsFiles.addEventListener('change', importCommentFiles);
fields.commentsMaxUses.addEventListener('input', renderCommentDrafts);
fields.commentImage.addEventListener('change', () => {
  const existing = state.commentDrafts.find((comment) => comment.id === state.commentEditingId);
  updateCommentImageName(existing?.image?.name || '');
});
$('#save-comments-config').addEventListener('click', async () => {
  if (fields.commentText.value.trim() && !(await addCommentDraft())) return;
  if (await programTool(fields.commentsEnabled, () => saveConfig({ includeComments: true }))) {
    toast('Configuración guardada.');
  }
});
$('#run-comments-now').addEventListener('click', runCommentsWithProgress);

$('#open-boosts-config').addEventListener('click', () => {
  fields.boostsConfigModal.hidden = false;
});

$('#close-boosts-config').addEventListener('click', () => {
  fields.boostsConfigModal.hidden = true;
});

fields.boostsConfigModal.addEventListener('click', (event) => {
  if (event.target === fields.boostsConfigModal) fields.boostsConfigModal.hidden = true;
});

$('#save-boosts-config').addEventListener('click', async () => {
  if (await programTool(fields.boostsEnabled, () => saveConfig({ includeModelBoosts: true }))) {
    toast('Configuración guardada.');
  }
});

$('#run-boosts-now').addEventListener('click', runBoostsWithProgress);

fields.commentsList.addEventListener('change', (event) => {
  const toggle = event.target.closest('[data-comment-toggle]');
  if (!toggle) return;
  const entry = state.commentDrafts.find((comment) => comment.id === toggle.dataset.commentToggle);
  if (entry) entry.enabled = toggle.checked;
});

fields.commentsList.addEventListener('click', (event) => {
  const editButton = event.target.closest('[data-comment-edit]');
  if (editButton) {
    const comment = state.commentDrafts.find((entry) => entry.id === editButton.dataset.commentEdit);
    if (comment) openCommentComposer(comment);
    return;
  }

  const deleteButton = event.target.closest('[data-comment-delete]');
  if (!deleteButton) return;
  state.commentDrafts = state.commentDrafts.filter((comment) => comment.id !== deleteButton.dataset.commentDelete);
  if (state.commentEditingId === deleteButton.dataset.commentDelete) collapseCommentComposer();
  renderCommentDrafts();
});

let designsSearchTimer = null;
let designsRequestSequence = 0;
let designFavoritesCollapsed = false;
fields.designsSearch.addEventListener('input', () => {
  clearTimeout(designsSearchTimer);
  resetDesignSelection();
  state.designs.query = fields.designsSearch.value.trim();
  designsSearchTimer = setTimeout(() => loadDesigns(1), 180);
});

$('#check-design-profiles').addEventListener('click', () => {
  if (!state.designs.printProfilesEnabled) return;
  $('#design-profile-check-modal').hidden = false;
  $('#design-profile-check-scope').focus();
});
function closeDesignProfileCheck() {
  $('#design-profile-check-modal').hidden = true;
  $('#check-design-profiles').focus();
}
$('#cancel-design-profile-check').addEventListener('click', closeDesignProfileCheck);
$('#design-profile-check-modal').addEventListener('click', event => {
  if (event.target === event.currentTarget) closeDesignProfileCheck();
});
$('#design-profile-check-modal').addEventListener('keydown', event => {
  if (event.key === 'Escape') { event.stopPropagation(); closeDesignProfileCheck(); }
});
$('#design-profile-check-form').addEventListener('submit', event => {
  event.preventDefault();
  if (!state.designs.printProfilesEnabled) return;
  const scope = $('#design-profile-check-scope').value;
  const group = $('#design-profile-check-scope').selectedOptions[0].textContent;
  closeDesignProfileCheck();
  runWithProgress({
    title: `Comprobar perfiles: ${group}`,
    steps: ['Preparar el navegador', 'Abrir los diseños del grupo elegido', 'Guardar los perfiles'],
    activeMessage: `Comprobando ${group.toLowerCase()} en Creality Cloud (hasta 20 por vez)...`,
    endpoint: '/api/designs/print-profiles/check',
    body: { scope },
    after: () => loadDesigns()
  });
});

$('#toggle-design-filters').addEventListener('click', () => {
  const expanded = fields.designsFilterPanel.hidden;
  fields.designsFilterPanel.hidden = !expanded;
  $('#toggle-design-filters').setAttribute('aria-expanded', String(expanded));
});

$('#apply-design-filters').addEventListener('click', async () => {
  state.designs.filters = readDesignFilters();
  updateDesignFilterButton();
  await loadDesigns(1);
});

$('#clear-design-filters').addEventListener('click', async () => {
  setDesignFilterFields(emptyDesignFilters());
  state.designs.filters = emptyDesignFilters();
  updateDesignFilterButton();
  await loadDesigns(1);
});

async function handleDesignRowClick(event) {
  if (designSelection.busy) return;
  const deleteButton = event.target.closest('[data-delete-design]');
  if (deleteButton) {
    const design = findLoadedDesign((item) => item.id === deleteButton.dataset.deleteDesign);
    if (!design) return;
    const title = design.title || 'este diseño';
    if (!confirm(`¿Quieres eliminar «${title}» de Modelos descargados? CC Tools Dev no volverá a añadirlo ni lo usará en Me gusta, Colección, Comentarios o Boost. No se puede deshacer desde la interfaz.`)) return;
    deleteButton.disabled = true;
    const result = await api(`/api/designs/${encodeURIComponent(design.id)}`, { method: 'DELETE' });
    if (!result.ok) {
      deleteButton.disabled = false;
      toast(errorMessage(result.error, result));
      return;
    }
    await loadDesigns(state.designs.page);
    toast('Diseño eliminado de la lista.');
    return;
  }

  const actionButton = event.target.closest('[data-design-action]');
  if (actionButton) {
    const design = findLoadedDesign((item) => item.id === actionButton.dataset.designId);
    const action = actionButton.dataset.designAction;
    if (!design || !['like', 'collection'].includes(action)) return;

    const completedField = action === 'like' ? 'likeCompleted' : 'collectionCompleted';
    actionButton.disabled = true;
    const result = await api(
      `/api/designs/${encodeURIComponent(design.id)}/actions/${action}`,
      { method: 'PATCH', body: { completed: !design[completedField] } }
    );
    if (!result.ok) {
      actionButton.disabled = false;
      toast(errorMessage(result.error, result));
      return;
    }

    await loadDesigns(1);
    toast(result.design[completedField] ? 'Tarea marcada como completada.' : 'Tarea marcada como pendiente.');
  }
}

fields.designsTableBody.addEventListener('click', handleDesignRowClick);
fields.designsFavoriteBody.addEventListener('click', handleDesignRowClick);
fields.designsFavoriteBody.addEventListener('click', (event) => {
  if (!event.target.closest('#toggle-design-favorites') || designSelection.busy) return;
  designFavoritesCollapsed = !designFavoritesCollapsed;
  renderDesigns();
  $('#toggle-design-favorites')?.focus({ preventScroll: true });
});

$('#start-design-selection').addEventListener('click', () => {
  designSelection.active = true;
  renderDesignSelection();
});
$('#cancel-design-selection').addEventListener('click', resetDesignSelection);
$('#select-all-designs').addEventListener('change', (event) => {
  designSelection.selected = new Set(event.target.checked ? shownDesigns().map(design => design.id) : []);
  renderDesignSelection();
});
$('.designs-table').addEventListener('change', (event) => {
  const checkbox = event.target.closest('[data-select-design]');
  if (!checkbox || designSelection.busy) return;
  if (checkbox.checked) designSelection.selected.add(checkbox.dataset.selectDesign);
  else designSelection.selected.delete(checkbox.dataset.selectDesign);
  renderDesignSelection();
});
$('#delete-selected-designs').addEventListener('click', deleteSelectedDesigns);

$('#designs-cleanup-enabled').addEventListener('change', () => submitDesignCleanup(false));
$('#designs-cleanup-scope').addEventListener('change', () => submitDesignCleanup(false));
$('#designs-cleanup-apply').addEventListener('click', () => submitDesignCleanup(true));

function renderDesignCleanup() {
  if (designCleanupSaving || designSelection.busy) return;
  const settings = state.config?.designCleanup || { enabled: true, scope: 'all' };
  $('#designs-cleanup-enabled').checked = settings.enabled !== false;
  $('#designs-cleanup-enabled').disabled = false;
  $('#designs-cleanup-scope').value = settings.scope === 'others' ? 'others' : 'all';
  $('#designs-cleanup-scope').disabled = settings.enabled === false;
  $('#designs-cleanup-apply').disabled = settings.enabled === false;
}

async function submitDesignCleanup(applyNow) {
  if (designCleanupSaving || designSelection.busy) return;
  const body = applyNow ? {} : { enabled: $('#designs-cleanup-enabled').checked, scope: $('#designs-cleanup-scope').value };
  const submit = payload => api(applyNow ? '/api/designs/cleanup/apply' : '/api/designs/cleanup',
    { method: applyNow ? 'POST' : 'PUT', body: payload });
  designCleanupSaving = true;
  $('#designs-cleanup-enabled').disabled = true;
  $('#designs-cleanup-scope').disabled = true;
  $('#designs-cleanup-apply').disabled = true;
  const status = $('#designs-cleanup-status');
  status.textContent = applyNow ? 'Buscando diseños completados…' : 'Guardando…';
  try {
    let result = await submit(body);
    while (result.confirmationRequired) {
      const scope = (applyNow ? result.settings.scope : body.scope) === 'others' ? 'Solo el resto de diseños' : 'Todos los diseños';
      const candidates = result.count === 1 ? '1 diseño completado' : `${result.count} diseños completados`;
      if (!confirm(`¿Retirar ${candidates} de la lista y excluir de futuras descargas? Alcance: ${scope}.`)) {
        status.textContent = applyNow ? 'Limpieza cancelada.' : 'Cambio cancelado.';
        return;
      }
      status.textContent = 'Aplicando la limpieza…';
      result = await submit({ ...body, confirmedIds: result.ids });
    }
    if (!result.ok) throw new Error(errorMessage(result.error, result));
    if (!applyNow) state.config.designCleanup = result.settings;
    const count = result.removed === 1 ? '1 diseño eliminado.' : `${result.removed} diseños eliminados.`;
    status.textContent = applyNow ? (result.removed ? count : 'Ningún diseño que retirar.')
      : `Configuración guardada.${result.removed ? ' ' + count : ''}`;
    if (applyNow || result.removed) {
      const refreshed = await loadDesigns(applyNow ? state.designs.page : 1).catch(() => false);
      if (refreshed === false) status.textContent += ' No se pudo actualizar la lista.';
    }
  } catch (error) {
    status.textContent = error.message || 'No se pudo guardar. Vuelve a intentarlo.';
  } finally {
    designCleanupSaving = false;
    renderDesignCleanup();
  }
}

function shownDesigns() {
  return [...(designFavoritesCollapsed ? [] : (state.designs.favoriteItems || [])), ...state.designs.items];
}

function resetDesignSelection() {
  if (designSelection.busy) return;
  designSelection.active = false;
  designSelection.selected.clear();
  designSelection.error = '';
  renderDesignSelection();
}

function renderDesignSelection() {
  const visible = new Set(shownDesigns().map(design => design.id));
  designSelection.selected = new Set([...designSelection.selected].filter(id => visible.has(id)));
  const { active, selected, busy, error } = designSelection;
  $('#designs-bulk-toolbar').hidden = !active;
  $('#start-design-selection').hidden = active;
  $('#start-design-selection').disabled = !visible.size || busy;
  const all = $('#select-all-designs');
  all.hidden = !active;
  all.disabled = !visible.size || busy;
  all.checked = visible.size > 0 && selected.size === visible.size;
  all.indeterminate = selected.size > 0 && selected.size < visible.size;
  $('#designs-selection-count').textContent = busy ? 'Eliminando diseños…' : `${selected.size} diseños seleccionados`;
  const remove = $('#delete-selected-designs');
  remove.textContent = `Eliminar seleccionados (${selected.size})`;
  remove.disabled = !selected.size || busy;
  $('#cancel-design-selection').disabled = busy;
  $('#designs-selection-error').hidden = !error;
  $('#designs-selection-error').textContent = error;
  for (const button of $$('.designs-table [data-delete-design]')) {
    const id = button.dataset.deleteDesign;
    button.hidden = active;
    let checkbox = button.parentElement.querySelector('[data-select-design]');
    if (!checkbox) {
      checkbox = document.createElement('input');
      checkbox.type = 'checkbox';
      checkbox.className = 'design-selection-checkbox';
      checkbox.dataset.selectDesign = id;
      const design = findLoadedDesign(item => item.id === id);
      checkbox.setAttribute('aria-label', `Seleccionar ${design?.title || 'diseño'}`);
      button.after(checkbox);
    }
    checkbox.hidden = !active;
    checkbox.checked = selected.has(id);
    checkbox.disabled = busy;
    button.closest('tr').classList.toggle('is-selected', active && selected.has(id));
  }
}

async function deleteSelectedDesigns() {
  if (designSelection.busy || designCleanupSaving) return;
  const targets = shownDesigns().filter(design => designSelection.selected.has(design.id));
  if (!targets.length || !confirm(`¿Eliminar estos ${targets.length} diseños de la lista? Quedarán excluidos de futuras descargas. No se puede deshacer desde la interfaz.`)) return;
  clearTimeout(designsSearchTimer);
  ++designsRequestSequence; // Ignore any earlier list request that is still in flight.
  designSelection.busy = true;
  designSelection.error = '';
  renderDesignSelection();
  const controls = $$('#view-designs button, #view-designs input, #view-designs select');
  const disabled = controls.map(control => control.disabled);
  controls.forEach(control => { control.disabled = true; });
  const removed = new Set();
  const failed = [];
  try {
    for (const design of targets) {
      try {
        const result = await api(`/api/designs/${encodeURIComponent(design.id)}`, { method: 'DELETE' });
        if (!result.ok && result.error !== 'DESIGN_NOT_FOUND') throw new Error(errorMessage(result.error, result));
        removed.add(design.id);
        designSelection.selected.delete(design.id);
      } catch {
        failed.push(design.title || design.id);
      }
    }
    state.designs.items = state.designs.items.filter(design => !removed.has(design.id));
    state.designs.favoriteItems = (state.designs.favoriteItems || []).filter(design => !removed.has(design.id));
    if (failed.length) designSelection.error = `No se pudieron eliminar: ${failed.join(', ')}. Siguen seleccionados para reintentar.`;
    else designSelection.active = false;
    const refreshed = await loadDesigns(state.designs.page, { preserveSelection: true }).catch(() => false);
    if (!refreshed) {
      designSelection.active = true;
      designSelection.error += ' No se pudo actualizar la lista. Vuelve a cargarla antes de continuar.';
    }
    toast(`${removed.size} diseños eliminados de la lista.${failed.length ? ` ${failed.length} pendientes.` : ''}`);
  } finally {
    designSelection.busy = false;
    controls.forEach((control, index) => { control.disabled = disabled[index]; });
    renderDesigns();
  }
}

$('.designs-table thead').addEventListener('click', async (event) => {
  const button = event.target.closest('[data-design-sort]');
  if (!button) return;
  const key = button.dataset.designSort;
  state.designs.sort = state.designs.sort.key === key
    ? { key, direction: state.designs.sort.direction === 'asc' ? 'desc' : 'asc' }
    : { key, direction: 'asc' };
  await loadDesigns(1);
});

$('#wizard-open-login').addEventListener('click', async () => {
  await openCrealityViewer();
});

$('#wizard-next').addEventListener('click', advanceWizard);
$('#skip-wizard').addEventListener('click', async (event) => {
  event.preventDefault();
  await completeWizard();
});

$('#wizard-test-telegram').addEventListener('click', async () => {
  const saved = await saveWizardTelegram({ requireCredentials: true });
  if (!saved) return;
  const result = await api('/api/telegram/test', { method: 'POST' });
  toast(result.ok ? 'Mensaje enviado.' : result.error);
});

$('#open-login').addEventListener('click', async () => {
  await openCrealityViewer();
});

$('#novnc-link').href = remoteBrowserUrl();
$('#novnc-link').addEventListener('click', async event => {
  event.preventDefault();
  await openCrealityViewer({ preserve: true });
});
$('#security-challenge-open')?.addEventListener('click', () => openCrealityViewer({ preserve: true }));
$('#security-challenge-cancel')?.addEventListener('click', async () => {
  const result = await api('/api/browser/challenge/cancel', { method: 'POST' });
  toast(result.ok ? 'Espera cancelada.' : result.error);
  await pollBrowserChallenge();
});

let challengePollBusy = false;
async function pollBrowserChallenge() {
  if (challengePollBusy) return;
  challengePollBusy = true;
  try {
    const result = await api('/api/browser/status');
    if (!result.ok) return;
    const challenge = result.browser?.challenge;
    const banner = $('#security-challenge-banner');
    if (!banner) return;
    banner.hidden = !challenge?.active;
    $('#security-challenge-message').textContent = challenge?.message || '';
    $('#security-challenge-open').hidden = challenge?.phase !== 'manual';
    $('#close-login').disabled = Boolean(challenge?.active);
  } catch { /* Preserve the last state while the server reconnects. */ }
  finally { challengePollBusy = false; }
}
setInterval(pollBrowserChallenge, 2000);
pollBrowserChallenge();

$('#close-login').addEventListener('click', async () => {
  const result = await api('/api/tasks/creality/login/close', { method: 'POST' });
  toast(result.ok ? result.result.message : (result.message || result.error));
  if (result.ok) {
    profileRefreshAttempted = false;
    state.config.crealityProfile = result.profile || state.config.crealityProfile || {};
    state.config.crealitySession = result.session || { authenticated: true };
    await refresh();
  }
});

$('#save-session').addEventListener('click', async () => {
  if (await saveConfig({ includeSession: true })) toast('Ajustes de sesión guardados.');
});

async function programTool(toggle, save) {
  const previous = toggle.checked;
  toggle.checked = true;
  let saved = false;
  try {
    saved = await save();
    return saved;
  } finally {
    if (!saved) toggle.checked = previous;
  }
}

$('#check-daily-modules').addEventListener('click', async event => {
  const button = event.currentTarget;
  const status = $('#module-check-status');
  button.disabled = true;
  $('#hide-unavailable-modules').disabled = true;
  status.textContent = 'Consultando las tareas diarias de Creality Cloud…';
  try {
    const result = await api('/api/progress/check-modules', { method: 'POST' });
    if (!result.busy && $('#shine-enabled')?.checked) await state.refreshShine?.();
    if (result.ok) await refresh();
    status.textContent = result.busy ? 'Hay una operación en curso. Vuelve a comprobar cuando termine.'
      : result.message || 'No se pudo completar la comprobación.';
  } catch {
    status.textContent = 'No se pudo actualizar la lista de módulos.';
  } finally { button.disabled = false; $('#hide-unavailable-modules').disabled = false; }
});

$('#hide-unavailable-modules').addEventListener('change', async event => {
  const checkbox = event.currentTarget;
  checkbox.disabled = true;
  $('#check-daily-modules').disabled = true;
  try {
    await saveConfig({ hideUnavailableModules: checkbox.checked });
  } catch {
    checkbox.checked = state.config?.hideUnavailableModules !== false;
    toast('No se pudo guardar la preferencia de módulos.');
  } finally { checkbox.disabled = false; $('#check-daily-modules').disabled = false; }
});

async function saveConfig(options = {}) {
  const body = {};

  if (typeof options.hideUnavailableModules === 'boolean') body.hideUnavailableModules = options.hideUnavailableModules;

  if (options.includeSession) {
    body.session = {
      timezone: fields.sessionTimezone.value,
      autoLoginEnabled: fields.sessionAutoLogin.checked
    };
  }

  if (options.includeCreality) {
    if (fields.crealityEnabled.checked && fields.windowStart.value === fields.windowEnd.value) {
      toast(errorMessage('WINDOW_START_EQUALS_END'));
      return false;
    }
    body.creality = {
      enabled: fields.crealityEnabled.checked,
      windowStart: fields.windowStart.value,
      windowEnd: fields.windowEnd.value
    };
  }

  if (options.includeFinishPrint) {
    body.finishPrint = {
      enabled: fields.finishPrintEnabled.checked,
      printerProfiles: finishPrintProfilesFromConfig()
    };
  }

  if (options.includeModels) {
    const requiredMinutes = requiredModelWindowMinutes();
    if (modelWindowDurationMinutes() < requiredMinutes) {
      fields.modelsWindowEnd.value = addMinutesToClock(fields.modelsWindowStart.value, requiredMinutes);
      toast(`Necesitas al menos ${requiredMinutes} minutos de ventana. He ajustado la hora de fin.`);
    }

    body.modelDownloads = {
      enabled: fields.modelsEnabled.checked,
      windowStart: fields.modelsWindowStart.value,
      windowEnd: fields.modelsWindowEnd.value,
      dailyLimit: Number(fields.modelsDailyLimit.value),
      minIntervalMinutes: Number(fields.modelsMinInterval.value),
      cleanupAfterHours: Number(fields.modelsCleanupHours.value),
      prioritizeFavorites: fields.modelsPrioritizeFavorites.checked,
      catalogCategories: state.modelCategories.selected
    };
  }

  if (options.includeComments) {
    const imageDailyLimit = Math.min(5, Math.max(0, Number(fields.commentsImageLimit.value) || 0));
    const textDailyLimit = Math.min(1, Math.max(0, Number(fields.commentsTextLimit.value) || 0));
    const minIntervalMinutes = Math.max(10, Number(fields.commentsMinInterval.value) || 10);
    const requiredMinutes = (Math.min(imageDailyLimit, state.dailyLimits.commentImage ?? 0) + Math.min(textDailyLimit, state.dailyLimits.commentText ?? 1)) * (minIntervalMinutes + 2);
    if (windowDurationMinutes(fields.commentsWindowStart.value, fields.commentsWindowEnd.value) < requiredMinutes) {
      fields.commentsWindowEnd.value = addMinutesToClock(fields.commentsWindowStart.value, requiredMinutes);
      toast(`Necesitas al menos ${requiredMinutes} minutos de ventana. He ajustado la hora de fin.`);
    }
    body.comments = {
      enabled: fields.commentsEnabled.checked,
      windowStart: fields.commentsWindowStart.value,
      windowEnd: fields.commentsWindowEnd.value,
      prioritizeFavorites: fields.commentsPrioritizeFavorites.checked,
      imageDailyLimit,
      textDailyLimit,
      minIntervalMinutes,
      maxUsesPerComment: Math.min(1000, Math.max(1, Math.floor(Number(fields.commentsMaxUses.value) || 50))),
      comments: state.commentDrafts
    };
  }

  if (options.includeMakeNow) {
    body.makeNow = {
      enabled: fields.makeNowEnabled.checked,
      windowStart: fields.makeNowWindowStart.value,
      windowEnd: fields.makeNowWindowEnd.value
    };
  }

  if (options.includeRateMake) {
    body.rateMake = {
      enabled: fields.rateMakeEnabled.checked,
      windowStart: fields.rateMakeWindowStart.value,
      windowEnd: fields.rateMakeWindowEnd.value,
      printerProfileId: fields.rateMakePrinter.value,
      ratingScore: Number(fields.rateMakeScore.value) || 5,
      ratingComments: state.rateMakeComments || []
    };
  }

  if (options.includeModelBoosts) {
    body.modelBoosts = {
      enabled: fields.boostsEnabled.checked,
      windowStart: fields.boostsWindowStart.value,
      windowEnd: fields.boostsWindowEnd.value,
      favoriteOnly: fields.boostsFavoritesOnly.checked
    };
  }

  if (options.includeLikes) {
    if (fields.likesEnabled.checked && !fields.modelsEnabled.checked) {
      fields.likesEnabled.checked = false;
      toast('Activa primero la descarga de diseños.');
      render();
      return false;
    }
    body.modelLikes = {
      enabled: fields.likesEnabled.checked,
      windowStart: fields.likesWindowStart.value,
      windowEnd: fields.likesWindowEnd.value,
      prioritizeFavorites: fields.likesPrioritizeFavorites.checked
    };
  }

  if (options.includeCollections) {
    if (fields.collectionsEnabled.checked && !fields.modelsEnabled.checked) {
      fields.collectionsEnabled.checked = false;
      toast('Activa primero la descarga de diseños.');
      render();
      return false;
    }
    body.modelCollections = {
      enabled: fields.collectionsEnabled.checked,
      windowStart: fields.collectionsWindowStart.value,
      windowEnd: fields.collectionsWindowEnd.value
    };
  }

  if (options.includeTelegram) {
    body.telegram = {
      enabled: fields.telegramEnabled.checked,
      botToken: fields.telegramToken.value,
      chatId: fields.telegramChat.value,
      notifyOnSuccess: fields.notifySuccess.checked,
      notifyOnError: fields.notifyError.checked,
      notifyOnDesignDownload: fields.notifyDesignDownload.checked,
      notifyOnDesignError: fields.notifyDesignError.checked,
      notifyOnModelLike: fields.notifyModelLike.checked,
      notifyOnModelCollection: fields.notifyModelCollection.checked,
      notifyOnModelCollectionError: fields.notifyModelCollectionError.checked,
      notifyOnUploadDesign: fields.notifyUploadDesign.checked,
      notifyOnUploadDesignError: fields.notifyUploadDesignError.checked,
      notifyOnModelLikeError: fields.notifyModelLikeError.checked,
      notifyOnFinishPrint: fields.notifyFinishPrint.checked,
      notifyOnFinishPrintError: fields.notifyFinishPrintError.checked,
      notifyOnComment: fields.notifyComment.checked,
      notifyOnCommentError: fields.notifyCommentError.checked,
      notifyOnCommentLimit: fields.notifyCommentLimit.checked,
      notifyOnCommentScheduleDisabled: fields.notifyCommentScheduleDisabled.checked,
      notifyOnShineComplete: $('#notify-shine-Complete').checked,
      notifyOnShinePrize: $('#notify-shine-Prize').checked,
      notifyOnShineIncomplete: $('#notify-shine-Incomplete').checked,
      notifyOnShineError: $('#notify-shine-Error').checked,
      notifyOnMakeNowToolFull: fields.notifyMakeNowToolFull.checked,
      notifyOnMakeNow: fields.notifyMakeNow.checked,
      notifyOnMakeNowError: fields.notifyMakeNowError.checked,
      notifyOnDesignCompleted: fields.notifyDesignCompleted.checked,
      notifyOnModelBoost: fields.notifyModelBoost.checked,
      notifyOnModelBoostError: fields.notifyModelBoostError.checked,
      notifyOnShopRedemption: fields.notifyShopRedemption.checked,
      notifyOnShopRedemptionError: fields.notifyShopRedemptionError.checked,
      notifyOnShopOrderShipped: fields.notifyShopOrderShipped.checked
    };
  }

  const result = await api('/api/config', { method: 'PATCH', body });
  if (!result.ok) {
    toast(errorMessage(result.error, result));
    render();
    return false;
  }
  state.config = result.config;
  state.nextExecutions = result.nextExecutions || {};
  render();
  maybeShowWizard();
  return true;
}

async function refresh() {
  const result = await api('/api/status');
  if (!result.ok) throw new Error(errorMessage(result.error, result));
  state.config = result.config;
  state.scheduler = result.scheduler || { running: false, runningTask: '' };
  state.nextExecutions = result.nextExecutions || {};
  state.runtimePaths = result.runtimePaths || {};
  state.favoriteProfilesRefreshRunning = result.favoriteProfilesRefreshRunning === true;
  state.favoriteFollowing = result.favoriteFollowing || { running: false };
  state.commentDrafts = structuredClone(result.config.tasks.comments?.comments || []);
  state.dailyCounters = result.dailyCounters || {};
  state.dailyLimits = result.dailyLimits || {};
  state.healthMetrics = result.healthMetrics || {};
  if (result.appVersion) $('#app-version').textContent = result.appVersion;
  state.latestRuns = result.latestRuns || [];
  if (state.logs.page === 1) state.logs.items = state.latestRuns;
  render();
  setFavoriteRefreshButtonLoading(state.favoriteProfilesRefreshRunning);
  if (state.favoriteProfilesRefreshRunning && !favoriteRefreshPollTimer) startFavoriteRefreshPolling();
  if (state.favoriteFollowing.running && !favoriteFollowingPollTimer) pollFavoriteFollowing();
  maybeShowWizard();
  refreshCrealityProfile(result.browser).catch(() => {});
}

async function refreshCrealityProfile(browser = { mode: 'idle' }, { force = false } = {}) {
  if (!force && !state.config?.setup?.assistantCompleted) return;

  const profile = state.config?.crealityProfile || {};
  const updatedAt = Date.parse(profile.updatedAt || '');
  const stale = !Number.isFinite(updatedAt) || Date.now() - updatedAt >= 24 * 60 * 60 * 1000;
  if (profileRefreshAttempted || (!force && !stale) || browser?.mode !== 'idle') return;

  profileRefreshAttempted = true;
  const result = await api('/api/creality/profile/refresh', { method: 'POST' });
  if (!result.ok || !result.profile) {
    profileRefreshAttempted = false;
    return;
  }
  state.config.crealityProfile = result.profile;
  state.config.crealitySession = result.session || state.config.crealitySession || {};
  renderCrealityProfile(result.profile);
  renderFavoriteProfiles(state.config.crealityFavorites || []);
}

function refreshSetupAccountData() {
  if (setupAccountRefreshPromise) return setupAccountRefreshPromise;

  setupAccountRefreshPromise = (async () => {
    await refreshCrealityProfile({ mode: 'idle' }, { force: true });
    await refreshPointsHistory(false, true);
    await refreshShopOrders();
  })().catch(() => {
    profileRefreshAttempted = false;
  }).finally(() => {
    setupAccountRefreshPromise = null;
  });

  return setupAccountRefreshPromise;
}

async function refreshLiveCounters() {
  const result = await api('/api/status');
  if (!result.ok) return;

  state.dailyCounters = result.dailyCounters || {};
  state.dailyLimits = result.dailyLimits || {};
  state.scheduler = result.scheduler || { running: false, runningTask: '' };
  state.nextExecutions = result.nextExecutions || {};
  state.healthMetrics = result.healthMetrics || {};
  if (result.appVersion) $('#app-version').textContent = result.appVersion;
  state.latestRuns = result.latestRuns || [];
  if (state.logs.page === 1) state.logs.items = state.latestRuns;
  state.config.dailyProgress = result.config?.dailyProgress || state.config.dailyProgress;
  state.config.crealityFavorites = result.config?.crealityFavorites || state.config.crealityFavorites || [];
  state.config.crealitySession = result.config?.crealitySession || state.config.crealitySession || {};
  const comments = result.config?.tasks?.comments;
  if (comments) {
    const { lastStatus, lastRunAt, lastMessage } = comments;
    Object.assign(state.config.tasks.comments, { lastStatus, lastRunAt, lastMessage });
    renderLastExecution(fields.commentsLastRun, comments);
  }
  renderNextExecutions();
  renderDailyCounters();
  renderFavoriteProfiles(state.config.crealityFavorites);
  renderCrealityProfile(state.config.crealityProfile || {});
  renderRuns();
  renderHealthSummary();

  if (result.config?.points) {
    state.config.points = result.config.points;
    renderPointsCounter(state.config.points);
    if (!fields.pointsHistoryModal.hidden) renderPointsHistory(state.config.points);
  }
  if (state.activeView === 'schedule') await showSchedulePreview();
  if (state.activeView === 'logs') await loadLogs(state.logs.page);
}

async function loadLogs(page = 1) {
  const requestedPage = Math.max(1, Number(page) || 1);
  const result = await api(`/api/runs?page=${requestedPage}&pageSize=${state.logs.pageSize}`);
  if (!result.ok) {
    toast(errorMessage(result.error, result));
    return;
  }
  state.logs = {
    ...state.logs,
    page: result.page || 1,
    pageSize: result.pageSize || state.logs.pageSize,
    total: result.total || 0,
    totalPages: result.totalPages || 1,
    items: result.items || [],
    browserDiagnostics: result.browserDiagnostics || null
  };
  renderRuns();
}

async function addCommentDraft() {
  const text = fields.commentText.value.trim();
  if (!text) {
    toast('Escribe el texto del comentario.');
    return false;
  }

  const button = $('#add-comment');
  button.disabled = true;
  try {
    const file = fields.commentImage.files?.[0];
    const existingIndex = state.commentDrafts.findIndex((comment) => comment.id === state.commentEditingId);
    const existing = existingIndex >= 0 ? state.commentDrafts[existingIndex] : null;
    let image = existing?.image || null;
    if (file) {
      const allowed = ['image/jpeg', 'image/png', 'image/gif', 'image/webp'];
      if (!allowed.includes(file.type)) throw new Error('Solo se admiten imágenes JPG, PNG, GIF o WebP.');
      const response = await fetch('api/tasks/comments/images', {
        method: 'POST',
        headers: { 'Content-Type': file.type, 'X-File-Name': encodeURIComponent(file.name) },
        body: file
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok || !payload.ok) throw new Error(errorMessage(payload.error, payload));
      image = payload.image;
    }
    if (existing) {
      state.commentDrafts[existingIndex] = { ...existing, text, image };
    } else {
      state.commentDrafts.push({
        id: createClientId('comment'),
        text,
        enabled: true,
        usageCount: 0,
        image
      });
    }
    fields.commentText.value = '';
    fields.commentImage.value = '';
    updateCommentImageName();
    renderCommentDrafts();
    if (existing) collapseCommentComposer();
    return true;
  } catch (error) {
    toast(error.message || 'No se pudo añadir el comentario.');
    return false;
  } finally {
    button.disabled = false;
  }
}

function updateCommentImageName(existingName = '') {
  const name = fields.commentImage.files?.[0]?.name || existingName || 'Sin archivo seleccionado';
  fields.commentImageName.textContent = name;
  fields.commentImageName.title = name;
}

function createClientId(prefix = 'item') {
  if (globalThis.crypto?.randomUUID) return globalThis.crypto.randomUUID();
  if (globalThis.crypto?.getRandomValues) {
    const bytes = new Uint8Array(12);
    globalThis.crypto.getRandomValues(bytes);
    return `${prefix}-${[...bytes].map((value) => value.toString(16).padStart(2, '0')).join('')}`;
  }
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
}

function commentMaxUsesValue(task = state.config?.tasks?.comments) {
  const value = Math.floor(Number(task?.maxUsesPerComment));
  return Number.isFinite(value) && value >= 1 ? Math.min(1000, value) : 50;
}

function commentUsageBadge(comment) {
  const count = Math.max(0, Number(comment.usageCount) || 0);
  const max = Math.min(1000, Math.max(1, Math.floor(Number(fields.commentsMaxUses.value) || commentMaxUsesValue())));
  const reached = count >= max;
  const title = reached
    ? `Usado ${count} veces: ha llegado al límite de ${max}. Si lo vuelves a activar, el contador empieza de 0.`
    : `Usado ${count} de ${max} veces antes de desactivarse.`;
  return `<span class="comment-usage-badge${reached ? ' is-limit' : ''}" title="${escapeHtml(title)}">x${count}/${max}</span>`;
}

async function importCommentFiles() {
  const files = [...(fields.importCommentsFiles.files || [])];
  fields.importCommentsFiles.value = '';
  if (!files.length) return;
  const button = $('#import-comments');
  button.disabled = true;
  try {
    const { items, skipped } = await pairCommentFiles(files, (file) => file.text(), state.commentDrafts);
    const room = Math.max(0, 250 - state.commentDrafts.length);
    if (items.length > room) {
      for (const item of items.splice(room)) skipped.push({ name: item.name, reason: 'La biblioteca admite 250 comentarios.' });
    }
    let imported = 0;
    for (const item of items) {
      let image = null;
      if (item.image) {
        const type = commentImageType(item.image);
        const response = await fetch('api/tasks/comments/images', {
          method: 'POST',
          headers: { 'Content-Type': type, 'X-File-Name': encodeURIComponent(item.image.name) },
          body: item.image
        });
        const payload = await response.json().catch(() => ({}));
        if (!response.ok || !payload.ok) {
          skipped.push({ name: item.image.name, reason: `${errorMessage(payload.error, payload)} Se importa solo el texto.` });
        } else {
          image = payload.image;
        }
      }
      state.commentDrafts.push({ id: createClientId('comment'), text: item.text, enabled: true, usageCount: 0, image });
      imported += 1;
    }
    renderCommentDrafts();
    const withImage = state.commentDrafts.slice(-imported).filter((comment) => comment.image).length;
    const parts = [`${imported} comentario(s) importado(s), ${withImage} con imagen.`];
    if (imported) parts.push('Pulsa Programar para guardarlos.');
    if (skipped.length) {
      parts.push(`Omitidos ${skipped.length}: ${skipped.slice(0, 4).map((entry) => `${entry.name} (${entry.reason})`).join('; ')}${skipped.length > 4 ? '…' : ''}`);
    }
    toast(parts.join(' '));
  } catch (error) {
    toast(error.message || 'No se pudieron importar los comentarios.');
  } finally {
    button.disabled = false;
  }
}

function renderCommentDrafts() {
  fields.commentsList.innerHTML = '';
  if (!state.commentDrafts.length) {
    fields.commentsList.innerHTML = '<p class="muted">Añade al menos un comentario.</p>';
    return;
  }
  for (const comment of state.commentDrafts) {
    const row = document.createElement('div');
    row.className = 'comment-library-item';
    row.innerHTML = `
      <label class="comment-library-toggle" title="Activar o desactivar comentario">
        <input type="checkbox" data-comment-toggle="${escapeHtml(comment.id)}" aria-label="Activar o desactivar comentario" ${comment.enabled !== false ? 'checked' : ''}>
      </label>
      <div class="comment-library-copy">
        <strong title="${escapeHtml(comment.text)}">${escapeHtml(comment.text)}</strong>
        ${comment.image ? `<small title="${escapeHtml(comment.image.name || 'Imagen')}">Imagen: ${escapeHtml(comment.image.name || 'adjunta')}</small>` : '<small>Sin imagen asociada</small>'}
      </div>
      ${commentUsageBadge(comment)}
      <button class="comment-edit-button" type="button" data-comment-edit="${escapeHtml(comment.id)}" title="Editar comentario" aria-label="Editar comentario"><svg viewBox="0 0 512 512" aria-hidden="true"><path d="M410.3 231l11.3-11.3-33.9-33.9-62.1-62.1-33.9-33.9-11.3 11.3-22.6 22.6L58.6 322.9c-10.4 10.4-18 23.3-22.2 37.4L1 480.7c-2.5 8.4-.2 17.5 6.1 23.7s15.3 8.5 23.7 6.1l120.3-35.4c14.1-4.2 27-11.8 37.4-22.2L387.7 253.7 410.3 231zM160 399.4l-9.1 22.7c-4 3.1-8.5 5.4-13.3 6.9L59.4 452l23-78.1c1.4-4.9 3.8-9.4 6.9-13.3l22.7-9.1V384c0 8.8 7.2 16 16 16h32zM485.4 46.1L465.9 26.6C430.5-8.8 373.2-8.8 337.8 26.6l-9.7 9.7-11.3 11.3 33.9 33.9 62.1 62.1 33.9 33.9 11.3-11.3 9.7-9.7c35.4-35.4 35.4-92.7 0-128.1z"></path></svg></button>
      <button class="comment-delete-button" type="button" data-comment-delete="${escapeHtml(comment.id)}" title="Eliminar comentario" aria-label="Eliminar comentario">×</button>
    `;
    fields.commentsList.append(row);
  }
}

function finishPrintProfilesFromConfig() {
  const task = state.config.tasks.finishPrint;
  if (Array.isArray(task.printerProfiles) && task.printerProfiles.length) {
    return structuredClone(task.printerProfiles).filter((profile) => profile.printerName);
  }
  const legacyProfile = {
    id: 'printer-1',
    windowStart: task.windowStart || '08:00',
    windowEnd: task.windowEnd || '20:00',
    dailyLimit: Math.min(10, Math.max(0, Number(task.dailyLimit) || 0)),
    minIntervalMinutes: Math.max(10, Number(task.minIntervalMinutes) || 10),
    printMode: task.printMode || 'random',
    printerName: task.printerName || '',
    printerDeviceId: task.printerDeviceId || '',
    printerDeviceName: task.printerDeviceName || '',
    printerTelemetryId: task.printerTelemetryId || '',
    printerInterName: task.printerInterName || '',
    printerDeviceType: task.printerDeviceType,
    printerImageUrl: task.printerImageUrl || '',
    cloudFiles: task.cloudFiles || [],
    cloudFileRecords: task.cloudFileRecords || [],
    fileUsageCounts: task.fileUsageCounts || {}
  };
  return legacyProfile.printerName ? [legacyProfile] : [];
}

function duplicatePrinterName(name) {
  return [state.finishPrintDiscovery.printers,state.finishPrintStatuses].some(items =>
    (items || []).filter(p => (p.name || p.printerName) === name).length > 1);
}
function knownFinishPrinters() {
  const printers = new Map(finishPrintProfilesFromConfig().map((profile) => [profile.printerName, {
    name: profile.printerName,
    deviceId: profile.printerDeviceId || '',
    deviceName: profile.printerDeviceName || '',
    telemetryId: profile.printerTelemetryId || '',
    printerInterName: profile.printerInterName || '',
    deviceType: profile.printerDeviceType ?? null,
    model: profile.printerModel || '',
    imageUrl: profile.printerImageUrl || ''
  }]));
  for (const printer of state.finishPrintDiscovery.printers) {
    if (printer?.name) printers.set(printer.name, printer);
  }
  for (const printer of state.finishPrintStatuses || []) {
    const known = printers.get(printer.printerName) || {};
    printers.set(printer.printerName, { ...known, name: printer.printerName,
      deviceId: printer.deviceId || known.deviceId, deviceName: printer.deviceName || known.deviceName,
      model: printer.model || known.model, printerInterName: printer.printerInterName || known.printerInterName,
      telemetryId: printer.telemetryId || known.telemetryId });
  }
  return [...printers.values()];
}

async function loadFinishPrinterStatuses({ notify = false } = {}) {
  const button = $('#refresh-finish-printer-status');
  const section = $('#finish-printer-status-section');
  if (!fields.finishPrinterStatusList || section?.hidden || button?.disabled) return;
  if (button) button.disabled = true;
  fields.finishPrinterStatusList.innerHTML = '<p class="muted finish-printer-empty">Consultando el estado de las impresoras...</p>';
  try {
    const result = await apiWhenBrowserAvailable('/api/tasks/finish-print/status', { method: 'POST' }, button);
    if (result.cancelled) return;
    if (!result.ok) {
      fields.finishPrinterStatusList.innerHTML = finishPrinterStatusErrorMarkup(result);
      if (notify) toast(result.message || errorMessage(result.error, result));
      return;
    }
    state.finishPrintStatuses = result.printers || [];
    state.finishPrintDraftProfiles = refreshProfilesFromPrinters(state.finishPrintDraftProfiles, state.finishPrintStatuses);
    const saved = state.config?.tasks?.finishPrint;
    if (saved?.printerProfiles) saved.printerProfiles = refreshProfilesFromPrinters(saved.printerProfiles, state.finishPrintStatuses);
    for (const printer of state.finishPrintStatuses) {
      const identity = resolvePrinter(printer,state.finishPrintDiscovery.printers);
      const known = identity && state.finishPrintDiscovery.printers.find(item => identity.deviceName ? item.deviceName === identity.deviceName : item.name === identity.name);
      if (known) known.name = printer.printerName;
      if (known && printer.telemetryId) known.telemetryId = printer.telemetryId;
      if (known && typeof printer.connected === 'boolean') known.connectionState = printer.connected ? 1 : 0;
      const draft = state.finishPrintDraftProfiles.find(item => item.id && item.id === printer.printerProfileId);
      if (draft && printer.telemetryId) draft.printerTelemetryId = printer.telemetryId;
      if (draft && printer.imageUrl) draft.printerImageUrl = printer.imageUrl;
    }
    renderFinishPrinterStatuses();
    await loadFinishPrinterStatusFiles({ force: notify, button });
    if (notify) toast('Estado de impresoras actualizado.');
  } finally {
    if (button) button.disabled = false;
  }
}

async function loadFinishPrinterStatusFiles({ force = false, button } = {}) {
  const hasInactivePrinter = (state.finishPrintStatuses || []).some((printer) =>
    printer.connected !== false
    && Number(printer.state) === 0
    && !printer.pending
  );
  if (!hasInactivePrinter) return;
  const cached = state.finishPrintStatusFiles;
  if (!force && cached.files.length && !cached.error) return;
  state.finishPrintStatusFiles = { files: cached.files || [], loading: true, error: '' };
  renderFinishPrinterStatuses();
  const result = await apiWhenBrowserAvailable('/api/tasks/finish-print/discover-library', { method: 'POST' }, button);
  if (result.cancelled) {
    state.finishPrintStatusFiles.loading = false;
    renderFinishPrinterStatuses();
    return;
  }
  state.finishPrintStatusFiles = result.ok
    ? { files: result.files || [], loading: false, error: '' }
    : result.error === 'FINISH_PRINT_GCODES_NOT_FOUND'
      ? { files: [], loading: false, error: '' }
      : { files: [], loading: false, error: result.error || 'FINISH_PRINT_GCODE_DISCOVERY_FAILED' };
  renderFinishPrinterStatuses();
}

function finishPrinterStatusErrorMarkup(result) {
  const message = result.message || errorMessage(result.error, result);
  const diagnostics = result.diagnostics;
  if (!diagnostics || typeof diagnostics !== 'object') {
    return `<p class="muted finish-printer-empty">${escapeHtml(message)}</p>`;
  }
  const requests = Array.isArray(diagnostics.observedRequests) ? diagnostics.observedRequests : [];
  const lines = [
    `Código: ${result.error || 'FINISH_PRINT_STATUS_ERROR'}`,
    `Página final: ${diagnostics.pageUrl || 'desconocida'}`,
    `Peticiones API observadas: ${Number(diagnostics.apiRequestCount) || 0}`,
    `Sesión autenticada detectada: ${diagnostics.authenticatedRequestObserved ? 'sí' : 'no'}`,
    `Impresoras guardadas disponibles: ${Number(diagnostics.knownPrinterCount) || 0}`
  ];
  if (requests.length) {
    lines.push('', 'Endpoints observados:');
    for (const request of requests) {
      const methods = Array.isArray(request.methods) && request.methods.length ? request.methods.join(',') : '-';
      const statuses = Array.isArray(request.statuses) && request.statuses.length ? request.statuses.join(',') : '-';
      lines.push(`${methods} ${request.path || '/'} · HTTP ${statuses} · token ${request.hasToken ? 'sí' : 'no'} · usuario ${request.hasUid ? 'sí' : 'no'}`);
    }
  }
  return `<div class="finish-printer-status-diagnostic">
    <p class="muted finish-printer-empty">${escapeHtml(message)}</p>
    <details><summary>Ver datos de diagnóstico</summary><pre>${escapeHtml(lines.join('\n'))}</pre></details>
  </div>`;
}

function renderFinishPrinterStatuses() {
  const printers = state.finishPrintStatuses || [];
  if (!printers.length) {
    fields.finishPrinterStatusList.innerHTML = '<p class="muted finish-printer-empty">No se encontraron impresoras vinculadas.</p>';
    return;
  }
  fields.finishPrinterStatusList.innerHTML = printers.map((printer) => {
    const progress = Math.min(100, Math.max(0, Number(printer.progress) || 0));
    const idle = Number(printer.state) === 0;
    const hasError = printer.state === 3 || Number(printer.printError) > 0 || Boolean(printer.error);
    const successfullyFinished = Number(printer.state) === 2 && !hasError;
    const canKill = Boolean(printer.pending);
    const disconnected = printer.connected === false;
    const canSelectGcode = !printer.pending && !disconnected && idle;
    const stateClass = disconnected
      ? 'is-offline'
      : hasError
      ? 'is-error'
      : printer.active ? 'is-printing' : successfullyFinished ? 'is-success' : 'is-idle';
    const showProgress = printer.active || successfullyFinished;
    const progressMarkup = showProgress
      ? `<span style="width:${progress}%"></span><strong><small>${printer.active ? `Restante: ${escapeHtml(formatDuration(printer.remainingSeconds))}` : 'Finalizada'}</small><b>${Math.round(progress)}%</b></strong>`
      : printer.preparing && !disconnected ? '<em>Esperando al Banco de trabajo</em>' : '<em>Sin impresión en curso</em>';
    const pauseLabel = printer.paused ? 'Reanudar impresión' : 'Pausar impresión';
    const pauseIcon = printer.paused
      ? '<svg viewBox="0 0 448 512" aria-hidden="true"><path d="M424.4 214.7 72.4 6.6C43.8-10.3 0 6.1 0 47.9V464c0 37.5 40.7 60.6 72.4 41.3l352-208c31.4-18.5 31.5-64.1 0-82.6z"/></svg>'
      : '<svg viewBox="0 0 320 512" aria-hidden="true"><path d="M48 64C21.5 64 0 85.5 0 112V400c0 26.5 21.5 48 48 48H96c26.5 0 48-21.5 48-48V112c0-26.5-21.5-48-48-48H48zm176 0c-26.5 0-48 21.5-48 48V400c0 26.5 21.5 48 48 48h48c26.5 0 48-21.5 48-48V112c0-26.5-21.5-48-48-48H224z"/></svg>';
    const imageUrl = safePrinterImageUrl(printer.imageUrl);
    const image = imageUrl
      ? `<img src="${escapeHtml(imageUrl)}" alt="${escapeHtml(printer.printerName)}">`
      : '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 9V2h12v7M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2M6 14h12v8H6z"/></svg>';
    const gen2 = isCxyGen2Printer({ ...knownFinishPrinters().find((item) => item.name === printer.printerName), ...printer });
    const fileLabel = 'G-code';
    const fileState = state.finishPrintStatusFiles;
    const files = finishStatusFilesForPrinter(printer.printerName);
    const selectedFileId = files.some((file) => file.id === state.finishPrintStatusSelections[printer.printerName])
      ? state.finishPrintStatusSelections[printer.printerName]
      : '';
    const lockedGcodeLabel = printer.gcodeName
      || (disconnected ? 'Impresora desconectada' : successfullyFinished ? 'Impresión finalizada' : 'Selector no disponible');
    const selectorEmptyLabel = fileState.loading
      ? 'Buscando G-code compatibles...'
      : fileState.error
        ? 'No se pudieron cargar los G-code'
        : `No hay archivos ${fileLabel} compatibles`;
    const selectorOptions = canSelectGcode
      ? `<option value="">${files.length ? `Selecciona un ${fileLabel}` : selectorEmptyLabel}</option>
        ${files.map((file) => `<option value="${escapeHtml(file.id)}" ${file.id === selectedFileId ? 'selected' : ''}>${escapeHtml(file.name)}</option>`).join('')}`
      : `<option value="">${escapeHtml(lockedGcodeLabel)}</option>`;
    const jobMarkup = `<div class="finish-printer-idle-job">
      <select data-printer-gcode aria-label="Selecciona un ${fileLabel} para ${escapeHtml(printer.printerName)}" ${canSelectGcode && files.length && !fileState.loading ? '' : 'disabled'}>
        ${selectorOptions}
      </select>
    </div>`;
    const canPrint = canSelectGcode && Boolean(selectedFileId);
    return `<article class="finish-printer-status-card ${stateClass}" data-printer-name="${escapeHtml(printer.printerName)}">
      <div class="finish-printer-image">${image}</div>
      <div class="finish-printer-status-content">
        <div class="finish-printer-status-heading">
          <div class="finish-printer-status-title"><h4>${escapeHtml(printer.printerName)}</h4>${gen2 ? '<span class="finish-printer-state">Gen2</span>' : ''}<span class="finish-printer-state">${disconnected ? 'Desconectado' : printer.connected === true ? 'En línea' : 'Conexión desconocida'}</span><span class="finish-printer-state" ${disconnected ? 'hidden' : ''}>${escapeHtml(`${printer.stateLabel || 'No disponible'}${printer.awaitingDeviceConfirmation ? ' · ' + printer.statusMessage : printer.pending && !printer.active && !printer.preparing ? ' · verificación pendiente' : ''}`)}</span>${hasError ? '<button class="finish-printer-error-badge" type="button" data-printer-error title="Ver detalle del error">Error</button>' : ''}</div>
          <div class="finish-printer-progress ${showProgress ? '' : 'is-empty'}" ${showProgress ? `role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${progress}"` : 'role="status"'}>${progressMarkup}</div>
        </div>
        <div class="finish-printer-operation-row">
          ${jobMarkup}
          <div class="finish-printer-status-actions">
            <button class="icon-action-button finish-printer-print" type="button" data-printer-print title="Imprimir ahora" aria-label="Imprimir ahora" ${canPrint ? '' : 'disabled'}><svg viewBox="0 0 512 512" aria-hidden="true"><path d="M256 0 32 128v256l224 128 224-128V128L256 0zm0 64 160 91-160 91-160-91L256 64zm-160 147 128 73v137L96 348V211zm192 73 128-73v137l-128 73V284z"/></svg></button>
            <button class="secondary icon-action-button finish-printer-pause" type="button" data-printer-control="${printer.paused ? 'resume' : 'pause'}" title="${pauseLabel}" aria-label="${pauseLabel}" ${printer.canPause ? '' : 'disabled'}>${pauseIcon}</button>
            <button class="icon-action-button finish-printer-stop" type="button" data-printer-control="stop" title="Detener impresión" aria-label="Detener impresión" ${printer.canStop ? '' : 'disabled'}><svg viewBox="0 0 448 512" aria-hidden="true"><path d="M0 96C0 43 43 0 96 0H352c53 0 96 43 96 96V416c0 53-43 96-96 96H96c-53 0-96-43-96-96V96z"/></svg></button>
            <button class="icon-action-button finish-printer-kill" type="button" data-printer-control="kill" title="Eliminar proceso bloqueado" aria-label="Eliminar proceso bloqueado" ${canKill ? '' : 'disabled'}><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2a9 9 0 0 0-9 9c0 3.2 1.7 6.1 4.5 7.7V22h3v-2h3v2h3v-3.3A8.9 8.9 0 0 0 21 11a9 9 0 0 0-9-9Zm-3 12a2 2 0 1 1 0-4 2 2 0 0 1 0 4Zm6 0a2 2 0 1 1 0-4 2 2 0 0 1 0 4Zm-4.5 3 1.5-2 1.5 2h-3Z"/></svg></button>
          </div>
        </div>
      </div>
    </article>`;
  }).join('');
}

function finishStatusFilesForPrinter(printerName) {
  const sources = state.finishPrintStatusFiles.files || [];
  const files = new Map();
  for (const source of sources) {
    if (!source || typeof source !== 'object') continue;
    if (source.kind === '3mf' || /^3mf:/i.test(String(source.id || ''))) continue;
    const id = String(source.id || source.gcodeId || '').trim();
    const name = String(source.name || source.fileName || '').trim();
    if (id && /\.gcode$/i.test(name) && !files.has(id)) files.set(id, { ...source, id, name });
  }
  return [...files.values()];
}

function safePrinterImageUrl(value) {
  try {
    const url = new URL(String(value || ''));
    return ['http:', 'https:'].includes(url.protocol) ? url.href : '';
  } catch {
    return '';
  }
}

async function handleFinishPrinterStatusAction(event) {
  const errorBadge = event.target.closest('[data-printer-error]');
  if (errorBadge) {
    const card = errorBadge.closest('[data-printer-name]');
    const printer = state.finishPrintStatuses.find((item) => item.printerName === card?.dataset.printerName);
    if (printer) openPrinterErrorModal(printer);
    return;
  }
  const printButton = event.target.closest('[data-printer-print]');
  if (printButton) {
    if (printButton.disabled) return;
    const card = printButton.closest('[data-printer-name]');
    const printerName = card?.dataset.printerName || '';
    const fileId = card?.querySelector('[data-printer-gcode]')?.value || '';
    if (duplicatePrinterName(printerName)) return toast('Hay varias impresoras con ese nombre. Asigna nombres distintos en Creality y actualiza.');
    const printer = knownFinishPrinters().find((item) => item.name === printerName);
    const file = finishStatusFilesForPrinter(printerName).find((item) => item.id === fileId);
    if (!printer || !file) return toast('Selecciona un archivo G-code.');
    await sendSelectedFinishPrint(printer, file, printButton, { refreshStatus: true });
    return;
  }
  const button = event.target.closest('[data-printer-control]');
  if (!button || button.disabled) return;
  const card = button.closest('[data-printer-name]');
  const printerName = card?.dataset.printerName || '';
  if (duplicatePrinterName(printerName)) return toast('No se puede identificar la impresora por su nombre. Revisa el Banco de trabajo.');
  const action = button.dataset.printerControl;
  const labels = { pause: 'pausar', resume: 'reanudar', stop: 'detener', kill: 'eliminar el proceso pendiente de' };
  const warning = action === 'kill'
    ? `¿Quieres eliminar el proceso pendiente de ${printerName}? Se comprobará que la impresión haya terminado y se liberará su envío guardado. No se enviará ninguna orden de parada.`
    : `¿Quieres ${labels[action]} la impresión de ${printerName}?`;
  if (!confirm(warning)) return;
  button.disabled = true;
  try {
    const result = await api('/api/tasks/finish-print/control', {
      method: 'POST',
      body: { printerName, action }
    });
    toast(result.ok
      ? action === 'kill'
        ? 'Proceso pendiente eliminado y cola de impresiones desbloqueada.'
        : action === 'stop'
        ? `Impresión detenida${result.releasedPending ? ' y bloqueo liberado' : ''}.`
        : `Impresión ${action === 'pause' ? 'pausada' : 'reanudada'}.`
      : result.message || errorMessage(result.error, result));
    if (result.ok) await loadFinishPrinterStatuses();
  } finally {
    button.disabled = false;
  }
}

function handleFinishPrinterStatusChange(event) {
  const select = event.target.closest('[data-printer-gcode]');
  if (!select) return;
  const card = select.closest('[data-printer-name]');
  const printerName = card?.dataset.printerName || '';
  state.finishPrintStatusSelections[printerName] = select.value;
  const button = card?.querySelector('[data-printer-print]');
  if (button) button.disabled = !select.value;
}

function openPrinterErrorModal(printer) {
  const code = Number(printer.printError) > 0 ? String(printer.printError) : String(printer.error || 'No disponible');
  const reportedDetail = String(printer.printErrorDetail || printer.error || '').trim();
  const hasDescription = reportedDetail && !/^Código de error:/i.test(reportedDetail);
  const stateLabel = printer.stateLabel || 'No disponible';
  const summary = hasDescription
    ? reportedDetail
    : Number(printer.state) === 2
      ? 'La impresión figura como finalizada, pero Creality Cloud también ha comunicado una incidencia.'
      : 'La impresora ha comunicado una incidencia durante la impresión.';
  const guidance = hasDescription
    ? 'Revisa la pantalla de la impresora antes de continuar o enviar otro trabajo.'
    : `Creality Cloud solo ha devuelto el código técnico ${code}, sin una descripción de la causa. Revisa la pantalla de la impresora o el Banco de trabajo para identificarla.`;
  const details = [
    `Código técnico: ${code}`,
    `Estado interno: ${stateLabel} (${printer.state ?? '-'})`,
    `G-code: ${printer.gcodeName || 'No disponible'}`,
    `ID de impresión: ${printer.printId || 'No disponible'}`,
    `Última telemetría: ${printer.diagnostics?.lastTelemetryUpdate || 'No disponible'}`
  ];
  fields.printerErrorName.textContent = printer.printerName || 'Impresora';
  fields.printerErrorMessage.textContent = summary;
  fields.printerErrorGuidance.textContent = guidance;
  fields.printerErrorState.textContent = stateLabel;
  fields.printerErrorGcode.textContent = printer.gcodeName || 'No disponible';
  fields.printerErrorObserved.textContent = formatPrinterTelemetryTime(printer.diagnostics?.lastTelemetryUpdate);
  fields.printerErrorDetails.textContent = details.join('\n');
  fields.printerErrorModal.hidden = false;
}

function formatPrinterTelemetryTime(value) {
  const numeric = Number(value);
  if (!Number.isFinite(numeric) || numeric <= 0) return 'No disponible';
  const milliseconds = numeric < 1e12 ? numeric * 1000 : numeric;
  return formatDate(milliseconds);
}

function closePrinterErrorModal() {
  fields.printerErrorModal.hidden = true;
}

async function sendSelectedFinishPrint(printer, file, button, { refreshStatus = false } = {}) {
  button.disabled = true;
  toast(`Enviando ${file.name} a ${printer.name}...`);
  try {
    const result = await api('/api/tasks/finish-print/run-selected', {
      method: 'POST',
      body: { printer, file }
    });
    if (result.pendingPrint) {
      const { device, startedAt, nonce } = result.pendingPrint;
      if (confirm(`Hay un envío pendiente del ${formatDate(startedAt)} en ${printer.name}. ¿Has comprobado en el Banco de trabajo que esta impresora no tiene trabajos activos ni en cola y quieres cerrar esa reserva?`)) {
        const closed = await api('/api/tasks/finish-print/dismiss-pending', { method: 'POST', body: { device, nonce, confirmed: true } });
        toast(closed.message || 'No se pudo cerrar la reserva.');
      }
      return;
    }
    toast(result.ok
      ? result.message || 'Trabajo de impresión iniciado.'
      : result.message || errorMessage(result.error, result));
    if (result.ok) {
      await refresh();
      if (refreshStatus) await loadFinishPrinterStatuses();
    }
  } finally {
    button.disabled = false;
  }
}

function addFinishPrinterProfile() {
  state.finishPrintDraftProfiles = collectFinishPrinterProfiles();
  const printerName = fields.finishPrintSetup.querySelector('[data-finish-printer-picker]')?.value || '';
  if (!printerName) {
    toast('Selecciona una impresora para añadir su programación.');
    return;
  }
  const existing = state.finishPrintDraftProfiles.find((profile) => profile.printerName === printerName);
  if (existing) {
    const card = [...fields.finishPrintSetup.querySelectorAll('.finish-printer-profile')]
      .find((item) => item.dataset.printerProfileId === existing.id);
    card?.querySelector('.finish-gcode-search')?.focus();
    return;
  }
  const printer = state.finishPrintDiscovery.printers.find((item) => item.name === printerName) || {};
  if (finishPrinterIsOffline(printer)) return toast('La impresora está desconectada.');
  state.finishPrintDraftProfiles.push({
    id: `printer-${crypto.randomUUID?.() || `${Date.now()}-${Math.random().toString(16).slice(2)}`}`,
    windowStart: '08:00',
    windowEnd: '20:00',
    dailyLimit: 10,
    minIntervalMinutes: 10,
    printMode: 'random',
    printerName,
    printerDeviceId: printer.deviceId || '',
    printerDeviceName: printer.deviceName || '',
    printerTelemetryId: printer.telemetryId || '',
    printerInterName: printer.printerInterName || '',
    printerModel: printer.model || '',
    printerDeviceType: printer.deviceType ?? null,
    printerImageUrl: printer.imageUrl || '',
    cloudFiles: [],
    cloudFileRecords: [],
    fileUsageCounts: {}
  });
  state.finishPrintPrinterPicker = '';
  fields.finishPrintSetup.hidden = false;
  $('#toggle-finish-print-setup').setAttribute('aria-expanded', 'true');
  renderFinishPrinterProfiles();
}

function finishPrinterIsOffline(printer) {
  if (printer.connectionState != null) return Number(printer.connectionState) === 0;
  const status = state.finishPrintStatuses?.find((item) => printer.deviceId
    ? String(item.deviceId) === String(printer.deviceId) : item.printerName === printer.name);
  return status?.connected === false;
}

function renderFinishPrinterProfiles() {
  const profiles = state.finishPrintDraftProfiles;
  const statusSection = $('#finish-printer-status-section');
  if (statusSection) statusSection.hidden = profiles.length === 0;
  const configuredNames = new Set(profiles.map((profile) => profile.printerName));
  const available = new Map(state.finishPrintDiscovery.printers.map(printer => [printer.name, printer]));
  const names = new Set([...available.keys(), ...configuredNames]);
  const disabled = name => duplicatePrinterName(name) || (!configuredNames.has(name) && finishPrinterIsOffline(available.get(name)));
  if (!names.has(state.finishPrintPrinterPicker) || disabled(state.finishPrintPrinterPicker)) {
    state.finishPrintPrinterPicker = '';
  }
  const options = [
    '<option value="">Selecciona una impresora</option>',
    ...[...names].map(name => {
      const suffix = duplicatePrinterName(name) ? ' · Nombre duplicado' : configuredNames.has(name) ? ' (programada)' : disabled(name) ? ' · Desconectado' : '';
      return `<option value="${escapeHtml(name)}" ${name === state.finishPrintPrinterPicker ? 'selected' : ''} ${disabled(name) ? 'disabled' : ''}>${escapeHtml(name + suffix)}</option>`;
    })
  ].join('');
  const schedules = profiles.length
    ? profiles.map((profile) => finishPrinterProfileMarkup(profile)).join('')
    : '<p class="muted finish-printer-empty">Añade una impresora para configurar sus G-code y su programación.</p>';
  fields.finishPrintSetup.innerHTML = `<div class="finish-printer-toolbar">
    <label class="inline-setting-field finish-printer-select-field">
      <span>Listado de impresoras</span>
      <select data-finish-printer-picker>${options}</select>
    </label>
    <div class="finish-printer-toolbar-actions">
      <button class="secondary icon-action-button finish-printer-add" type="button" data-finish-profile-action="add" title="Añadir o editar programación" aria-label="Añadir o editar programación"><svg viewBox="0 0 448 512" aria-hidden="true"><path d="M256 80c0-17.7-14.3-32-32-32s-32 14.3-32 32V224H48c-17.7 0-32 14.3-32 32s14.3 32 32 32H192V432c0 17.7 14.3 32 32 32s32-14.3 32-32V288H400c17.7 0 32-14.3 32-32s-14.3-32-32-32H256V80z"/></svg></button>
      <button class="secondary icon-action-button" type="button" data-finish-profile-action="discover-printers" title="Actualizar impresoras" aria-label="Actualizar impresoras"><svg viewBox="0 0 512 512" aria-hidden="true"><path d="M105.1 202.6c7.7-21.8 20.2-42.3 37.8-59.8c62.5-62.5 163.8-62.5 226.3 0L386.3 160H352c-17.7 0-32 14.3-32 32s14.3 32 32 32H463.5c17.7 0 32-14.3 32-32V80c0-17.7-14.3-32-32-32s-32 14.3-32 32v35.2L414.4 97.6c-87.5-87.5-229.3-87.5-316.8 0C73.2 122 55.6 150.7 44.8 181.4c-5.9 16.7 2.9 34.9 19.5 40.8s34.9-2.9 40.8-19.6zM39 289.3c-5 1.5-9.8 4.2-13.7 8.2c-4 4-6.7 8.8-8.1 14c-.8 2.9-1.2 5.9-1.2 8.9V432c0 17.7 14.3 32 32 32s32-14.3 32-32V396.9l17.6 17.5c87.5 87.4 229.3 87.4 316.7 0c24.4-24.4 42.1-53.1 52.9-83.8c5.9-16.7-2.9-34.9-19.5-40.8s-34.9 2.9-40.8 19.5c-7.7 21.8-20.2 42.3-37.8 59.8c-62.5 62.5-163.8 62.5-226.3 0L125.6 352H160c17.7 0 32-14.3 32-32s-14.3-32-32-32H48.4c-3.2 0-6.4 .5-9.4 1.3z"/></svg></button>
      <a class="button-like secondary icon-action-button" href="https://www.crealitycloud.com/es/workbench-beta/?type=1" target="_blank" rel="noopener noreferrer" title="Abrir Banco de trabajo" aria-label="Abrir Banco de trabajo"><svg viewBox="0 0 512 512" aria-hidden="true"><path d="M78.6 5C69.1-2.4 55.6-1.5 47 7L7 47c-8.5 8.5-9.4 22-2.1 31.6l80 104c4.5 5.9 11.6 9.4 19 9.4h54.1l109 109c-14.7 29-10 65.4 14.3 89.6l112 112c12.5 12.5 32.8 12.5 45.3 0l64-64c12.5-12.5 12.5-32.8 0-45.3l-112-112c-24.2-24.2-60.6-29-89.6-14.3l-109-109v-54.1c0-7.5-3.5-14.5-9.4-19L78.6 5zM19.9 396.1C7.2 408.8 0 426.1 0 444.1C0 481.6 30.4 512 67.9 512c18 0 35.3-7.2 48-19.9L233.7 374.3c-7.8-20.9-9-43.6-3.6-65.1l-61.7-61.7L19.9 396.1zM512 144c0-10.5-1.1-20.7-3.2-30.5c-2.4-11.2-16.1-14.1-24.2-6l-58.3 58.3-45.2-7.5-7.5-45.2 58.3-58.3c8.1-8.1 5.2-21.8-6-24.2C278.7 1.1 268.5 0 258 0c-54.7 0-102.2 30.4-126.6 75.2l42.3 55c6 7.8 9.3 17.4 9.3 27.2v12.9l65.2 65.2c14.6-8.5 31.5-13.5 49.6-13.5c6.5 0 12.8 .6 19 1.8l10.8-10.8C374.6 232.6 512 199.2 512 144z"/></svg></a>
    </div>
  </div>
  <div class="finish-printer-profiles">${schedules}</div>
  <div class="finish-print-program-footer">
    <button id="save-finish-print-setup" type="button" data-finish-profile-action="save"><svg viewBox="0 0 512 512" aria-hidden="true"><path d="M256 512A256 256 0 1 0 256 0a256 256 0 1 0 0 512zM232 120c0-13.3 10.7-24 24-24s24 10.7 24 24V243.2l71.1 47.4c11 7.4 14 22.3 6.7 33.3s-22.3 14-33.3 6.7l-81.8-54.5c-6.7-4.5-10.7-12-10.7-20V120z"/></svg><span>Programar</span></button>
  </div>`;
}

function finishPrinterProfileMarkup(profile) {
  const availableFiles = [...new Map([
    ...(profile.availableFiles || []),
    ...(profile.cloudFileRecords?.length ? profile.cloudFileRecords : profile.cloudFiles || [])
  ].filter((file) => typeof file === 'string' ? /\.gcode$/i.test(file)
    : file.kind !== '3mf' && !/^3mf:/i.test(String(file.id || '')) && /\.gcode$/i.test(file.name || ''))
    .map((file) => [typeof file === 'string' ? file : file.id, file])).values()];
  const selectedRecords = profile.cloudFileRecords?.length ? profile.cloudFileRecords : profile.cloudFiles || [];
  const selected = new Set(selectedRecords
    .flatMap((file) => typeof file === 'string' ? [file] : [String(file.id || ''), String(file.name || '')]));
  const quantities = new Map(selectedRecords.flatMap((file) => typeof file === 'string'
    ? [[file, 1]]
    : [[String(file.id || ''), Math.max(1, Number(file.quantity) || 1)], [String(file.name || ''), Math.max(1, Number(file.quantity) || 1)]]));
  const orderedFiles = availableFiles.map((file, index) => ({ file, index })).sort((left, right) => {
    const leftRecord = typeof left.file === 'string' ? { id: '', name: left.file } : left.file;
    const rightRecord = typeof right.file === 'string' ? { id: '', name: right.file } : right.file;
    const leftSelected = selected.has(String(leftRecord.id || '')) || selected.has(String(leftRecord.name || ''));
    const rightSelected = selected.has(String(rightRecord.id || '')) || selected.has(String(rightRecord.name || ''));
    return Number(rightSelected) - Number(leftSelected) || left.index - right.index;
  }).map(({ file }) => file);
  const files = orderedFiles.length
    ? orderedFiles.map((file) => finishFileOptionMarkup(file, selected, quantities, profile)).join('')
    : '<p class="muted">No hay archivos sincronizados.</p>';
  const printMode = ['quantities', 'ordered', 'random'].includes(profile.printMode) ? profile.printMode : 'random';
  return `<article class="finish-printer-profile" data-printer-profile-id="${escapeHtml(profile.id)}" data-printer-name="${escapeHtml(profile.printerName)}">
    <div class="finish-printer-profile-heading">
      <h4>${escapeHtml(profile.printerName)}</h4>
      <div class="finish-printer-profile-actions">
        <button class="finish-gcode-search" type="button" data-finish-profile-action="discover-files"><span>Buscar GCODE</span></button>
        <label class="finish-print-mode-field"><span>Modo</span><select data-finish-profile-field="printMode"><option value="quantities" ${printMode === 'quantities' ? 'selected' : ''}>Cantidades</option><option value="ordered" ${printMode === 'ordered' ? 'selected' : ''}>En orden</option><option value="random" ${printMode === 'random' ? 'selected' : ''}>Aleatorio</option></select></label>
        <a class="button-like secondary icon-action-button" href="https://www.crealitycloud.com/es/flowslicer/project?tab=gcode" target="_blank" rel="noopener noreferrer" title="Abrir archivos G-code" aria-label="Abrir archivos G-code"><svg viewBox="0 0 512 512" aria-hidden="true"><path d="M64 0C28.7 0 0 28.7 0 64V448c0 35.3 28.7 64 64 64H448c35.3 0 64-28.7 64-64V160H384c-17.7 0-32-14.3-32-32V0H64zM384 0V128H512L384 0z"/></svg></a>
        <button class="icon-action-button finish-printer-remove" type="button" data-finish-profile-action="remove" title="Eliminar programación" aria-label="Eliminar programación"><svg viewBox="0 0 448 512" aria-hidden="true"><path d="M135.2 17.7L128 32H32C14.3 32 0 46.3 0 64S14.3 96 32 96H416c17.7 0 32-14.3 32-32S433.7 32 416 32H320l-7.2-14.3C307.4 6.8 296.3 0 284.2 0H163.8c-12.1 0-23.2 6.8-28.6 17.7zM416 128H32L53.2 467c1.6 25.3 22.6 45 48 45H346.8c25.4 0 46.5-19.7 48-45L416 128z"/></svg></button>
      </div>
    </div>
    <div class="setup-control-row">
      <div class="finish-files-list">${files}</div>
    </div>
    <div class="finish-print-schedule-config">
      <div class="form-grid finish-print-schedule-grid">
        <label class="inline-setting-field time-control-field"><span>Desde las</span><input data-finish-profile-field="windowStart" type="time" value="${escapeHtml(profile.windowStart || '08:00')}"></label>
        <label class="inline-setting-field time-control-field"><span>Hasta las</span><input data-finish-profile-field="windowEnd" type="time" value="${escapeHtml(profile.windowEnd || '20:00')}"></label>
      </div>
      <div class="form-grid finish-print-schedule-grid finish-print-schedule-values">
        <label class="inline-setting-field time-control-field"><span>Impresiones por día</span><input data-finish-profile-field="dailyLimit" type="number" min="0" max="10" value="${Math.min(10, Math.max(0, Number(profile.dailyLimit) || 0))}"></label>
        ${Number(profile.dailyLimit) === 0 ? '<small class="muted">Con 0 impresiones al día este perfil no se ejecutará.</small>' : ''}
        <label class="inline-setting-field time-control-field"><span>Intervalo mínimo (min)</span><input data-finish-profile-field="minIntervalMinutes" type="number" min="10" value="${Math.max(10, Number(profile.minIntervalMinutes) || 10)}"></label>
      </div>
      <p class="muted">Objetivo total diario. Se descuentan las impresiones ya recompensadas hoy en tu cuenta de Creality Cloud.</p>
    </div>
  </article>`;
}

function finishFileOptionMarkup(file, selected, quantities, profile) {
  const record = typeof file === 'string' ? { id: '', name: file, printTime: 0 } : file;
  const name = String(record?.name || '').trim();
  if (!name) return '';
  const usageCount = Math.max(0, Number(profile.fileUsageCounts?.[record.id] ?? profile.fileUsageCounts?.[name]) || 0);
  const printTime = Math.max(0, Number(record.printTime) || 0);
  const quantity = Math.min(99, Math.max(1, Number(quantities.get(String(record.id || '')) ?? quantities.get(name)) || 1));
  const quantityControl = profile.printMode === 'quantities'
    ? `<div class="finish-file-quantity" aria-label="Cantidad de impresiones"><button type="button" data-finish-profile-action="quantity-decrement" aria-label="Reducir cantidad">−</button><strong data-file-quantity>${quantity}</strong><button type="button" data-finish-profile-action="quantity-increment" aria-label="Aumentar cantidad">+</button></div>`
    : '';
  return `<label class="finish-file-option"><input type="checkbox" data-file-id="${escapeHtml(record.id || '')}" data-file-name="${escapeHtml(name)}" data-print-time="${printTime}" ${selected.has(String(record.id || '')) || selected.has(name) ? 'checked' : ''}><span title="${escapeHtml(name)}">${escapeHtml(name)}</span>${quantityControl}<strong class="finish-file-time">${printTime ? formatGcodeDuration(printTime) : '--'}</strong><strong class="finish-file-usage ${usageCount < 50 ? 'is-low' : usageCount <= 100 ? 'is-medium' : 'is-high'}">x${usageCount}</strong></label>`;
}

function collectFinishPrinterProfiles() {
  return $$('.finish-printer-profile').map((card) => {
    const previous = state.finishPrintDraftProfiles.find((profile) => profile.id === card.dataset.printerProfileId) || {};
    const printerName = card.dataset.printerName || previous.printerName || '';
    const match = resolvePrinter({...previous,printerName},state.finishPrintDiscovery.printers);
    const printer = (match && state.finishPrintDiscovery.printers.find(item =>
      match.deviceName ? item.deviceName === match.deviceName : item.name === match.name)) || previous;
    const cloudFileRecords = Array.from(card.querySelectorAll('.finish-files-list input:checked')).map((input) => ({
      ...[...(previous.availableFiles || []), ...(previous.cloudFileRecords || [])].find((file) => file.id === input.dataset.fileId),
      id: input.dataset.fileId || '',
      name: input.dataset.fileName || '',
      printTime: Math.max(0, Number(input.dataset.printTime) || 0),
      quantity: Math.min(99, Math.max(1, Number(input.closest('.finish-file-option')?.querySelector('[data-file-quantity]')?.textContent) || 1))
    })).filter((file) => file.id && file.name);
    return {
      ...previous,
      id: card.dataset.printerProfileId,
      printerName,
      printerDeviceId: printer.deviceId || printer.printerDeviceId || '',
      printerDeviceName: printer.deviceName || printer.printerDeviceName || '',
      printerTelemetryId: printer.telemetryId || printer.printerTelemetryId || '',
      printerInterName: printer.printerInterName || '',
      printerModel: printer.model || printer.printerModel || '',
      printerDeviceType: printer.deviceType ?? printer.printerDeviceType ?? null,
      printerImageUrl: printer.imageUrl || printer.printerImageUrl || '',
      windowStart: card.querySelector('[data-finish-profile-field="windowStart"]').value,
      windowEnd: card.querySelector('[data-finish-profile-field="windowEnd"]').value,
      dailyLimit: Number(card.querySelector('[data-finish-profile-field="dailyLimit"]').value),
      minIntervalMinutes: Number(card.querySelector('[data-finish-profile-field="minIntervalMinutes"]').value),
      printMode: card.querySelector('[data-finish-profile-field="printMode"]')?.value || previous.printMode || 'random',
      cloudFiles: cloudFileRecords.map((file) => file.name),
      cloudFileRecords,
      discoveryUpdatedAt: previous.discoveryUpdatedAt || ''
    };
  });
}

async function handleFinishPrintProfileAction(event) {
  const button = event.target.closest('[data-finish-profile-action]');
  if (!button) return;
  const action = button.dataset.finishProfileAction;
  if (action === 'add') {
    addFinishPrinterProfile();
    return;
  }
  if (action === 'save') {
    await programTool(fields.finishPrintEnabled, saveFinishPrinterProfiles);
    return;
  }
  if (action === 'discover-printers') {
    state.finishPrintDraftProfiles = collectFinishPrinterProfiles();
    button.disabled = true;
    const result = await apiWhenBrowserAvailable('/api/tasks/finish-print/discover-printers', { method: 'POST' }, button);
    button.disabled = false;
    if (result.cancelled) return;
    if (!result.ok) return toast(result.message || errorMessage(result.error, result));
    state.finishPrintDiscovery.printers = result.printers || [];
    state.finishPrintDraftProfiles = refreshProfilesFromPrinters(state.finishPrintDraftProfiles, state.finishPrintDiscovery.printers);
    renderFinishPrinterProfiles();
    return toast(`${result.printers.length} impresora(s) encontrada(s).`);
  }
  const card = button.closest('.finish-printer-profile');
  const id = card?.dataset.printerProfileId;
  state.finishPrintDraftProfiles = collectFinishPrinterProfiles();
  const profile = state.finishPrintDraftProfiles.find((item) => item.id === id);
  if (action === 'remove') {
    state.finishPrintDraftProfiles = state.finishPrintDraftProfiles.filter((item) => item.id !== id);
    renderFinishPrinterProfiles();
    return;
  }
  if (action === 'quantity-decrement' || action === 'quantity-increment') {
    event.preventDefault();
    event.stopPropagation();
    const quantityNode = button.closest('.finish-file-quantity')?.querySelector('[data-file-quantity]');
    if (!quantityNode) return;
    const delta = action === 'quantity-increment' ? 1 : -1;
    quantityNode.textContent = String(Math.min(99, Math.max(1, Number(quantityNode.textContent) + delta)));
    state.finishPrintDraftProfiles = collectFinishPrinterProfiles();
    return;
  }
  button.disabled = true;
  if (action === 'discover-files') {
    if (!profile?.printerName) {
      button.disabled = false;
      return toast('Selecciona primero una impresora.');
    }
    const result = await apiWhenBrowserAvailable('/api/tasks/finish-print/discover-files', {
      method: 'POST',
      body: {
        profileId: profile.id,
        printerName: profile.printerName,
        deviceName: profile.printerDeviceName,
        printerInterName: profile.printerInterName,
        deviceType: profile.printerDeviceType
      }
    }, button);
    button.disabled = false;
    if (result.cancelled) return;
    if (!result.ok) return toast(result.message || errorMessage(result.error, result));
    state.finishPrintDraftProfiles = collectFinishPrinterProfiles();
    const currentProfile = state.finishPrintDraftProfiles.find((item) => item.id === id);
    if (!currentProfile) return;
    const discovered = result.files || [];
    const discoveredIds = new Set(discovered.map((file) => file.id));
    currentProfile.availableFiles = [
      ...discovered,
      ...currentProfile.cloudFileRecords.filter((file) => !discoveredIds.has(file.id))
    ];
    currentProfile.discoveryUpdatedAt = new Date().toISOString();
    renderFinishPrinterProfiles();
    return toast(result.catalog?.message || `${result.files.length} archivo(s) G-code encontrado(s).`);
  }
}

function handleFinishPrintProfileChange(event) {
  const picker = event.target.closest('[data-finish-printer-picker]');
  if (picker) {
    state.finishPrintPrinterPicker = picker.value;
    return;
  }
  if (event.target.matches('[data-finish-profile-field="printMode"], .finish-file-option input[type="checkbox"]')) {
    state.finishPrintDraftProfiles = collectFinishPrinterProfiles();
    renderFinishPrinterProfiles();
  }
}

async function saveFinishPrinterProfiles() {
  const profiles = collectFinishPrinterProfiles();
  if (profiles.some((profile) => !profile.printerName)) {
    toast('Selecciona una impresora en todos los bloques.');
    return false;
  }
  if (new Set(profiles.map((profile) => profile.printerName)).size !== profiles.length) {
    toast('Cada impresora solo puede aparecer en un bloque.');
    return false;
  }
  for (const profile of profiles) {
    const records = profile.cloudFileRecords || [];
    if (fields.finishPrintEnabled.checked && profile.dailyLimit > 0 && !records.length) {
      toast(`Selecciona al menos un archivo G-code para ${profile.printerName}.`);
      return false;
    }
    const durations = records.map((file) => Math.ceil(Math.max(0, Number(file.printTime) || 0) / 60)).filter(Boolean);
    const required = profile.dailyLimit * ((durations.length ? Math.max(...durations) : 10) + profile.minIntervalMinutes + 5);
    if (required > 1440) {
      toast(`La programación de ${profile.printerName} no cabe en una ventana diaria.`);
      return false;
    }
    if (windowDurationMinutes(profile.windowStart, profile.windowEnd) < required) {
      profile.windowEnd = addMinutesToClock(profile.windowStart, required);
      toast(`He ampliado la ventana de ${profile.printerName} al mínimo necesario.`);
    }
  }
  const button = $('#save-finish-print-setup');
  button.disabled = true;
  const result = await api('/api/config', { method: 'PATCH', body: { finishPrint: { enabled: fields.finishPrintEnabled.checked, printerProfiles: profiles } } });
  button.disabled = false;
  if (!result.ok) {
    toast(errorMessage(result.error, result));
    return false;
  }
  state.config = result.config;
  state.nextExecutions = result.nextExecutions || {};
  state.finishPrintDraftProfiles = finishPrintProfilesFromConfig();
  render();
  renderFinishPrinterProfiles();
  const pending = state.finishPrintDraftProfiles.reduce((total, profile) =>
    total + Math.max(0, (profile.printPlan || []).length - (Number(profile.printPlanCursor) || 0)), 0);
  // Use the server's remaining reward target, not failed attempts or a stale panel counter.
  const remaining = Math.max(0, Number(result.finishPrintRemaining) || 0);
  if (!state.config.tasks.finishPrint.enabled) {
    toast('Programación de impresiones desactivada.');
  } else if (remaining === 0) {
    toast('Programación guardada. No faltan impresiones para el objetivo diario; no se programa ninguna más hoy.');
  } else {
    const outstanding = remaining === 1 ? 'Queda 1 impresión' : `Quedan ${remaining} impresiones`;
    const planned = pending === 1 ? 'se programa 1' : `se programan ${pending}`;
    toast(`Programación guardada. ${outstanding} para el objetivo; ${planned}${pending < remaining ? ' por el tiempo disponible' : ' hoy'}.`);
  }
  return true;
}

function renderFinishPrintSetup() {
  const config = state.config.tasks.finishPrint;
  fields.finishPrintWindowStart.value = config.windowStart || '08:00';
  fields.finishPrintWindowEnd.value = config.windowEnd || '20:00';
  fields.finishPrintDailyLimit.value = Math.min(10, Math.max(0, Number(config.dailyLimit) || 0));
  fields.finishPrintMinInterval.value = Math.max(10, Number(config.minIntervalMinutes) || 10);
  const printers = state.finishPrintDiscovery.printers.length
    ? state.finishPrintDiscovery.printers
    : config.printerName ? [{
        name: config.printerName,
        deviceId: config.printerDeviceId || '',
        deviceName: config.printerDeviceName || '',
        printerInterName: config.printerInterName || '',
        deviceType: config.printerDeviceType
      }] : [];
  renderFinishPrinterOptions(printers, config.printerName || '');
  const files = state.finishPrintDiscovery.files.length
    ? state.finishPrintDiscovery.files
    : config.cloudFileRecords?.length ? config.cloudFileRecords : config.cloudFiles || [];
  renderFinishFiles(files, config.cloudFileRecords?.length ? config.cloudFileRecords : config.cloudFiles || []);
}

async function discoverFinishPrinters() {
  const button = $('#discover-finish-printers');
  button.disabled = true;
  toast('Consultando el Banco de trabajo...');
  const result = await api('/api/tasks/finish-print/discover-printers', { method: 'POST' });
  button.disabled = false;
  if (!result.ok) {
    toast(result.message || errorMessage(result.error, result));
    return;
  }

  state.finishPrintDiscovery.printers = result.printers || [];
  const savedName = state.config.tasks.finishPrint.printerName || '';
  const selected = result.printers.some((printer) => printer.name === savedName)
    ? savedName
    : result.printers[0]?.name || '';
  renderFinishPrinterOptions(result.printers, selected);
  state.finishPrintDiscovery.files = selected === savedName
    ? state.config.tasks.finishPrint.cloudFileRecords?.length
      ? state.config.tasks.finishPrint.cloudFileRecords
      : state.config.tasks.finishPrint.cloudFiles || []
    : [];
  renderFinishFiles(state.finishPrintDiscovery.files, state.finishPrintDiscovery.files);
  toast(`${result.printers.length} impresora(s) encontrada(s).`);
}

async function discoverFinishFiles() {
  const printerName = fields.finishPrinterSelect.value;
  if (!printerName) {
    toast('Selecciona primero una impresora.');
    return;
  }

  const button = $('#discover-finish-files');
  const printer = selectedFinishPrinter();
  button.disabled = true;
  toast('Consultando los archivos de la impresora...');
  const result = await api('/api/tasks/finish-print/discover-files', {
    method: 'POST',
    body: {
      printerName,
      printerInterName: printer?.printerInterName || '',
      deviceName: printer?.deviceName || '',
      deviceType: printer?.deviceType
    }
  });
  button.disabled = false;
  if (!result.ok) {
    toast(result.message || errorMessage(result.error, result));
    return;
  }

  state.finishPrintDiscovery.files = result.files || [];
  const saved = state.config.tasks.finishPrint;
  const selected = printerName === saved.printerName
    ? saved.cloudFileRecords?.length ? saved.cloudFileRecords : saved.cloudFiles || []
    : [];
  renderFinishFiles(result.files, selected);
  toast(result.catalog?.message || `${result.files.length} archivo(s) G-code encontrado(s).`);
}

function formatDuration(seconds) {
  const total = Math.max(0, Math.round(Number(seconds) || 0));
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const remainingSeconds = total % 60;
  return [
    hours ? `${hours} h` : '',
    minutes ? `${minutes} min` : '',
    remainingSeconds || (!hours && !minutes) ? `${remainingSeconds} s` : ''
  ].filter(Boolean).join(' ');
}

function formatGcodeDuration(seconds) {
  const total = Math.max(0, Math.round(Number(seconds) || 0));
  const minutes = Math.floor(total / 60);
  const remainingSeconds = total % 60;
  return `${String(minutes).padStart(2, '0')}' ${String(remainingSeconds).padStart(2, '0')}"`;
}

async function saveFinishPrintSetup() {
  const printerName = fields.finishPrinterSelect.value;
  const printer = selectedFinishPrinter();
  const cloudFileRecords = selectedFinishFileRecords();
  const cloudFiles = cloudFileRecords.map((file) => file.name);
  if (!printerName) {
    toast('Selecciona una impresora.');
    return false;
  }

  if (!adjustFinishPrintWindow(cloudFileRecords)) return false;

  const button = $('#save-finish-print-setup');
  button.disabled = true;
  const result = await api('/api/config', {
    method: 'PATCH',
    body: {
      finishPrint: {
        enabled: fields.finishPrintEnabled.checked,
        windowStart: fields.finishPrintWindowStart.value,
        windowEnd: fields.finishPrintWindowEnd.value,
        dailyLimit: Number(fields.finishPrintDailyLimit.value),
        minIntervalMinutes: Number(fields.finishPrintMinInterval.value),
        printerName,
        printerDeviceId: printer?.deviceId || '',
        printerDeviceName: printer?.deviceName || '',
        printerInterName: printer?.printerInterName || '',
        printerDeviceType: printer?.deviceType,
        cloudFiles,
        cloudFileRecords,
        discoveryUpdatedAt: new Date().toISOString()
      }
    }
  });
  button.disabled = false;
  if (!result.ok) {
    toast(errorMessage(result.error, result));
    return false;
  }

  state.config = result.config;
  state.finishPrintDiscovery.files = cloudFileRecords;
  render();
  renderFinishPrintSetup();
  toast('Cambios guardados correctamente.');
  return true;
}

function selectedFinishFileRecords() {
  const knownByName = new Map([
    ...(state.config.tasks.finishPrint.cloudFileRecords || []),
    ...state.finishPrintDiscovery.files
  ].filter((file) => file && typeof file === 'object' && file.id && file.name)
    .map((file) => [String(file.name), {
      id: String(file.id),
      name: String(file.name),
      printTime: Math.max(0, Number(file.printTime) || 0)
    }]));

  return $$('#finish-files-list input[type="checkbox"]:checked').map((input) => {
    const name = input.dataset.fileName || input.value;
    const id = input.dataset.fileId || knownByName.get(name)?.id || '';
    return {
      id,
      name,
      printTime: Math.max(
        0,
        Number(input.dataset.printTime) || Number(knownByName.get(name)?.printTime) || 0
      )
    };
  }).filter((file) => file.id && file.name);
}

function selectedFinishPrinter() {
  const printerName = fields.finishPrinterSelect.value;
  const discovered = !duplicatePrinterName(printerName) && state.finishPrintDiscovery.printers.find((printer) => printer.name === printerName);
  if (discovered) return discovered;
  const saved = state.config.tasks.finishPrint;
  if (saved.printerName !== printerName) return null;
  return {
    name: saved.printerName,
    deviceId: saved.printerDeviceId || '',
    deviceName: saved.printerDeviceName || '',
    printerInterName: saved.printerInterName || '',
    deviceType: saved.printerDeviceType
  };
}

function renderFinishPrinterOptions(printers, selected) {
  fields.finishPrinterSelect.innerHTML = '<option value="">Sin seleccionar</option>';
  for (const printer of printers) {
    const option = document.createElement('option');
    option.value = printer.name;
    option.textContent = printer.name;
    option.selected = printer.name === selected;
    fields.finishPrinterSelect.append(option);
  }
}

function renderFinishFiles(files, selectedFiles = []) {
  fields.finishFilesList.innerHTML = '';
  if (!files.length) {
    fields.finishFilesList.innerHTML = '<p class="muted">No hay archivos sincronizados.</p>';
    return;
  }
  const selected = new Set(selectedFiles.flatMap((file) => typeof file === 'string'
    ? [file]
    : [String(file?.id || ''), String(file?.name || '')]));
  for (const file of files) {
    const record = finishPrintRecordWithKnownDuration(file);
    const name = String(record?.name || '').trim();
    if (!name) continue;
    const label = document.createElement('label');
    label.className = 'finish-file-option';
    const input = document.createElement('input');
    input.type = 'checkbox';
    input.value = name;
    input.dataset.fileId = String(record?.id || '');
    input.dataset.fileName = name;
    input.dataset.printTime = String(Math.max(0, Number(record?.printTime) || 0));
    input.checked = selected.has(input.dataset.fileId) || selected.has(name);
    const text = document.createElement('span');
    text.textContent = name;
    text.title = name;
    const printTime = Math.max(0, Number(record?.printTime) || 0);
    const duration = document.createElement('strong');
    duration.className = 'finish-file-time';
    duration.textContent = printTime ? formatGcodeDuration(printTime) : '--';
    duration.title = printTime ? `Tiempo de impresión: ${formatGcodeDuration(printTime)}` : 'Tiempo de impresión no disponible';
    duration.setAttribute('aria-label', duration.title);
    const usageCount = finishPrintUsageCount(record);
    const usage = document.createElement('strong');
    usage.className = `finish-file-usage ${usageCount < 50 ? 'is-low' : usageCount <= 100 ? 'is-medium' : 'is-high'}`;
    usage.textContent = `x${usageCount}`;
    usage.title = usageCount === 1 ? '1 impresión' : `${usageCount} impresiones`;
    usage.setAttribute('aria-label', usage.title);
    label.append(input, text, duration, usage);
    fields.finishFilesList.append(label);
  }
}

function finishPrintRecordWithKnownDuration(file) {
  const record = typeof file === 'string' ? { id: '', name: file, printTime: 0 } : { ...file };
  const id = String(record?.id || '').trim();
  const name = String(record?.name || '').trim();
  const saved = (state.config?.tasks?.finishPrint?.cloudFileRecords || []).find((item) =>
    (id && String(item?.id || '').trim() === id)
      || (name && String(item?.name || '').trim() === name));
  if (!(Number(record.printTime) > 0) && Number(saved?.printTime) > 0) {
    record.printTime = Number(saved.printTime);
  }
  return record;
}

function finishPrintUsageCount(file) {
  const counts = state.config?.tasks?.finishPrint?.fileUsageCounts || {};
  const id = String(file?.id || '').trim();
  const name = String(file?.name || '').trim();
  return Math.max(0, Number(counts[id] ?? counts[name]) || 0);
}

async function loadDesigns(page = state.designs.page, { preserveSelection = false } = {}) {
  if (designSelection.busy && !preserveSelection) return false;
  if (!preserveSelection) resetDesignSelection();
  const sequence = ++designsRequestSequence;
  const query = state.designs.query || '';
  const filters = state.designs.filters || emptyDesignFilters();
  const sort = state.designs.sort || { key: 'date', direction: 'desc' };
  const params = new URLSearchParams({ page: String(page), q: query, ...filters, sort: sort.key, direction: sort.direction });
  if (!state.designs.printProfilesEnabled) params.delete('profile');
  const result = await api(`/api/designs?${params.toString()}`);
  if (sequence !== designsRequestSequence) return;
  if (!result.ok) {
    toast(result.error || 'No se pudieron cargar los diseños.');
    return false;
  }
  state.designs = {
    page: result.page,
    totalPages: result.totalPages,
    total: result.total,
    items: result.designs,
    favoriteItems: Array.isArray(result.favoriteDesigns) ? result.favoriteDesigns : [],
    query,
    sort: {
      key: result.sort || sort.key,
      direction: result.direction || sort.direction
    },
    filters: { ...filters, profile: result.printProfilesEnabled ? filters.profile : 'all' },
    printProfilesEnabled: result.printProfilesEnabled === true
  };
  if (!state.designs.printProfilesEnabled) {
    fields.designsFilterProfile.value = 'all';
    $('#design-profile-check-modal').hidden = true;
  }
  updateDesignFilterButton();
  renderDesigns();
  return true;
}

function emptyDesignFilters() {
  return { from: '', to: '', like: 'all', collection: 'all', comment: 'all', boost: 'all', profile: 'all', favoriteAuthor: 'all' };
}

function readDesignFilters() {
  return {
    from: fields.designsFilterFrom.value,
    to: fields.designsFilterTo.value,
    like: fields.designsFilterLike.value,
    collection: fields.designsFilterCollection.value,
    comment: fields.designsFilterComment.value,
    boost: fields.designsFilterBoost.value,
    profile: state.designs.printProfilesEnabled ? fields.designsFilterProfile.value : 'all',
    favoriteAuthor: fields.designsFilterFavoriteAuthor.value
  };
}

function setDesignFilterFields(filters) {
  fields.designsFilterFrom.value = filters.from || '';
  fields.designsFilterTo.value = filters.to || '';
  fields.designsFilterLike.value = filters.like || 'all';
  fields.designsFilterCollection.value = filters.collection || 'all';
  fields.designsFilterComment.value = filters.comment || 'all';
  fields.designsFilterBoost.value = filters.boost || 'all';
  fields.designsFilterProfile.value = filters.profile || 'all';
  fields.designsFilterFavoriteAuthor.value = filters.favoriteAuthor || 'all';
}

function designFiltersAreActive(filters = state.designs.filters) {
  return Boolean(filters?.from || filters?.to
    || filters?.like !== 'all'
    || filters?.collection !== 'all'
    || filters?.comment !== 'all'
    || (filters?.boost || 'all') !== 'all'
    || (filters?.profile || 'all') !== 'all'
    || filters?.favoriteAuthor !== 'all');
}

function updateDesignFilterButton() {
  $('#toggle-design-filters').classList.toggle('is-active', designFiltersAreActive());
}

async function showSchedulePreview() {
  const result = await api('/api/schedule/preview');
  if (!result.ok) {
    toast(errorMessage(result.error, result));
    return;
  }

  state.schedule.items = [...(result.items || [])]
    .sort((left, right) => new Date(left.runAt).getTime() - new Date(right.runAt).getTime());
  renderScheduleTaskOptions();
  renderScheduleItems();

  fields.scheduleModal.hidden = false;
}

function renderScheduleTaskOptions() {
  const taskTypes = new Map();
  for (const item of state.schedule.items) {
    const taskId = item.taskId || 'task';
    if (!taskTypes.has(taskId)) taskTypes.set(taskId, scheduleTaskTypeText(taskId, item.label));
  }

  if (state.schedule.taskId !== 'all' && !taskTypes.has(state.schedule.taskId)) {
    state.schedule.taskId = 'all';
  }

  fields.scheduleTaskFilter.replaceChildren(new Option('Todas', 'all'));
  for (const [taskId, label] of [...taskTypes.entries()].sort((left, right) => left[1].localeCompare(right[1], 'es'))) {
    fields.scheduleTaskFilter.add(new Option(label, taskId));
  }
  fields.scheduleTaskFilter.value = state.schedule.taskId;
  fields.scheduleStatusFilter.value = state.schedule.status;
}

function renderScheduleItems() {
  fields.scheduleList.innerHTML = '';
  const visibleItems = state.schedule.items.filter((item) => (
    (state.schedule.status === 'all' || scheduleFilterStatus(item.status) === state.schedule.status)
    && (state.schedule.taskId === 'all' || (item.taskId || 'task') === state.schedule.taskId)
  ));

  if (!visibleItems.length) {
    fields.scheduleList.innerHTML = `<p class="muted">${state.schedule.items.length
      ? 'No hay ejecuciones que coincidan con los filtros.'
      : 'No hay ejecuciones programadas.'}</p>`;
    return;
  }

  for (const item of visibleItems) {
    const row = document.createElement('div');
    row.className = `schedule-item schedule-${item.taskId || 'task'} schedule-${item.status || 'pending'}`;
    row.innerHTML = `
      <div>
        <strong>${escapeHtml(item.label || 'Tarea')}</strong>
        <span>${escapeHtml(item.detail || '')}</span>
      </div>
      <div class="schedule-time">
        <strong>${item.timezone ? new Date(item.runAt).toLocaleTimeString('es-ES', {timeZone:item.timezone,hour:'2-digit',minute:'2-digit'}) : formatTime(item.runAt)}</strong>
        <span class="schedule-badge schedule-badge-${item.status || 'pending'}">${scheduleStatusText(item.status)}</span>
      </div>
    `;
    fields.scheduleList.append(row);
  }
}

function scheduleFilterStatus(status) {
  if (status === 'done') return 'done';
  if (status === 'failed') return 'failed';
  return 'pending';
}

function scheduleTaskTypeText(taskId, fallback = 'Tarea') {
  return ({
    creality: 'Check-in diario',
    crealitySession: 'Sesión de Creality Cloud',
    finishPrintCatalog: 'Biblioteca G-code',
    finishPrint: 'Enviar una impresión',
    modelDownloads: 'Descarga de diseños',
    comments: 'Comentarios',
    modelBoosts: 'Impulsar diseños',
    modelLikes: 'Dar me gusta',
    madeToShine: 'Hecho para brillar',
    rewardSync: 'Sincronización de recompensas',
    uploadDesigns: 'Subir diseños',
    makeNow: 'Crear un proyecto',
    rateMake: 'Valorar perfil impresión',
    modelCollections: 'Añadir a la colección'
  })[taskId] || fallback || 'Tarea';
}

async function runCheckinWithProgress() {
  await runWithProgress({
    title: 'Check-in diario',
    steps: ['Abriendo el navegador...', 'Haciendo check-in', 'Resultado'],
    activeMessage: 'Accediendo al perfil y realizando el check-in...',
    endpoint: '/api/tasks/creality/run'
  });
}

async function loadModelCategories() {
  if (state.modelCategories.available.length) {
    renderModelCategoryOptions();
    return;
  }

  const result = await api('/api/tasks/model-downloads/categories');
  if (!result.ok) {
    toast(result.message || result.error || 'No se pudieron cargar las categorías del catálogo.');
    return;
  }
  state.modelCategories.available = Array.isArray(result.categories) ? result.categories : [];
  const availableNames = new Set(state.modelCategories.available.map((category) => category.name));
  state.modelCategories.selected = state.modelCategories.selected.filter((name) => availableNames.has(name));
  renderModelCategoryOptions();
}

function renderModelCategoryOptions() {
  if (!fields.modelsCategoryOptions || !fields.modelsCategorySummary) return;
  fields.modelsCategoryOptions.innerHTML = state.modelCategories.available.map((category, index) => {
    const checked = state.modelCategories.selected.includes(category.name) ? ' checked' : '';
    return `
      <label class="models-category-option" for="models-category-${index}">
        <input id="models-category-${index}" type="checkbox" value="${escapeHtml(category.name)}"${checked}>
        <span>${escapeHtml(category.name)}</span>
      </label>
    `;
  }).join('');
  renderModelCategorySummary();
}

function renderModelCategorySummary() {
  const count = state.modelCategories.selected.length;
  fields.modelsCategorySummary.textContent = count === 0
    ? 'Todas las categorías'
    : count === 1
      ? state.modelCategories.selected[0]
      : `${count} categorías seleccionadas`;
}

async function runModelsWithProgress() {
  if (!(await saveConfig({ includeModels: true }))) return;
  fields.modelsConfigModal.hidden = true;
  await runWithProgress({
    title: 'Descubrir diseños',
    steps: ['Abriendo el catálogo...', 'Descargando diseños', 'Resultado'],
    activeMessage: 'Buscando modelos nuevos y descargando archivos...',
    endpoint: '/api/tasks/model-downloads/run',
    body: { test: true },
    after: async () => loadDesigns(1)
  });
}

async function runLikesWithProgress() {
  const button = $('#run-likes-now');
  if (button.disabled) return;
  if (!(await saveConfig({ includeLikes: true }))) return;
  button.disabled = true;
  fields.likesConfigModal.hidden = true;
  try {
    await runWithProgress({
      title: 'Dar me gusta',
      steps: ['Abriendo el diseño...', 'Marcando me gusta', 'Resultado'],
      activeMessage: 'Buscando un diseño y marcándolo con me gusta...',
      endpoint: '/api/tasks/model-likes/run',
      body: { test: true },
      after: async () => loadDesigns(state.designs.page)
    });
  } finally {
    button.disabled = state.scheduler?.running === true;
  }
}

async function runCollectionsWithProgress() {
  fields.collectionsConfigModal.hidden = true;
  await runWithProgress({
    title: 'Añadir a la colección',
    steps: ['Abriendo el diseño...', 'Añadiendo a la colección', 'Resultado'],
    activeMessage: 'Buscando un diseño pendiente y añadiéndolo a la colección...',
    endpoint: '/api/tasks/model-collections/run',
    body: { test: true },
    after: async () => loadDesigns(state.designs.page)
  });
}

async function runWithProgress({ title, steps, activeMessage, endpoint, body, after }) {
  fields.runProgressModal.hidden = false;
  $('#run-progress-title').textContent = title;
  $('#progress-open').textContent = steps[0];
  $('#progress-checkin').textContent = steps[1];
  $('#progress-result').textContent = steps[2];
  setProgress('open', 'active');
  setProgress('checkin', 'pending');
  setProgress('result', 'pending');
  $('#progress-message').textContent = 'Preparando ejecución manual...';

  await pause(500);
  setProgress('open', 'done');
  setProgress('checkin', 'active');
  $('#progress-message').textContent = activeMessage;

  const result = await api(endpoint, { method: 'POST', body });

  setProgress('checkin', result.ok ? 'done' : 'error');
  setProgress('result', result.ok ? 'done' : 'error');
  const message = result.ok
    ? result.message || result.result?.message || 'Ejecución terminada correctamente.'
    : result.message || result.error || 'La ejecución ha fallado.';
  const messageNode = $('#progress-message');
  messageNode.textContent = message;
  if (!result.ok && result.error === 'MIGRATION_REVIEW_REQUIRED') {
    const link = document.createElement('a');
    link.href = '#logs';
    link.className = 'inline-settings-link';
    link.textContent = 'Logs';
    link.addEventListener('click', (event) => {
      event.preventDefault();
      fields.runProgressModal.hidden = true;
      showView('logs');
      fields.healthSummary.querySelector('[data-action="resume-automations"]')?.focus();
    });
    messageNode.replaceChildren(
      document.createTextNode('Datos migrados. Revisa el perfil, las programaciones y las entregas. Una vez revisado, puedes ir a '),
      link, document.createTextNode(' y pulsar «Reanudar automatizaciones».')
    );
  }
  await refresh();
  if (result.ok && after) await after();
}

async function openCrealityViewer({ preserve = false } = {}) {
  const viewer = window.open('about:blank', '_blank');
  if (!viewer) {
    toast('El navegador ha bloqueado la ventana emergente. Permite popups para abrir el visor remoto.');
    return;
  }

  viewer.document.write('<!doctype html><title>CC Tools Dev</title><body style="margin:0;background:#0b0d10;color:#f4f7f6;font-family:system-ui;display:grid;place-items:center;height:100vh">Preparando Creality Cloud...</body>');

  const viewerWarmup = fetch(`novnc/vnc.html?preflight=${Date.now()}`, {
    cache: 'no-store',
    credentials: 'same-origin'
  }).catch(() => null);
  const result = await api(preserve ? '/api/browser/open' : '/api/tasks/creality/login/open', { method: 'POST' });
  if (result.ok) {
    await viewerWarmup;
    const url = remoteBrowserUrl(result.url);
    viewer.location.href = url;
    retryViewerConnection(viewer, url);
    toast('Creality Cloud abierto en el visor remoto.');
  } else {
    viewer.close();
    toast(result.error);
  }
}

function showView(view) {
  state.activeView = view;
  for (const section of $$('.view')) {
    section.classList.toggle('is-visible', section.id === `view-${view}`);
  }
  for (const button of ['home', 'designs', 'settings', 'logs']) {
    $(`#nav-${button}`)?.classList.toggle('is-active', button === view);
  }
  if (view === 'logs') {
    refreshLiveCounters().catch(() => {});
  }
}

function retryViewerConnection(viewer, url) {
  let checks = 0;
  let reloads = 0;
  let lastReloadAt = 0;

  const checkConnection = () => {
    if (viewer.closed) return;
    checks += 1;
    try {
      const status = viewer.document.querySelector('#noVNC_status')?.textContent?.trim() || '';
      const stalled = /conectando|connecting|desconectado|disconnected|fall[oó]|failed|error/i.test(status);
      if (!stalled) return;

      const now = Date.now();
      if (reloads < 2 && now - lastReloadAt >= 5000) {
        const retryUrl = new URL(url, window.location.href);
        retryUrl.searchParams.set('retry', String(now));
        reloads += 1;
        lastReloadAt = now;
        viewer.location.replace(retryUrl.href);
      }
    } catch {
      // The viewer may still be navigating; keep checking until its document is available.
    }

    if (checks < 10) window.setTimeout(checkConnection, 2500);
  };

  window.setTimeout(checkConnection, 4000);
}

function showSettingsTab(tab) {
  state.activeSettingsTab = tab;
  for (const button of $$('.tab-button')) {
    button.classList.toggle('is-active', button.dataset.tab === tab);
  }
  for (const panel of $$('.tab-panel')) {
    panel.classList.toggle('is-visible', panel.id === `tab-${tab}`);
  }
}

function render() {
  renderDesignCleanup();
  const checkin = state.config.tasks.creality;
  const finishPrint = state.config.tasks.finishPrint;
  const models = state.config.tasks.modelDownloads;
  const comments = state.config.tasks.comments;
  const boosts = state.config.tasks.modelBoosts;
  const likes = state.config.tasks.modelLikes;
  const makeNow = state.config.tasks.makeNow;
  const collections = state.config.tasks.modelCollections;
  renderPointsCounter(state.config.points || {});
  renderShopGoal(state.config.shopGoal || {});
  renderShopOrders(state.config.shopOrders || {});
  renderCrealityProfile(state.config.crealityProfile || {});
  renderFavoriteProfiles(state.config.crealityFavorites || []);
  renderDesignFavoriteAuthorFilter(state.config.crealityFavorites || []);

  renderLastExecution(fields.lastRun, checkin);
  fields.crealityEnabled.checked = checkin.enabled;
  fields.windowStart.value = checkin.windowStart;
  fields.windowEnd.value = checkin.windowEnd;
  renderTimezoneOptions(state.config.timezone || checkin.timezone || 'Europe/Madrid');
  $('#hide-unavailable-modules').checked = state.config.hideUnavailableModules !== false;
  fields.sessionAutoLogin.checked = state.config.crealitySession?.autoLoginEnabled === true;
  renderDailyCounters();

  renderLastExecution(fields.finishPrintLastRun, finishPrint);
  fields.finishPrintEnabled.checked = finishPrint.enabled;
  fields.finishPrintEnabled.disabled = false;
  fields.finishPrintEnabled.closest('label').title = 'Activar envío de impresiones';
  renderLastExecution(fields.modelsLastRun, models);
  fields.modelsEnabled.checked = models.enabled;
  fields.modelsWindowStart.value = models.windowStart;
  fields.modelsWindowEnd.value = models.windowEnd;
  fields.modelsDailyLimit.value = Math.max(0, Math.min(10, Number(models.dailyLimit) || 0));
  fields.modelsMinInterval.value = Math.max(10, Number(models.minIntervalMinutes) || 10);
  fields.modelsDownloadsPath.value = state.runtimePaths.downloads || 'data/temp-downloads';
  fields.modelsCleanupHours.value = Math.min(168, Math.max(1, Number(models.cleanupAfterHours) || 1));
  fields.modelsPrioritizeFavorites.checked = models.prioritizeFavorites !== false;
  state.modelCategories.selected = Array.isArray(models.catalogCategories)
    ? [...models.catalogCategories]
    : [];
  renderModelCategoryOptions();
  renderLastExecution(fields.commentsLastRun, comments);
  fields.commentsEnabled.checked = comments.enabled;
  fields.commentsWindowStart.value = comments.windowStart || '08:00';
  fields.commentsWindowEnd.value = comments.windowEnd || '20:00';
  fields.commentsPrioritizeFavorites.checked = comments.prioritizeFavorites !== false;
  fields.commentsImageLimit.value = Math.min(5, Math.max(0, Number(comments.imageDailyLimit) || 0));
  fields.commentsImageLimit.disabled = !(state.dailyLimits.commentImage > 0);
  fields.commentsImageLimit.title = "Preferencia conservada. Solo se programa si CC confirma una tarea de comentarios con imagen disponible hoy.";
  fields.commentsTextLimit.value = Math.min(1, Math.max(0, Number(comments.textDailyLimit) || 0));
  fields.commentsMinInterval.value = Math.max(10, Number(comments.minIntervalMinutes) || 10);
  fields.commentsMaxUses.value = commentMaxUsesValue(comments);
  renderLastExecution(fields.boostsLastRun, boosts);
  fields.boostsEnabled.checked = boosts.enabled;
  fields.boostsWindowStart.value = boosts.windowStart || '08:00';
  fields.boostsWindowEnd.value = boosts.windowEnd || '12:00';
  fields.boostsFavoritesOnly.checked = boosts.favoriteOnly !== false;
  renderBoostDailyLimit();
  renderLastExecution(fields.likesLastRun, likes);
  fields.likesEnabled.checked = likes.enabled;
  fields.likesWindowStart.value = likes.windowStart;
  fields.likesWindowEnd.value = likes.windowEnd;
  fields.likesPrioritizeFavorites.checked = likes.prioritizeFavorites !== false;
  $('#run-likes-now').disabled = state.scheduler?.running === true;
  renderLastExecution(fields.makeNowLastRun, makeNow);
  const rateMake = state.config.tasks.rateMake || {};
  renderLastExecution(fields.rateMakeLastRun, rateMake);
  fields.rateMakeWindowStart.value = rateMake.windowStart || '08:00';
  fields.rateMakeWindowEnd.value = rateMake.windowEnd || '22:00';
  renderRateMakePrinter(rateMake);
  fields.rateMakeScore.value = String(rateMake.ratingScore || 5);
  if (fields.rateMakeConfigModal.hidden) {
    state.rateMakeComments = structuredClone(Array.isArray(rateMake.ratingComments) ? rateMake.ratingComments : []);
    renderRateMakeComments();
  }
  fields.rateMakeEnabled.checked = rateMake.enabled === true;
  fields.rateMakeEnabled.disabled = !state.config.rateProfileAvailable || (!rateMakeSelectedPrinter() && !rateMake.enabled);
  $('#open-ratemake-config').disabled = !state.config.rateProfileAvailable;
  const makeNowAccount = makeNow.projectAccounts?.[state.config.crealityProfile?.userId];
  const makeNowInventory = makeNowAccount?.inventory || [];
  const makeNowProjects = (makeNowAccount?.attempts || []).filter(item => item.projectId && !['-1', '0', 'null', 'undefined'].includes(String(item.projectId)));
  $('#makenow-project-inventory').innerHTML = makeNowInventory.length
    ? '<p>Última actualización: ' + escapeHtml(formatDate(makeNowAccount.checkedAt))
      + '. Consulta completa: ' + escapeHtml(makeNowAccount.fullScanAt ? formatDate(makeNowAccount.fullScanAt) : 'pendiente')
      + '. Proyectos identificados de Dev: ' + makeNowProjects.length + '.</p><ul>'
      + makeNowInventory.map(tool => '<li>' + escapeHtml(tool.name) + ': ' + escapeHtml(tool.used === undefined
        ? (tool.status === 'restricted' ? 'acceso restringido' : 'sin verificar')
        : `${tool.used}/${tool.limit}${tool.status === 'full' ? ' · lleno, no se usa hasta que tenga espacio' : tool.status === 'unknown' ? ' · pendiente de verificar' : tool.status === 'restricted' ? ' · acceso restringido' : ''}${tool.capacitySource === 'api' ? ' · API' : ''}`) + '</li>').join('') + '</ul>'
    : 'Se consultarán los cupos al ejecutar. Los proyectos anteriores no se atribuyen automáticamente a Dev.';
  fields.makeNowEnabled.checked = makeNow.enabled;
  fields.makeNowWindowStart.value = makeNow.windowStart;
  fields.makeNowWindowEnd.value = makeNow.windowEnd;
  renderLastExecution(fields.collectionsLastRun, collections);
  fields.collectionsEnabled.checked = collections.enabled;
  fields.collectionsWindowStart.value = collections.windowStart;
  fields.collectionsWindowEnd.value = collections.windowEnd;
  renderDailyCounters();
  renderNextExecutions();

  fields.telegramEnabled.checked = state.config.telegram.enabled;
  fields.telegramChat.value = state.config.telegram.chatId || '';
  fields.telegramToken.placeholder = state.config.telegram.botToken ? state.config.telegram.botToken : '';
  fields.notifySuccess.checked = state.config.telegram.notifyOnSuccess !== false;
  fields.notifyError.checked = state.config.telegram.notifyOnError !== false;
  fields.notifyDesignDownload.checked = state.config.telegram.notifyOnDesignDownload !== false;
  fields.notifyDesignError.checked = state.config.telegram.notifyOnDesignError !== false;
  fields.notifyModelLike.checked = state.config.telegram.notifyOnModelLike !== false;
  fields.notifyModelCollection.checked = state.config.telegram.notifyOnModelCollection !== false;
  fields.notifyModelCollectionError.checked = state.config.telegram.notifyOnModelCollectionError !== false;
  fields.notifyUploadDesign.checked = state.config.telegram.notifyOnUploadDesign !== false;
  fields.notifyUploadDesignError.checked = state.config.telegram.notifyOnUploadDesignError !== false;
  fields.notifyModelLikeError.checked = state.config.telegram.notifyOnModelLikeError !== false;
  fields.notifyFinishPrint.checked = state.config.telegram.notifyOnFinishPrint !== false;
  fields.notifyFinishPrintError.checked = state.config.telegram.notifyOnFinishPrintError !== false;
  fields.notifyComment.checked = state.config.telegram.notifyOnComment !== false;
  fields.notifyCommentError.checked = state.config.telegram.notifyOnCommentError !== false;
  fields.notifyCommentLimit.checked = state.config.telegram.notifyOnCommentLimit !== false;
  fields.notifyCommentScheduleDisabled.checked = state.config.telegram.notifyOnCommentScheduleDisabled !== false;
  $('#notify-shine-Complete').checked = state.config.telegram.notifyOnShineComplete !== false;
  $('#notify-shine-Prize').checked = state.config.telegram.notifyOnShinePrize !== false;
  $('#notify-shine-Incomplete').checked = state.config.telegram.notifyOnShineIncomplete !== false;
  $('#notify-shine-Error').checked = state.config.telegram.notifyOnShineError !== false;
  fields.notifyMakeNowToolFull.checked = state.config.telegram.notifyOnMakeNowToolFull !== false;
  fields.notifyMakeNow.checked = state.config.telegram.notifyOnMakeNow !== false;
  fields.notifyMakeNowError.checked = state.config.telegram.notifyOnMakeNowError !== false;
  fields.notifyRateMake.checked = state.config.telegram.notifyOnRateMake !== false;
  fields.notifyRateMakeError.checked = state.config.telegram.notifyOnRateMakeError !== false;
  fields.notifyRateMakeWarning.checked = state.config.telegram.notifyOnRateMakeWarning !== false;
  fields.notifyDesignCompleted.checked = state.config.telegram.notifyOnDesignCompleted !== false;
  fields.notifyModelBoost.checked = state.config.telegram.notifyOnModelBoost !== false;
  fields.notifyModelBoostError.checked = state.config.telegram.notifyOnModelBoostError !== false;
  fields.notifyShopRedemption.checked = state.config.telegram.notifyOnShopRedemption !== false;
  fields.notifyShopRedemptionError.checked = state.config.telegram.notifyOnShopRedemptionError !== false;
  fields.notifyShopOrderShipped.checked = state.config.telegram.notifyOnShopOrderShipped !== false;
  syncNotificationMasters();

  renderRuns();
  renderHealthSummary();
}

function renderNextExecutions() {
  const next = state.nextExecutions || {};
  const checkinCompletedToday = (Number(state.dailyCounters?.creality) || 0) > 0;
  fields.nextRun.textContent = checkinCompletedToday
    ? formatDateOnly(next.creality)
    : formatDate(next.creality);
  fields.finishPrintNextRun.textContent = formatDate(next.finishPrint);
  fields.modelsNextRun.textContent = formatDate(next.modelDownloads);
  fields.commentsNextRun.textContent = formatDate(next.comments);
  fields.boostsNextRun.textContent = formatDate(next.modelBoosts);
  fields.likesNextRun.textContent = formatDate(next.modelLikes);
  fields.makeNowNextRun.textContent = formatDate(next.makeNow);
  fields.rateMakeNextRun.textContent = formatDate(next.rateMake);
  fields.collectionsNextRun.textContent = formatDate(next.modelCollections);
}

function renderLastExecution(node, task = {}) {
  node.textContent = formatDate(task.lastRunAt);
  node.classList.toggle('is-success', task.lastStatus === 'success');
  node.classList.toggle('is-error', ['failed', 'error'].includes(task.lastStatus));
}

function renderTimezoneOptions(selectedTimezone = 'Europe/Madrid') {
  const preferred = ['Europe/Madrid', 'Atlantic/Canary', 'UTC'];
  let supported = [];
  try {
    supported = typeof Intl.supportedValuesOf === 'function'
      ? Intl.supportedValuesOf('timeZone')
      : [];
  } catch {
    supported = [];
  }

  const selected = String(selectedTimezone || 'Europe/Madrid');
  const preferredSet = new Set(preferred);
  const allZones = [...new Set([...preferred, selected, ...supported])];
  const remaining = allZones
    .filter((timezone) => !preferredSet.has(timezone))
    .sort((left, right) => left.localeCompare(right));
  fields.sessionTimezone.innerHTML = [
    `<optgroup label="Zonas habituales">${preferred.map(timezoneOption).join('')}</optgroup>`,
    `<optgroup label="Todas las zonas">${remaining.map(timezoneOption).join('')}</optgroup>`
  ].join('');
  fields.sessionTimezone.value = selected;
}

function timezoneOption(timezone) {
  return `<option value="${escapeHtml(timezone)}">${escapeHtml(timezone)}</option>`;
}

function notificationSuccessFields() {
  return [
    fields.notifySuccess,
    fields.notifyDesignDownload,
    fields.notifyModelLike,
    fields.notifyFinishPrint,
    fields.notifyComment,
    fields.notifyMakeNow,
    fields.notifyRateMake,
    fields.notifyDesignCompleted,
    fields.notifyModelCollection,
    fields.notifyUploadDesign,
    fields.notifyModelBoost,
    fields.notifyShopRedemption,
    fields.notifyShopOrderShipped,
    $('#notify-shine-Complete'), $('#notify-shine-Prize')
  ].filter(field => !field.closest('[data-retired-feature]'));
}

function notificationErrorFields() {
  return [
    fields.notifyError,
    fields.notifyDesignError,
    fields.notifyModelLikeError,
    fields.notifyFinishPrintError,
    fields.notifyCommentError,
    fields.notifyMakeNowError,
    fields.notifyRateMakeError,
    fields.notifyRateMakeWarning,
    fields.notifyModelCollectionError,
    fields.notifyUploadDesignError,
    fields.notifyModelBoostError,
    fields.notifyShopRedemptionError,
    fields.notifyCommentLimit,
    fields.notifyCommentScheduleDisabled,
    fields.notifyMakeNowToolFull,
    $('#notify-shine-Incomplete'), $('#notify-shine-Error')
  ].filter(field => !field.closest('[data-retired-feature]'));
}

function setNotificationGroup(group, checked) {
  for (const field of group) field.checked = checked;
}

function syncNotificationMasters() {
  syncNotificationMaster(fields.notifyAllSuccess, notificationSuccessFields());
  syncNotificationMaster(fields.notifyAllError, notificationErrorFields());
}

function syncNotificationMaster(master, group) {
  const checkedCount = group.filter((field) => field.checked).length;
  master.checked = checkedCount === group.length;
  master.indeterminate = checkedCount > 0 && checkedCount < group.length;
}

function renderPointsCounter(points) {
  const total = typeof points.total === 'number' ? points.total : Number.NaN;
  const hasTotal = Number.isFinite(total);
  const timezone = state.config.timezone || state.config.tasks.creality.timezone || 'Europe/Madrid';
  const today = localDateKey(new Date(), timezone);
  const earnedToday = (Array.isArray(points.transactions) ? points.transactions : [])
    .filter((transaction) => transaction?.date === today && Number(transaction?.amount) > 0)
    .reduce((sum, transaction) => sum + Number(transaction.amount), 0);
  fields.pointsTotal.textContent = hasTotal ? new Intl.NumberFormat('es-ES').format(total) : '-';
  fields.pointsToday.textContent = `+${new Intl.NumberFormat('es-ES').format(earnedToday)}`;
  fields.pointsCounter.classList.toggle('is-stale', points.status === 'stale');
  const goal = state.config?.shopGoal || {};
  const goalPoints = Number(goal.points);
  const goalProgress = goal.productId && Number.isFinite(total) && goalPoints > 0
    ? Math.min(100, Math.max(0, total / goalPoints * 100))
    : 0;
  fields.pointsCounter.classList.toggle('has-goal', Boolean(goal.productId && goalPoints > 0));
  fields.pointsGoalProgress.style.width = `${goalProgress}%`;
  const updated = points.updatedAt ? formatDate(points.updatedAt) : 'pendiente de la primera comprobación';
  fields.pointsCounter.title = `Puntos de Creality Cloud · actualizado ${updated}`;
  fields.pointsCounter.setAttribute(
    'aria-label',
    hasTotal ? `${total} puntos totales, ${earnedToday} sumados hoy` : 'Puntos pendientes de comprobación'
  );
}

function renderShopGoal(goal = {}) {
  if (!state.shopGoalInitialized) {
    state.selectedShopRegion = goal.productId ? (goal.region || 'ES') : '';
    state.selectedShopProductId = goal.productId || '';
    state.shopGoalInitialized = true;
  }
  const catalog = state.shopCatalog;
  const storedProduct = goal.productId ? {
    id: goal.productId,
    name: goal.name,
    imageUrl: goal.imageUrl,
    points: goal.points,
    available: goal.available !== false
  } : null;
  const options = [...catalog];
  if (storedProduct
    && state.selectedShopProductId === storedProduct.id
    && !options.some((item) => item.id === storedProduct.id)) options.push(storedProduct);
  fields.pointsShopProduct.innerHTML = [
    '<option value="">Selecciona tu objetivo</option>',
    ...options.map((product) => `<option value="${escapeHtml(product.id)}" ${product.id === state.selectedShopProductId ? 'selected' : ''}>${escapeHtml(product.name)} · ${formatPoints(product.points)} puntos${product.available === false ? ' · No disponible' : ''}</option>`)
  ].join('');
  const selectedRegion = state.shopRegions.find((region) => region.code === state.selectedShopRegion);
  fields.pointsShopRegionValue.innerHTML = selectedRegion ? `
    ${selectedRegion.imageUrl ? `<span class="points-shop-region-flag"><img src="${escapeHtml(selectedRegion.imageUrl)}" alt=""></span>` : ''}
    <span>${escapeHtml(selectedRegion.code)}</span>
  ` : '<span>Región</span>';
  fields.pointsShopRegionMenu.innerHTML = state.shopRegions.map((region) => `
    <button class="points-shop-region-option" type="button" role="option" data-shop-region="${escapeHtml(region.code)}" aria-selected="${region.code === state.selectedShopRegion}">
      ${region.imageUrl ? `<span class="points-shop-region-flag"><img src="${escapeHtml(region.imageUrl)}" alt=""></span>` : '<span class="points-shop-region-image-placeholder"></span>'}
      <span>${escapeHtml(region.code)}</span>
    </button>
  `).join('');
  const selected = options.find((item) => item.id === state.selectedShopProductId)
    || (state.selectedShopProductId === storedProduct?.id ? storedProduct : null);
  const scheduledForSelected = Boolean(goal.enabled
    && selected
    && goal.productId === selected.id
    && (goal.region || 'ES') === (state.selectedShopRegion || 'ES'));
  const currentPoints = Number(state.config?.points?.total);
  const requiredPoints = Number(selected?.points);
  const goalProgress = scheduledForSelected && Number.isFinite(currentPoints) && requiredPoints > 0
    ? Math.min(100, Math.max(0, currentPoints / requiredPoints * 100))
    : 0;
  const goalProgressLabel = `${Math.round(goalProgress)}%`;
  fields.programPointsShopGoal.disabled = !selected || selected.available === false || !state.selectedShopRegion;
  fields.pointsShopProductPreview.hidden = !selected;
  fields.pointsShopProductPreview.innerHTML = selected ? `
    ${selected.imageUrl ? `<img src="${escapeHtml(selected.imageUrl)}" alt="">` : '<span class="points-shop-product-placeholder"></span>'}
    <div class="points-shop-product-preview-details">
      <strong>${escapeHtml(selected.name)}</strong>
      ${scheduledForSelected ? `
        <div class="points-shop-goal-progress" role="progressbar" aria-label="Progreso del objetivo" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${Math.round(goalProgress)}">
          <span class="points-shop-goal-progress-fill" style="width: ${goalProgress}%"></span>
          <span class="points-shop-goal-progress-label">${goalProgressLabel}</span>
          <span class="points-shop-goal-progress-points ${goalProgress > 50 ? 'is-over-half' : ''}">${formatPoints(selected.points)} puntos</span>
        </div>
      ` : ''}
      ${scheduledForSelected ? '' : `<span class="points-shop-product-points">${formatPoints(selected.points)} puntos</span>`}
    </div>
    ${scheduledForSelected ? `
      <div class="points-shop-schedule-actions">
        <span class="points-shop-scheduled-icon" title="Canje programado" aria-label="Canje programado"><svg viewBox="0 0 512 512" aria-hidden="true"><path d="M256 512A256 256 0 1 0 256 0a256 256 0 1 0 0 512zM232 120c0-13.3 10.7-24 24-24s24 10.7 24 24V243.2l71.1 47.4c11 7.4 14 22.3 6.7 33.3s-22.3 14-33.3 6.7l-81.8-54.5c-6.7-4.5-10.7-12-10.7-20V120z"/></svg></span>
        <button class="points-shop-cancel-goal" type="button" data-cancel-shop-goal title="Eliminar programación" aria-label="Eliminar programación del canje"><svg viewBox="0 0 448 512" aria-hidden="true"><path d="M135.2 17.7L128 32H32C14.3 32 0 46.3 0 64S14.3 96 32 96H416c17.7 0 32-14.3 32-32S433.7 32 416 32H320l-7.2-14.3C307.4 6.8 296.3 0 284.2 0H163.8c-12.1 0-23.2 6.8-28.6 17.7zM416 128H32L53.2 467c1.6 25.3 22.6 45 48 45H346.8c25.4 0 46.5-19.7 48-45L416 128z"/></svg></button>
      </div>
    ` : ''}
  ` : '';
  const status = goal.productId ? shopGoalStatusText(goal) : '';
  fields.pointsShopGoalStatus.hidden = !status;
  fields.pointsShopGoalStatus.textContent = status;
}

function renderShopOrders(value = {}) {
  const orders = (Array.isArray(value.items) ? value.items : []).filter((order) => !order.archived);
  if (!orders.length) {
    const message = value.lastStatus === 'error'
      ? 'No se pudieron actualizar los pedidos. Se conservará la última información disponible.'
      : 'No hay pedidos pendientes de seguimiento.';
    fields.pointsShopOrdersList.innerHTML = `<p class="points-shop-orders-empty">${escapeHtml(message)}</p>`;
    return;
  }

  fields.pointsShopOrdersList.innerHTML = orders.map((order) => `
    <article class="points-shop-order is-${escapeHtml(order.statusKind || 'neutral')}">
      ${order.imageUrl
        ? `<img class="points-shop-order-image" src="${escapeHtml(order.imageUrl)}" alt="">`
        : '<span class="points-shop-order-image points-shop-order-image-placeholder"></span>'}
      <div class="points-shop-order-details">
        <strong>${escapeHtml(order.title)}</strong>
        <span class="points-shop-order-price"><img src="assets/points.png" alt="">${formatPoints(order.points)} puntos</span>
        ${order.statusKind === 'available' && order.useUrl
          ? `<a class="points-shop-order-status points-shop-order-status-link" href="${escapeHtml(order.useUrl)}" target="_blank" rel="noopener noreferrer" title="Usar ahora">
              <span>${escapeHtml(order.status)}</span>
              <svg viewBox="0 0 512 512" aria-hidden="true"><path d="M320 0c-17.7 0-32 14.3-32 32s14.3 32 32 32H402.7L201.4 265.4c-12.5 12.5-12.5 32.8 0 45.3s32.8 12.5 45.3 0L448 109.3V192c0 17.7 14.3 32 32 32s32-14.3 32-32V32c0-17.7-14.3-32-32-32H320zM80 32C35.8 32 0 67.8 0 112V432c0 44.2 35.8 80 80 80H400c44.2 0 80-35.8 80-80V320c0-17.7-14.3-32-32-32s-32 14.3-32 32V432c0 8.8-7.2 16-16 16H80c-8.8 0-16-7.2-16-16V112c0-8.8 7.2-16 16-16H192c17.7 0 32-14.3 32-32s-14.3-32-32-32H80z"/></svg>
            </a>`
          : `<span class="points-shop-order-status">${escapeHtml(order.status)}</span>`}
      </div>
      ${order.statusKind === 'shipped' ? `
        <button class="points-shop-order-archive" type="button" data-archive-shop-order="${escapeHtml(order.id)}" title="Archivar pedido" aria-label="Archivar ${escapeHtml(order.title)}">
          <svg viewBox="0 0 448 512" aria-hidden="true"><path d="M438.6 105.4c12.5 12.5 12.5 32.8 0 45.3l-256 256c-12.5 12.5-32.8 12.5-45.3 0l-128-128c-12.5-12.5-12.5-32.8 0-45.3s32.8-12.5 45.3 0L160 338.7 393.4 105.4c12.5-12.5 32.8-12.5 45.3 0z"/></svg>
        </button>
      ` : ''}
      ${order.statusKind === 'available' || order.status === 'Cancelado' ? `
        <button class="points-shop-order-dismiss" type="button" data-dismiss-shop-order="${escapeHtml(order.id)}" title="Eliminar del seguimiento" aria-label="Eliminar ${escapeHtml(order.title)} del seguimiento">
          <svg viewBox="0 0 448 512" aria-hidden="true"><path d="M135.2 17.7L128 32H32C14.3 32 0 46.3 0 64S14.3 96 32 96H416c17.7 0 32-14.3 32-32S433.7 32 416 32H320l-7.2-14.3C307.4 6.8 296.3 0 284.2 0H163.8c-12.1 0-23.2 6.8-28.6 17.7zM416 128H32L53.2 467c1.6 25.3 22.6 45 48 45H346.8c25.4 0 46.5-19.7 48-45L416 128z"/></svg>
        </button>
      ` : ''}
    </article>
  `).join('');
}

function setShopRegionMenu(open) {
  const shouldOpen = Boolean(open);
  fields.pointsShopRegionMenu.hidden = !shouldOpen;
  fields.pointsShopRegionTrigger.setAttribute('aria-expanded', String(shouldOpen));
}

function shopGoalStatusText(goal) {
  if (goal.lastStatus === 'submitting') return 'Canje iniciado. Si se interrumpió, revisa los pedidos de Creality Cloud antes de volver a pulsar Programar.';
  if (goal.lastStatus === 'paused') return goal.lastMessage || 'Canje pausado. Revisa los pedidos antes de volver a pulsar Programar.';
  if (goal.lastStatus === 'success') return `Canje completado el ${formatDate(goal.redeemedAt)}.`;
  if (goal.lastStatus === 'unavailable') return 'Objetivo no disponible temporalmente. Se volverá a comprobar.';
  if (goal.lastStatus === 'error') return `Último intento: ${goal.lastMessage || 'no se pudo completar el canje'}`;
  if (goal.enabled) return '';
  return '';
}

function renderCrealityProfile(profile = {}) {
  const name = String(profile.name || '').trim();
  const avatarUrl = String(profile.avatarUrl || '').trim();
  const userId = String(profile.userId || '').trim();
  const explicitSession = state.config?.crealitySession?.authenticated;
  const sessionClosedByHealth = state.healthMetrics?.reasonCode === 'LOGIN_REQUIRED';
  const sessionOpen = explicitSession === true && !sessionClosedByHealth;
  const sessionLabel = sessionOpen ? 'Abierta' : sessionClosedByHealth || explicitSession === false ? 'Cerrada' : 'Sin confirmar';
  fields.crealitySessionIndicator.classList.toggle('is-open', sessionOpen);
  fields.crealitySessionIndicator.title = `Sesión: ${sessionLabel}`;
  fields.crealityUserAvatar.title = `${name || 'Usuario de Creality Cloud'} · Sesión ${sessionLabel.toLocaleLowerCase('es-ES')}`;
  fields.crealityUserAvatar.setAttribute('aria-label', name
    ? `Usuario de Creality Cloud: ${name}. Sesión ${sessionLabel.toLocaleLowerCase('es-ES')}`
    : `Usuario de Creality Cloud. Sesión ${sessionLabel.toLocaleLowerCase('es-ES')}`);
  if (userId) {
    fields.crealityProfileLink.href = `https://www.crealitycloud.com/es/user/${encodeURIComponent(userId)}`;
    fields.crealityProfileLink.removeAttribute('aria-disabled');
  } else {
    fields.crealityProfileLink.removeAttribute('href');
    fields.crealityProfileLink.setAttribute('aria-disabled', 'true');
  }
  updatePrintRecordLinks(userId);
  if (!avatarUrl) {
    fields.crealityUserAvatarImage.hidden = true;
    fields.crealityUserAvatarImage.removeAttribute('src');
    fields.crealityUserAvatarFallback.hidden = false;
    return;
  }
  if (fields.crealityUserAvatarImage.src !== avatarUrl) {
    fields.crealityUserAvatarImage.src = avatarUrl;
  }
  fields.crealityUserAvatarImage.hidden = false;
  fields.crealityUserAvatarFallback.hidden = true;
}

function renderFavoriteProfiles(profiles = []) {
  const review = $('#review-favorite-following');
  const job = state.favoriteFollowing;
  review.disabled = job.running;
  review.textContent = job.running ? `Comprobando ${job.completed || 0}/${job.total || 0}…` : 'Revisar seguimiento';
  review.setAttribute('aria-busy', String(job.running));
  fields.favoriteProfilesList.innerHTML = profiles.map((profile) => {
    const name = String(profile.name || 'Perfil de Creality Cloud').trim();
    const initial = name.charAt(0).toLocaleUpperCase('es-ES') || '?';
    const avatar = profile.avatarUrl
      ? `<img src="${escapeHtml(profile.avatarUrl)}" alt="" loading="lazy">`
      : '';
    const isDefault = profile.isDefault || String(profile.userId || '') === DEFAULT_FAVORITE_USER_ID;
    const remove = isDefault
      ? '<button class="favorite-profile-default" type="button" title="Perfil favorito predeterminado" aria-label="Perfil favorito predeterminado"><svg viewBox="0 0 512 512" aria-hidden="true"><path d="M241 87.1l15 20.7 15-20.7C296 52.5 336.2 32 378.9 32 452.4 32 512 91.6 512 165.1l0 2.6c0 112.2-139.9 242.5-212.9 298.2-12.4 9.4-27.6 14.1-43.1 14.1s-30.8-4.6-43.1-14.1C139.9 410.2 0 279.9 0 167.7l0-2.6C0 91.6 59.6 32 133.1 32 175.8 32 216 52.5 241 87.1z"/></svg></button>'
      : `<button class="favorite-profile-remove" type="button" data-remove-favorite="${escapeHtml(profile.userId)}" title="Eliminar de favoritos" aria-label="Eliminar ${escapeHtml(name)} de favoritos"><svg viewBox="0 0 448 512" aria-hidden="true"><path d="M135.2 17.7L128 32H32C14.3 32 0 46.3 0 64S14.3 96 32 96H416c17.7 0 32-14.3 32-32s-14.3-32-32-32H320l-7.2-14.3C307.4 6.8 296.3 0 284.2 0H163.8c-12.1 0-23.2 6.8-28.6 17.7zM416 128H32L53.2 467c1.6 25.3 22.6 45 48 45H346.8c25.4 0 46.5-19.7 48-45L416 128z"/></svg></button>`;
    const status = favoriteIndexStatus(profile.indexStatus);
    const indexedCount = Math.max(0, Number(profile.indexedModelCount) || 0);
    const lastIndexed = profile.lastModelIndexedAt ? formatShortDate(profile.lastModelIndexedAt) : '-';
    const savedFollow = state.config?.crealityFavoriteFollowing?.[profile.userId];
    const follow = savedFollow?.accountUserId === String(state.config?.crealityProfile?.userId || '') ? savedFollow : null;
    const followed = follow?.status === 'following' && Boolean(follow.checkedAt);
    const own = String(profile.userId) === String(state.config?.crealityProfile?.userId || '');
    const followLabel = followed ? 'Seguido' : follow?.error ? 'Sin verificar' : follow?.status === 'not_following' ? 'No seguido' : 'Sin comprobar';
    const followTitle = follow?.error ? errorMessage(follow.error) : follow?.checkedAt ? `Comprobado: ${formatShortDate(follow.checkedAt)}` : 'Pulsa Revisar seguimiento para comprobarlo.';
    const priority = state.config?.priorityAuthors?.includes(profile.userId) === true;
    const followAction = own ? '<span class="muted">Tu perfil</span>' : `<span class="favorite-profile-follow">
      <button class="secondary priority-author" data-priority-author="${escapeHtml(profile.userId)}" aria-pressed="${priority}" type="button" title="Priorizar este autor. En boosts se aplica en caso de empate." aria-label="Priorizar a ${escapeHtml(name)}">${priority ? '★' : '☆'}</button>
      <small class="${followed ? 'is-followed' : ''}" title="${escapeHtml(followTitle)}">${followLabel}</small>
      ${followed ? '' : `<button class="secondary" type="button" data-follow-favorite="${escapeHtml(profile.userId)}" aria-label="Seguir a ${escapeHtml(name)}" ${job.running ? 'disabled' : ''}>Seguir</button>`}
    </span>`;
    return `<article class="favorite-profile-card">
      <a class="favorite-profile-link" href="${escapeHtml(profile.profileUrl)}" target="_blank" rel="noreferrer">
        <span class="favorite-profile-avatar"><span>${escapeHtml(initial)}</span>${avatar}</span>
        <span class="favorite-profile-identity"><strong>${escapeHtml(name)}</strong><small>ID ${escapeHtml(profile.userId)}</small></span>
      </a>
      <div class="favorite-profile-metrics" aria-label="Estado del índice">
        <span class="favorite-profile-metric"><small>Estado</small><strong class="favorite-index-status is-${escapeHtml(status.key)}">${escapeHtml(status.label)}</strong></span>
        <span class="favorite-profile-metric"><small>Diseños</small><strong>${indexedCount}</strong></span>
        <span class="favorite-profile-metric"><small>Último diseño</small><strong>${escapeHtml(lastIndexed)}</strong></span>
      </div>
      <div class="favorite-profile-controls">${followAction}${remove}</div>
    </article>`;
  }).join('');

  for (const image of fields.favoriteProfilesList.querySelectorAll('img')) {
    image.addEventListener('error', () => { image.hidden = true; });
  }
}

function favoriteIndexStatus(value) {
  return ({
    pending: { key: 'pending', label: 'Pendiente' },
    syncing: { key: 'syncing', label: 'Indexando' },
    ready: { key: 'ready', label: 'Actualizado' },
    empty: { key: 'ready', label: 'Sin diseños' },
    error: { key: 'error', label: 'Error' }
  })[value] || { key: 'pending', label: 'Pendiente' };
}

async function addFavoriteProfile() {
  if ($('#add-favorite-profile').disabled) return;
  const url = fields.favoriteProfileUrl.value.trim();
  if (!url) {
    toast('Introduce la URL del perfil de Creality Cloud.');
    return;
  }

  const button = $('#add-favorite-profile');
  button.disabled = true;
  try {
    const result = await api('/api/creality/favorites', { method: 'POST', body: { url } });
    if (!result.ok) {
      toast(errorMessage(result.error, result));
      return;
    }
    state.config.crealityFavorites = result.favorites;
    fields.favoriteProfileUrl.value = '';
    renderFavoriteProfiles(result.favorites);
    toast('Perfil añadido a favoritos.');
    if (confirm('Perfil guardado en Favoritos. ¿Quieres seguirlo también en Creality Cloud? Aceptar: seguir el perfil. Cancelar: dejarlo solo en Favoritos. Si después lo quitas de Favoritos, seguirás siguiéndolo.')) {
      await startFavoriteFollowing(result.userId);
    }
  } finally {
    button.disabled = false;
  }
}

async function startFavoriteFollowing(userId = '') {
  if (state.favoriteFollowing.running) return;
  state.favoriteFollowing = { running: true, completed: 0, total: 0 };
  renderFavoriteProfiles(state.config.crealityFavorites);
  const endpoint = userId ? `/api/creality/favorites/${encodeURIComponent(userId)}/follow` : '/api/creality/favorites/following/refresh';
  try {
    const result = await api(endpoint, { method: 'POST' });
    if (!result.ok) {
      state.favoriteFollowing = { running: false };
      renderFavoriteProfiles(state.config.crealityFavorites);
      toast(errorMessage(result.error, result));
      return;
    }
    state.favoriteFollowing = result.job;
    toast(userId ? 'Comprobando y siguiendo el perfil…' : 'Revisión del seguimiento iniciada.');
    pollFavoriteFollowing();
  } catch {
    state.favoriteFollowing = { running: false };
    renderFavoriteProfiles(state.config.crealityFavorites);
    toast('No se pudo iniciar la revisión del seguimiento.');
  }
}

function pollFavoriteFollowing() {
  if (favoriteFollowingPollTimer) clearTimeout(favoriteFollowingPollTimer);
  favoriteFollowingPollTimer = setTimeout(async () => {
    favoriteFollowingPollTimer = null;
    try {
      const result = await api('/api/creality/favorites/following');
      if (!result.ok) throw new Error();
      state.favoriteFollowing = result.job;
      state.config.crealityFavoriteFollowing = result.following || {};
      renderFavoriteProfiles(state.config.crealityFavorites);
      if (result.job.running) pollFavoriteFollowing();
      else toast(result.job.error ? errorMessage(result.job.error) : result.job.errors
        ? 'La revisión terminó con perfiles sin verificar. Consulta su estado y vuelve a intentarlo.'
        : result.job.kind === 'follow' ? 'Seguimiento comprobado: perfil seguido.' : 'Revisión del seguimiento completada.');
    } catch {
      state.favoriteFollowing = { running: false };
      renderFavoriteProfiles(state.config.crealityFavorites);
      toast('No se pudo consultar el progreso del seguimiento. Recarga la página para recuperarlo.');
    }
  }, 1500);
}

async function refreshFavoriteProfiles() {
  const button = $('#refresh-favorite-profiles');
  setFavoriteRefreshButtonLoading(true, 'Iniciando...');
  let started = false;
  try {
    const result = await api('/api/creality/favorites/refresh', { method: 'POST' });
    if (!result.ok) {
      toast(errorMessage(result.error, result));
      return;
    }
    state.config.crealityFavorites = result.favorites || [];
    state.favoriteProfilesRefreshRunning = true;
    renderFavoriteProfiles(state.config.crealityFavorites);
    started = true;
    setFavoriteRefreshButtonLoading(true);
    startFavoriteRefreshPolling();
    toast(result.alreadyRunning
      ? 'La actualización de perfiles continúa en segundo plano.'
      : 'Actualización de perfiles iniciada en segundo plano.');
  } finally {
    if (!started) setFavoriteRefreshButtonLoading(false);
  }
}

function startFavoriteRefreshPolling() {
  if (favoriteRefreshPollTimer) clearInterval(favoriteRefreshPollTimer);
  favoriteRefreshPollCount = 0;

  const poll = async () => {
    favoriteRefreshPollCount += 1;
    const result = await api('/api/status');
    if (!result.ok) return;

    const profiles = result.config?.crealityFavorites || [];
    state.config.crealityFavorites = profiles;
    renderFavoriteProfiles(profiles);
    const active = result.favoriteProfilesRefreshRunning === true;
    state.favoriteProfilesRefreshRunning = active;
    setFavoriteRefreshButtonLoading(active);
    if (!active || favoriteRefreshPollCount >= 600) {
      clearInterval(favoriteRefreshPollTimer);
      favoriteRefreshPollTimer = null;
      setFavoriteRefreshButtonLoading(false);
    }
  };

  favoriteRefreshPollTimer = setInterval(poll, 3000);
  poll().catch(() => {});
}

function setFavoriteRefreshButtonLoading(loading, label = 'Actualizando...') {
  const button = $('#refresh-favorite-profiles');
  button.disabled = loading;
  button.textContent = loading ? label : 'Actualizar';
  button.setAttribute('aria-busy', String(loading));
}

function setCrealityUserMenu(open) {
  fields.crealityUserMenu.hidden = !open;
  fields.crealityUserAvatar.setAttribute('aria-expanded', String(open));
  if (open) {
    fields.crealityUserMenu.querySelector('[role="menuitem"]:not([aria-disabled="true"])')?.focus();
  }
}

function renderPointsHistory(points = {}) {
  const timezone = state.config?.timezone || state.config?.tasks?.creality?.timezone || 'Europe/Madrid';
  const transactions = Array.isArray(points.transactions) ? points.transactions : [];
  const { periods, currentKey } = buildPointPeriods(state.pointsHistory.unit, state.pointsHistory.offset, timezone);
  const availableKeys = new Set(periods.map((period) => period.key));
  const selectedKey = availableKeys.has(state.pointsHistory.selectedKey)
    ? state.pointsHistory.selectedKey
    : currentKey;
  state.pointsHistory.selectedKey = selectedKey;
  const totals = Object.fromEntries(periods.map((period) => [period.key, 0]));
  const byTask = new Map();
  const legacyDoubleCheckins = legacyDoubleCheckinKeys(transactions);
  for (const transaction of transactions) {
    const amount = Number(transaction?.amount) || 0;
    const period = periods.find((candidate) => candidate.key === pointPeriodKey(transaction?.date, state.pointsHistory.unit));
    if (amount <= 0 || !period) continue;
    totals[period.key] += amount;
    if (period.key !== selectedKey) continue;
    const occurrenceKey = pointTransactionOccurrenceKey(transaction);
    const storedTask = legacyDoubleCheckins.has(occurrenceKey)
      && !transaction.sourceType
      && pointsTaskLabel(transaction.type) === 'Descargas realizadas'
      ? 'Check-in diario'
      : transaction.type || transaction.sourceType || 'Otros';
    const task = pointsTaskLabel(storedTask, amount);
    byTask.set(task, (byTask.get(task) || 0) + amount);
  }

  const max = Math.max(1, ...Object.values(totals));
  fields.pointsHistoryChart.innerHTML = periods.map((period) => {
    const amount = totals[period.key];
    const height = Math.max(4, Math.round((amount / max) * 100));
    return `<div class="points-history-bar ${period.key === currentKey ? 'is-current' : ''} ${period.key === selectedKey ? 'is-selected' : ''}" data-period-key="${escapeHtml(period.key)}" role="button" tabindex="0" title="${escapeHtml(period.title)}: ${formatPoints(amount)} puntos" aria-label="${escapeHtml(period.title)}: ${formatPoints(amount)} puntos">
      <div class="points-history-bar-value">${formatPoints(amount)}</div>
      <span style="height:${height}%"></span>
      <small>${escapeHtml(period.label)}</small>
    </div>`;
  }).join('');

  const rows = limitPointSummaryRows([...byTask.entries()].sort((left, right) => right[1] - left[1]));
  const selectedPeriod = periods.find((period) => period.key === selectedKey) || periods[periods.length - 1];
  fields.pointsSummaryPeriod.innerHTML = `<span>${escapeHtml(selectedPeriod.label)}</span><strong>+${formatPoints(totals[selectedKey])} pts</strong>`;
  fields.pointsTaskSummary.innerHTML = rows.length
    ? `<table class="points-summary-table"><tbody>${rows.map(([task, amount]) => `<tr><th scope="row">${escapeHtml(task)}</th><td>+${formatPoints(amount)}</td></tr>`).join('')}</tbody></table>`
    : '<p class="muted">Todavía no hay movimientos de puntos disponibles.</p>';
  for (const button of $$('.points-unit-button')) {
    button.classList.toggle('is-active', button.dataset.pointsUnit === state.pointsHistory.unit);
  }
  $('#points-history-next').disabled = state.pointsHistory.offset >= 0;
}

function legacyDoubleCheckinKeys(transactions) {
  const groups = new Map();
  for (const transaction of transactions) {
    if (transaction?.sourceType || Number(transaction?.amount) <= 1) continue;
    const task = pointsTaskLabel(transaction?.type || 'Otros');
    if (task !== 'Check-in diario' && task !== 'Descargas realizadas') continue;
    const key = pointTransactionOccurrenceKey(transaction);
    const tasks = groups.get(key) || new Set();
    tasks.add(task);
    groups.set(key, tasks);
  }
  return new Set([...groups.entries()]
    .filter(([, tasks]) => tasks.has('Check-in diario') && tasks.has('Descargas realizadas'))
    .map(([key]) => key));
}

function pointTransactionOccurrenceKey(transaction = {}) {
  return `${transaction.date || ''}|${transaction.time || ''}|${Number(transaction.amount) || 0}`;
}

function limitPointSummaryRows(rows, maximum = 7) {
  if (rows.length <= maximum) return rows;
  const namedRows = rows.filter(([task]) => task !== 'Otros');
  const visibleRows = namedRows.slice(0, maximum - 1);
  const visibleTasks = new Set(visibleRows.map(([task]) => task));
  const otherAmount = rows.reduce((total, [task, amount]) => (
    visibleTasks.has(task) ? total : total + amount
  ), 0);
  return [...visibleRows, ['Otros', otherAmount]];
}

function pointsTaskLabel(value, amount = 0) {
  const task = String(value || '').replace(/\s+/g, ' ').trim();
  const normalized = task.toLowerCase();
  if (normalized === 'convert') return 'Conversión';
  if (normalized === 'add a device') return 'Añadir dispositivo';
  if (normalized === 'edit profile') return 'Completar perfil';
  if (normalized === 'upload models') return 'Subida de diseños';
  if (/lucky draw|lottery|loter[ií]a|raffle/.test(normalized)) return 'Lotería';
  if (/model has received the support of|ha recibido el apoyo de|support of/.test(normalized) || /^(?:impulsos|impulsos recibidos)$/.test(normalized)) return 'Impulsos recibidos';
  if (/model has reached \d+ usage|ha alcanzado \d+ usos|reached \d+ usage|^descargas(?: de tus diseños| recibidas)?$/.test(normalized)) return 'Descargas recibidas';
  if (/^download models$|^descargas realizadas$/.test(normalized)) return 'Descargas realizadas';
  if (normalized === 'descarga de diseños') return Number(amount) > 1 ? 'Descargas recibidas' : 'Descargas realizadas';
  if (/download|descarga/.test(normalized)) return 'Descargas realizadas';
  if (/like|me gusta|favorite|favorito/.test(normalized)) return 'Dar me gusta';
  if (/comment|comentario/.test(normalized)) return 'Comentarios';
  if (/finish|print|impres|imprimir/.test(normalized)) return 'Enviar una impresión';
  if (/^model boost$|^impulsos dados$/.test(normalized)) return 'Impulsos dados';
  if (normalized === 'impulsar diseños') return Number(amount) > 1 ? 'Impulsos recibidos' : 'Impulsos dados';
  if (/boost|impuls/.test(normalized)) return 'Impulsos dados';
  if (/check.?in|checkin|registro diario/.test(normalized)) return 'Check-in diario';
  if (/collection|colecci/.test(normalized)) return 'Añadir a la colección';
  return task || 'Otros';
}

function buildPointPeriods(unit, offset, timezone) {
  const today = dateFromKey(localDateKey(new Date(), timezone));
  const currentStart = pointStart(today, unit);
  shiftPointPeriod(currentStart, unit, offset);
  const periods = Array.from({ length: 7 }, (_, index) => {
    const start = new Date(currentStart);
    shiftPointPeriod(start, unit, -(6 - index));
    const key = pointPeriodKey(localDateKey(start, timezone), unit);
    const end = new Date(start);
    shiftPointPeriod(end, unit, 1);
    end.setDate(end.getDate() - 1);
    return {
      key,
      label: pointPeriodLabel(start, unit, timezone),
      title: pointPeriodTitle(start, end, unit, timezone)
    };
  });
  return { periods, currentKey: pointPeriodKey(localDateKey(currentStart, timezone), unit) };
}

function pointPeriodKey(dateValue, unit) {
  if (!dateValue) return '';
  const date = dateFromKey(dateValue);
  return localDateKey(pointStart(date, unit), 'UTC');
}

function pointStart(date, unit) {
  const start = new Date(date);
  if (unit === 'weeks') {
    const day = start.getDay() || 7;
    start.setDate(start.getDate() - day + 1);
  } else if (unit === 'months') {
    start.setDate(1);
  } else if (unit === 'years') {
    start.setMonth(0, 1);
  }
  start.setHours(12, 0, 0, 0);
  return start;
}

function shiftPointPeriod(date, unit, amount) {
  if (unit === 'weeks') date.setDate(date.getDate() + amount * 7);
  else if (unit === 'months') date.setMonth(date.getMonth() + amount);
  else if (unit === 'years') date.setFullYear(date.getFullYear() + amount);
  else date.setDate(date.getDate() + amount);
}

function dateFromKey(value) {
  return new Date(`${value}T12:00:00`);
}

function pointPeriodLabel(start, unit, timezone) {
  let label;
  if (unit === 'years') label = new Intl.DateTimeFormat('es-ES', { timeZone: timezone, year: 'numeric' }).format(start);
  else if (unit === 'months') label = new Intl.DateTimeFormat('es-ES', { timeZone: timezone, month: 'short', year: '2-digit' }).format(start).replace('.', '');
  else if (unit === 'weeks') label = new Intl.DateTimeFormat('es-ES', { timeZone: timezone, day: '2-digit', month: 'short' }).format(start).replace('.', '');
  else label = new Intl.DateTimeFormat('es-ES', { timeZone: timezone, weekday: 'short', day: 'numeric' }).format(start).replace('.', '');
  return label.charAt(0).toUpperCase() + label.slice(1);
}

function pointPeriodTitle(start, end, unit, timezone) {
  if (unit === 'years') return new Intl.DateTimeFormat('es-ES', { timeZone: timezone, year: 'numeric' }).format(start);
  if (unit === 'months') return new Intl.DateTimeFormat('es-ES', { timeZone: timezone, month: 'long', year: 'numeric' }).format(start);
  return `${formatPointsDate(localDateKey(start, timezone), timezone)} - ${formatPointsDate(localDateKey(end, timezone), timezone)}`;
}

function formatPoints(value) {
  return new Intl.NumberFormat('es-ES', { maximumFractionDigits: 0 }).format(value);
}

function formatPointsDate(date, timezone) {
  return new Intl.DateTimeFormat('es-ES', { timeZone: timezone, day: '2-digit', month: '2-digit' }).format(new Date(`${date}T12:00:00`));
}

function formatPointsChartDate(date, timezone) {
  return new Intl.DateTimeFormat('es-ES', { timeZone: timezone, weekday: 'short', day: 'numeric' }).format(new Date(`${date}T12:00:00`)).replace('.', '');
}

function localDateKey(date, timezone) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  }).formatToParts(date);
  const values = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  return `${values.year}-${values.month}-${values.day}`;
}

function renderHealthSummary() {
  const health = state.healthMetrics || {};
  const paused = health.state === 'paused';
  const degraded = health.state === 'degraded';
  const sessionRequired = paused && health.reasonCode === 'LOGIN_REQUIRED';
  const status = sessionRequired ? 'Sesión cerrada' : paused ? 'Detenido' : degraded ? 'Intermitente' : 'Activo';
  const pauseDetail = sessionRequired
    ? 'Automatizaciones pausadas hasta que vuelvas a iniciar sesión'
    : paused && health.pausedUntil
    ? `Hasta ${formatDate(health.pausedUntil)}${health.pauseSource === 'retry-after' ? ' · indicado por Retry-After' : ''}`
    : paused ? (health.reason || '')
      : degraded ? 'Tasa de éxito inferior al 80%' : 'Automatizaciones disponibles';
  const attempts = Math.max(0, Number(health.attempts) || 0);
  const successes = Math.max(0, Number(health.successes) || 0);
  const incidents = Math.max(0, Number(health.failures) || 0);
  const latestExecution = health.latestExecution || { status: 'none', label: 'Sin datos', detail: '' };
  const latestDetail = latestExecution.detail ? formatDate(latestExecution.detail) : 'Todavía no hay ejecuciones';

  fields.healthSummary.innerHTML = `
    <div class="health-cell health-state ${paused ? 'is-paused' : degraded ? 'is-degraded' : 'is-active'}">
      <span>Estado</span><strong>${escapeHtml(status)}</strong><small>${escapeHtml(pauseDetail)}</small>
      ${paused ? '<button class="health-resume-button" type="button" data-action="resume-automations">Reanudar automatizaciones</button>' : ''}
    </div>
    <div class="health-cell"><span>Éxito · 24 h</span><strong>${successes}/${attempts}</strong><small>${Math.max(0, Number(health.successRate) || 0)}%</small></div>
    <div class="health-cell"><span>Fallos · 24 h</span><strong>${incidents}</strong><small>Ejecuciones no completadas</small></div>
    <div class="health-cell latest-execution is-${escapeHtml(latestExecution.status)}"><span>Última ejecución</span><strong>${escapeHtml(latestExecution.label)}</strong><small>${escapeHtml(latestDetail)}</small></div>
  `;
}

function openRunDetailKeys() {
  // The logs view refreshes every 10 s; remember which panels the user expanded.
  const keys = new Set();
  for (const article of fields.runs.querySelectorAll('article.run[data-run-id]')) {
    article.querySelectorAll('details').forEach((panel, index) => {
      if (panel.open) keys.add(`${article.dataset.runId}:${index}`);
    });
  }
  return keys;
}

function logPresentation(run) {
  let status = run.status;
  const title = taskLabel(run.taskId);
  if (run.taskId !== 'madeToShine') return { status, heading: title + ' · ' + labelStatus(status) };
  const { action, progress, ballot, prizes, execution, trigger } = run.details || {};
  const labels = { creators: 'Premios a los creadores del año', models: 'Premios a los modelos del año',
    draw: 'Sorteo del canal 7', sync: 'Comprobación diaria', refresh: 'Consulta', run: 'Votación programada',
    import: 'Importación', choices: 'Elecciones guardadas', enable: 'Activación' };
  const indicators = [{ label: 'Canal', value: execution?.label || 'API', tone: execution?.channel === 'api' ? 'is-positive' : '' }];
  // Older failures could carry a snapshot from a previous round.
  const groups = status === 'error' && !trigger ? null : progress?.groups;
  const index = ['creators', 'models'].indexOf(action);
  const count = (label, group) => {
    if (group) indicators.push({ label, value: group.used + '/' + group.total,
      tone: group.total && group.used === group.total ? 'is-positive' : 'is-pending' });
  };
  if (index >= 0) {
    const group = groups?.[index];
    if (status === 'success' && (!group?.total || group.used !== group.total))
      status = /pendiente de confirmar/i.test(run.message) ? 'pending' : 'failed';
    count('Votos', group);
    if (ballot) {
      indicators.push({label:'Intentos', value:String(ballot.attempted), tone:''},
        {label:'Nuevos confirmados', value:String(ballot.confirmed), tone:''});
    }
  } else if (action === 'draw') {
    if (prizes?.length) indicators.push({label:'Resultado', value:prizes.join(' · '), tone:''});
    if (progress?.tickets != null) indicators.push({label:'Boletos disponibles', value:String(progress.tickets), tone:''});
  } else {
    count('Creadores', groups?.[0]);
    count('Modelos', groups?.[1]);
  }
  const outcome = {pending:'Pendiente de confirmación', failed:'Incompleta',
    skipped:index >= 0 ? 'Ya completada' : 'Sin sorteo', success:index >= 0 ? 'Completada' : 'Correcto'};
  return { status, indicators, heading: [title, labels[action], outcome[status] || labelStatus(status)].filter(Boolean).join(' · ') };
}

function renderRuns() {
  const browserDiagnosticsOpen = fields.runs.querySelector('.browser-lifecycle-diagnostics')?.open === true;
  const openDetails = openRunDetailKeys();
  fields.runs.innerHTML = '';
  for (const run of state.logs.items) {
    const item = document.createElement('article');
    const view = logPresentation(run);
    item.className = `run run-${view.status}`;
    if (run.id) item.dataset.runId = run.id;
    item.innerHTML = `
      <div class="run-header"><div>
        <strong>${escapeHtml(view.heading)}</strong>
        <span>${formatDate(run.finishedAt || run.createdAt)} · ${escapeHtml(run.source || '')}</span>
      </div>
        <div class="run-indicators" role="group" aria-label="Indicadores de ejecución">
          ${(view.indicators || runIndicators(run)).map(({ label, value, tone }) => `<span class="${tone}">${label}: ${escapeHtml(value)}</span>`).join('')}
        </div>
      </div>
      <p>${escapeHtml(run.message || '')}</p>
      ${run.details?.selectionReason ? '<small>' + escapeHtml(run.details.selectionReason) + '</small>' : ''}
      ${renderRunDetails(run)}
      ${renderScreenshots(run.screenshots || [])}
    `;
    if (run.id) {
      item.querySelectorAll('details').forEach((panel, index) => {
        if (openDetails.has(`${run.id}:${index}`)) panel.open = true;
      });
    }
    fields.runs.append(item);
  }

  if (!state.logs.items.length) {
    fields.runs.innerHTML = '<p class="muted">Todavía no hay ejecuciones registradas.</p>';
  }
  fields.logsPage.textContent = `Página ${state.logs.page} de ${state.logs.totalPages}`;
  fields.logsPrev.disabled = state.logs.page <= 1;
  fields.logsNext.disabled = state.logs.page >= state.logs.totalPages;
  const browserDiagnostics = state.logs.browserDiagnostics;
  if (browserDiagnostics?.events?.length) {
    fields.runs.insertAdjacentHTML('beforeend', `<div class="diagnostic-list"><section class="diagnostic-entry"><details class="browser-lifecycle-diagnostics"><summary>Actividad de Chromium · registro global reciente</summary><p>Incluye aperturas, cierres y cambios entre tareas, independientemente de la página del historial. Conserva los últimos ${escapeHtml(String(browserDiagnostics.limit))} eventos sin valores de cookies.</p><pre>${escapeHtml(JSON.stringify(browserDiagnostics, null, 2))}</pre></details></section></div>`);
  }
  const browserDiagnosticsPanel = fields.runs.querySelector('.browser-lifecycle-diagnostics');
  if (browserDiagnosticsPanel) browserDiagnosticsPanel.open = browserDiagnosticsOpen;
  fields.downloadVisibleLogs.disabled = !state.logs.items.length && !browserDiagnostics?.events?.length;
}

function runIndicators(run) {
  const { channel, executed, points } = runOutcome(run);
  const channels = { api: 'API', browser: 'Chromium', mixed: 'API + Chromium', unknown: 'Desconocido' };
  const labels = { yes: 'Sí', no: 'No', pending: 'Pendiente', unverified: 'No verificado', unconfirmed: 'No confirmado', already_done: 'Ya realizada' };
  const tone = value => ({ yes: 'is-positive', no: 'is-negative', pending: 'is-pending' })[value] || '';
  return [
    { label: 'Canal', value: run.details?.execution?.label || channels[channel], tone: channel === 'api' ? 'is-positive' : ['browser','mixed'].includes(channel) ? 'is-pending' : '' },
    { label: 'Ejecutada', value: labels[executed], tone: tone(executed) },
    { label: 'Puntos', value: labels[points], tone: tone(points) }
  ];
}

function downloadVisibleLogs() {
  if (!state.logs.items.length && !state.logs.browserDiagnostics?.events?.length) return;
  const exportedAt = new Date();
  const lines = [
    'CC Tools - Logs',
    `Exportados: ${formatDate(exportedAt.toISOString())}`,
    `Página: ${state.logs.page} de ${state.logs.totalPages}`,
    ''
  ];

  for (const run of state.logs.items) {
    lines.push('='.repeat(72));
    const view = logPresentation(run);
    lines.push(view.heading);
    lines.push(`Fecha: ${formatDate(run.finishedAt || run.createdAt)} · Origen: ${run.source || '-'}`);
    lines.push((view.indicators || runIndicators(run)).map(({ label, value }) => `${label}: ${value}`).join(' · '));
    if (run.scheduledFor) lines.push(`Programada para: ${formatDate(run.scheduledFor)}`);
    if (run.message) lines.push('', run.message);
    if (run.details?.selectionReason) lines.push(run.details.selectionReason);
    if (run.details && Object.keys(run.details).length) {
      lines.push('', 'Datos técnicos:', JSON.stringify(run.details, null, 2));
    }
    if (run.screenshots?.length) lines.push('', `Capturas: ${run.screenshots.join(', ')}`);
    lines.push('');
  }

  if (state.logs.browserDiagnostics?.events?.length) {
    lines.push('', 'Actividad de Chromium · registro global reciente (independiente de la página):',
      JSON.stringify(state.logs.browserDiagnostics, null, 2));
  }
  const blob = new Blob([lines.join('\n')], { type: 'text/plain;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  const stamp = exportedAt.toISOString().replace(/[:.]/g, '-');
  link.href = url;
  link.download = `cc-tools-logs-${stamp}.txt`;
  document.body.append(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}

function renderDailyCounters() {
  if (!state.config) return;
  const tasks = state.config.tasks;
  const catalog = state.config.dailyProgress?.catalog;
  const entries = catalog?.userId === String(state.config.crealityProfile?.userId || '') ? catalog?.entries || {} : {};
  renderDailyBadge(fields.crealityDailyBadge, state.dailyCounters.creality, 1);
  renderDailyBadge(fields.finishPrintDailyBadge, state.dailyCounters.finishPrint, tasks.finishPrint.totalDailyLimit ?? tasks.finishPrint.dailyLimit ?? 10);
  renderDailyBadge(fields.modelsDailyBadge, state.dailyCounters.modelDownloads, state.dailyLimits.modelDownloads || tasks.modelDownloads.dailyLimit);
  renderDailyBadge(fields.commentsDailyBadge, state.dailyCounters.comments, state.dailyLimits.comments || tasks.comments.dailyLimit || 0);
  renderDailyBadge(fields.boostsDailyBadge, state.dailyCounters.modelBoosts, 1);
  fields.boostsDailyBadge.title = `Boost diario: máximo 1. Boletos disponibles: ${tasks.modelBoosts.availableBoosts || 0}.`;
  renderDailyBadge(fields.likesDailyBadge, state.dailyCounters.modelLikes, tasks.modelLikes.dailyLimit || 1);
  renderDailyBadge(fields.makeNowDailyBadge, state.dailyCounters.makeNow, 1);
  renderDailyBadge(fields.rateMakeDailyBadge, state.dailyCounters.rateMake, state.dailyLimits.rateMake || 2);
  renderDailyBadge(fields.collectionsDailyBadge, state.dailyCounters.modelCollections, tasks.modelCollections.dailyLimit || 1);
  fields.modelsDailyBadge.title = `Descargas recompensadas hoy. Objetivo programado: ${tasks.modelDownloads.dailyLimit}.`;
  fields.commentsDailyBadge.title = `Comentarios recompensados hoy. Objetivo programado: ${tasks.comments.dailyLimit}.`;
  fields.finishPrintDailyBadge.title = `Impresiones recompensadas hoy / objetivo total diario. Cupo de Creality Cloud: ${state.dailyLimits.finishPrint || 10}.`;
  renderShineVisibility();
  const badges = { finishPrint: fields.finishPrintDailyBadge, modelDownloads: fields.modelsDailyBadge,
    comments: fields.commentsDailyBadge, modelBoosts: fields.boostsDailyBadge, modelLikes: fields.likesDailyBadge,
    modelCollections: fields.collectionsDailyBadge, makeNow: fields.makeNowDailyBadge,
    uploadDesigns: fields.uploadsDailyBadge, rateMake: fields.rateMakeDailyBadge };
  for (const [id, badge] of Object.entries(badges)) {
    const card = badge?.closest?.('.tool-card');
    if (!card) continue;
    const entry = entries[id];
    const suspended = id === 'rateMake' && state.config.rateProfileAvailable !== true;
    const paused = suspended || entry?.missingDays > 0;
    card.hidden = state.config.hideUnavailableModules !== false && (entry?.missingDays >= 2 || (suspended && !entry));
    let notice = card.querySelector('.cc-task-unavailable');
    if (paused && !card.hidden) {
      if (!notice) {
        notice = document.createElement('span');
        notice.className = 'cc-task-unavailable';
        card.querySelector('.tool-card-content').append(notice);
      }
      notice.textContent = entry?.missingDays ? 'Programación desactivada: tarea no disponible en CC'
        : entry ? 'Tarea disponible en CC. Valoración de perfiles deshabilitada en CC Tools Dev.'
        : 'Valoración de perfiles deshabilitada en CC Tools Dev. Disponibilidad en CC sin comprobar.';
    } else notice?.remove();
    if (paused) {
      badge.textContent = 'En pausa';
      badge.classList.remove('is-complete');
      badge.title = notice?.textContent || 'Programación en pausa.';
    } else if (entry) {
      renderDailyBadge(badge, state.dailyCounters[id], entry.limit);
      badge.title = 'Progreso diario en Creality Cloud';
    }
  }
}

function renderDailyBadge(node, count, max) {
  const safeCount = Math.max(0, Number(count) || 0);
  const safeMax = Math.max(0, Number(max) || 0);
  node.textContent = `${safeCount}/${safeMax}`;
  node.classList.toggle('is-complete', safeMax > 0 && safeCount >= safeMax);
}

function requiredModelWindowMinutes() {
  const dailyLimit = Math.max(0, Math.min(10, Number(fields.modelsDailyLimit.value) || 0));
  const minIntervalMinutes = Math.max(10, Number(fields.modelsMinInterval.value) || 10);
  return dailyLimit * (minIntervalMinutes + 2);
}

async function runCommentsWithProgress() {
  if (!(await saveConfig({ includeComments: true }))) return;
  fields.commentsConfigModal.hidden = true;
  await runWithProgress({
    title: 'Comentarios',
    steps: ['Abriendo el diseño...', 'Publicando comentario', 'Resultado'],
    activeMessage: 'Verificando su recompensa diaria...',
    endpoint: '/api/tasks/comments/run',
    after: async () => loadDesigns(1)
  });
}

function renderBoostDailyLimit() {
  const completed = Number(state.dailyCounters.modelBoosts) >= 1;
  const tickets = Math.max(0, Number(state.config.tasks.modelBoosts.availableBoosts) || 0);
  const message = completed
    ? 'Boost diario completado. Las ejecuciones manuales y programadas están bloqueadas hasta mañana; solo se recompensa uno al día.'
    : 'Solo se permite un boost al día, manual o programado. Una ejecución completada bloquea las siguientes hasta mañana.';
  const button = $('#run-boosts-now');
  button.disabled = completed || tickets === 0;
  button.title = completed ? message : tickets === 0 ? 'No hay boletos boost disponibles.' : message;
  $('#boosts-daily-status').textContent = `${message} Boletos disponibles: ${tickets}.`;
  $('#save-boosts-config span').textContent = completed ? 'Programar desde mañana' : 'Programar';
}

async function runBoostsWithProgress() {
  if (Number(state.dailyCounters.modelBoosts) >= 1) {
    toast('Ya se ha utilizado el boost de hoy. La ejecución manual está bloqueada hasta mañana.');
    return;
  }
  if (!(await saveConfig({ includeModelBoosts: true }))) return;
  fields.boostsConfigModal.hidden = true;
  await runWithProgress({
    title: 'Impulsar diseños',
    steps: ['Consultando boletos...', 'Aplicando boost', 'Verificando recompensa y lotería'],
    activeMessage: 'Buscando diseños...',
    endpoint: '/api/tasks/model-boosts/run',
    after: async () => loadDesigns(1)
  });
}

function requiredFinishPrintWindowMinutes(records = []) {
  const dailyLimit = Math.max(0, Math.min(10, Number(fields.finishPrintDailyLimit.value) || 0));
  const minIntervalMinutes = Math.max(10, Number(fields.finishPrintMinInterval.value) || 10);
  const knownDurations = records
    .map((file) => Math.ceil(Math.max(0, Number(file?.printTime) || 0) / 60))
    .filter((minutes) => minutes > 0);
  const durationMinutes = knownDurations.length ? Math.max(...knownDurations) : 10;
  return dailyLimit * (durationMinutes + minIntervalMinutes + 5);
}

function adjustFinishPrintWindow(records = []) {
  const requiredMinutes = requiredFinishPrintWindowMinutes(records);
  if (requiredMinutes > 24 * 60) {
    toast(`La programación necesita ${requiredMinutes} minutos y no cabe en una ventana diaria. Reduce las impresiones, el intervalo o la duración de los archivos.`);
    return false;
  }
  if (finishPrintWindowDurationMinutes() >= requiredMinutes) return true;
  fields.finishPrintWindowEnd.value = addMinutesToClock(fields.finishPrintWindowStart.value, requiredMinutes);
  toast(`Necesitas al menos ${requiredMinutes} minutos de ventana. He ajustado la hora de fin.`);
  return true;
}

function finishPrintWindowDurationMinutes() {
  return windowDurationMinutes(fields.finishPrintWindowStart.value, fields.finishPrintWindowEnd.value);
}

function modelWindowDurationMinutes() {
  return windowDurationMinutes(fields.modelsWindowStart.value, fields.modelsWindowEnd.value);
}

function windowDurationMinutes(startValue, endValue) {
  const start = clockToMinutes(startValue);
  const end = clockToMinutes(endValue);
  let minutes = end - start;
  if (minutes <= 0) minutes += 24 * 60;
  return minutes;
}

function clockToMinutes(value) {
  const match = String(value || '').match(/^(\d{1,2}):(\d{2})$/);
  if (!match) return 0;
  return Math.min(23, Math.max(0, Number(match[1]))) * 60
    + Math.min(59, Math.max(0, Number(match[2])));
}

function addMinutesToClock(value, minutesToAdd) {
  const total = (clockToMinutes(value) + Math.max(0, Number(minutesToAdd) || 0)) % (24 * 60);
  const hours = Math.floor(total / 60);
  const minutes = total % 60;
  return `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}`;
}

function renderDesigns() {
  const profilesEnabled = state.designs.printProfilesEnabled === true;
  for (const element of $$('[data-design-profiles]')) element.hidden = !profilesEnabled;
  const columns = profilesEnabled ? 10 : 9;
  fields.designsTableBody.innerHTML = '';
  for (const heading of $$('.designs-table th[data-design-sort-column]')) {
    const active = heading.dataset.designSortColumn === state.designs.sort.key;
    const direction = active ? state.designs.sort.direction : '';
    heading.setAttribute('aria-sort', active ? (direction === 'asc' ? 'ascending' : 'descending') : 'none');
    const indicator = heading.querySelector('.design-sort-indicator');
    if (indicator) indicator.textContent = active ? (direction === 'asc' ? '↑' : '↓') : '↕';
    heading.querySelector('.design-sort-button')?.classList.toggle('is-active', active);
  }

  // Designs by favorite authors: own box (tbody) above the rest, unpaginated.
  const favoriteItems = state.designs.favoriteItems || [];
  fields.designsFavoriteBody.innerHTML = '';
  fields.designsFavoriteBody.hidden = favoriteItems.length === 0;
  if (favoriteItems.length) {
    const heading = document.createElement('tr');
    heading.className = 'designs-group-heading';
    heading.innerHTML = `<td colspan="${columns}"><button id="toggle-design-favorites" class="designs-favorites-toggle" type="button" aria-expanded="${!designFavoritesCollapsed}" title="${designFavoritesCollapsed ? 'Expandir' : 'Contraer'} autores favoritos" ${designSelection.busy ? 'disabled' : ''}><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m9 5 7 7-7 7"/></svg><span>Autores favoritos (${favoriteItems.length})</span><span class="designs-favorites-toggle-action">${designFavoritesCollapsed ? 'Expandir' : 'Contraer'}</span></button></td>`;
    fields.designsFavoriteBody.append(heading);
    if (!designFavoritesCollapsed) {
      for (const design of favoriteItems) fields.designsFavoriteBody.append(designRow(design));
    }
    if (state.designs.items.length) {
      const rest = document.createElement('tr');
      rest.className = 'designs-group-heading is-rest';
      rest.innerHTML = `<td colspan="${columns}">Resto de diseños (${state.designs.total})</td>`;
      fields.designsTableBody.append(rest);
    }
  }

  for (const design of state.designs.items) fields.designsTableBody.append(designRow(design));

  if (!state.designs.items.length && !favoriteItems.length) {
    const message = state.designs.query || designFiltersAreActive()
      ? 'No se encontraron diseños que coincidan con la búsqueda o los filtros.'
      : 'Todavía no hay diseños descargados.';
    fields.designsTableBody.innerHTML = `<tr><td colspan="${columns}">${message}</td></tr>`;
  }

  fields.designsPage.textContent = `Página ${state.designs.page} de ${state.designs.totalPages}`;
  $('#designs-prev').disabled = state.designs.page <= 1;
  $('#designs-next').disabled = state.designs.page >= state.designs.totalPages;
  $('#designs-page-number').max = String(state.designs.totalPages);
  $('#designs-page-number').value = String(state.designs.page);
  $('#designs-page-number').disabled = designSelection.busy || state.designs.totalPages <= 1;
  $('#designs-page-go').disabled = designSelection.busy || state.designs.totalPages <= 1;
  renderDesignSelection();
}

function findLoadedDesign(predicate) {
  return state.designs.items.find(predicate) || (state.designs.favoriteItems || []).find(predicate);
}

function designRow(design) {
  const row = document.createElement('tr');
  row.classList.toggle('is-favorite-author', designBelongsToFavoriteAuthor(design));
  row.innerHTML = `
      <td>${formatShortDate(design.updatedAt || design.downloadedAt)}</td>
      <td><a class="compact-design-title" title="${escapeHtml(design.title || 'Diseño sin título')}" href="${escapeHtml(design.url)}" target="_blank" rel="noreferrer">${escapeHtml(design.title || 'Diseño sin título')}</a></td>
      <td>${designAuthorCell(design)}</td>
      <td>${designCategoryCell(design)}</td>
      <td>${statusIcon('heart', design.likeCompleted, design.likeActionState, design.id, 'like')}</td>
      <td>${statusIcon('bookmark', design.collectionCompleted, design.collectionActionState, design.id, 'collection')}</td>
      <td>${commentStatusIcon(design.commentCompleted)}</td>
      <td>${boostStatusIcon(design.boostCount)}</td>
      ${state.designs.printProfilesEnabled ? `<td class="design-profile-column">${printProfileStatusIcon(design)}</td>` : ''}
      <td class="design-delete-column"><button class="favorite-profile-remove design-delete-button" type="button" data-delete-design="${escapeHtml(design.id)}" title="Eliminar de la lista" aria-label="Eliminar ${escapeHtml(design.title || 'diseño')} de la lista"><svg viewBox="0 0 448 512" aria-hidden="true"><path d="M135.2 17.7L128 32H32C14.3 32 0 46.3 0 64S14.3 96 32 96H416c17.7 0 32-14.3 32-32s-14.3-32-32-32H320l-7.2-14.3C307.4 6.8 296.3 0 284.2 0H163.8c-12.1 0-23.2 6.8-28.6 17.7zM416 128H32L53.2 467c1.6 25.3 22.6 45 48 45H346.8c25.4 0 46.5-19.7 48-45L416 128z"/></svg></button></td>
    `;
  return row;
}

function designBelongsToFavoriteAuthor(design = {}) {
  const authorId = String(design.ownerUserId || design.favoriteProfileId || '').trim();
  if (!authorId) return false;
  return (state.config?.crealityFavorites || [])
    .some((profile) => String(profile?.userId || '').trim() === authorId);
}

function renderDesignFavoriteAuthorFilter(profiles = []) {
  const selected = fields.designsFilterFavoriteAuthor.value
    || state.designs.filters?.favoriteAuthor
    || 'all';
  fields.designsFilterFavoriteAuthor.innerHTML = [
    '<option value="all">Todos</option>',
    ...profiles.map((profile) => `<option value="${escapeHtml(profile.userId)}">${escapeHtml(profile.name || `Perfil ${profile.userId}`)}</option>`)
  ].join('');
  fields.designsFilterFavoriteAuthor.value = profiles.some((profile) => profile.userId === selected) ? selected : 'all';
}

async function advanceWizard() {
  const active = $('.wizard-step.is-visible');
  const step = Number(active.dataset.wizardStep);

  if (step === 1) {
    const result = await api('/api/tasks/creality/login/close', { method: 'POST' });
    if (!result.ok) {
      toast(result.error);
      return;
    }
    profileRefreshAttempted = false;
    refreshSetupAccountData();
  }

  if (step === 2) {
    const saved = await saveWizardTelegram();
    if (!saved) return;
  }

  if (step === 3) {
    await completeWizard();
    return;
  }

  showWizardStep(step + 1);
}

async function saveWizardTelegram({ requireCredentials = false } = {}) {
  const token = $('#wizard-telegram-token').value.trim();
  const chatId = $('#wizard-telegram-chat').value.trim();
  const hasSavedToken = Boolean(state.config.telegram.botToken);

  if (!token && !chatId && !state.config.telegram.enabled && !requireCredentials) {
    return true;
  }

  if ((!token && !hasSavedToken) || !chatId) {
    toast('Introduce el Bot token y el Chat ID para configurar Telegram.');
    return false;
  }

  fields.telegramEnabled.checked = true;
  fields.telegramToken.value = token;
  fields.telegramChat.value = chatId;
  fields.notifySuccess.checked = true;
  fields.notifyError.checked = true;
  fields.notifyDesignDownload.checked = true;
  fields.notifyDesignError.checked = true;
  fields.notifyModelLike.checked = true;
  fields.notifyModelLikeError.checked = true;
  return saveConfig({ includeTelegram: true });
}

function maybeShowWizard() {
  if (!state.config.setup?.assistantCompleted && fields.wizardModal.hidden) {
    $('#wizard-telegram-chat').value = fields.telegramChat.value;
    showWizardStep(1);
    fields.wizardModal.hidden = false;
  }
}

function showWizardStep(step) {
  for (const panel of $$('.wizard-step')) {
    panel.classList.toggle('is-visible', Number(panel.dataset.wizardStep) === step);
  }
  $('#wizard-next').textContent = step === 3 ? 'Finalizar' : 'Siguiente paso';
  if (step === 3) {
    launchWizardConfetti();
  }
}

function launchWizardConfetti() {
  const container = $('#wizard-confetti');
  if (!container || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;

  container.replaceChildren();
  const colors = ['#20bf55', '#72d572', '#f5b942', '#ffffff', '#31d47d'];
  for (let index = 0; index < 54; index += 1) {
    const piece = document.createElement('span');
    piece.style.setProperty('--confetti-x', `${Math.random() * 100}%`);
    piece.style.setProperty('--confetti-delay', `${Math.random() * 0.65}s`);
    piece.style.setProperty('--confetti-duration', `${1.8 + Math.random() * 1.5}s`);
    piece.style.setProperty('--confetti-drift', `${-70 + Math.random() * 140}px`);
    piece.style.setProperty('--confetti-rotation', `${180 + Math.random() * 540}deg`);
    piece.style.backgroundColor = colors[index % colors.length];
    container.append(piece);
  }
}

async function completeWizard() {
  const result = await api('/api/config', {
    method: 'PATCH',
    body: { setup: { assistantCompleted: true } }
  });
  if (result.ok) {
    state.config = result.config;
    if ((!state.config.crealityProfile?.userId || state.config.points?.historyComplete !== true)
      && !setupAccountRefreshPromise) {
      refreshSetupAccountData();
    }
  }
  fields.wizardModal.hidden = true;
}

function setProgress(step, status) {
  const node = $(`#progress-${step}`);
  node.classList.remove('is-active', 'is-done', 'is-error');
  if (status === 'active') node.classList.add('is-active');
  if (status === 'done') node.classList.add('is-done');
  if (status === 'error') node.classList.add('is-error');
}

function renderScreenshots(screenshots) {
  if (!screenshots.length) return '';
  return `<div class="screenshots">${screenshots.map((src) => `<a href="${escapeHtml(appUrl(src))}" target="_blank" rel="noreferrer">Captura</a>`).join('')}</div>`;
}

function renderRunDetails(run) {
  const failures = run.details?.failures || [];
  const downloaded = run.details?.downloaded || [];
  const acted = run.details?.acted || [];
  const alreadyApplied = run.details?.alreadyApplied || [];
  const diagnostics = uniqueDiagnostics([
    ...(run.details?.diagnostics || []),
    ...(run.details?.incident ? [run.details.incident] : []),
    ...failures.map((failure) => failure.diagnostic).filter(Boolean)
  ]);
  const items = [];

  for (const failure of failures) {
    const title = escapeHtml(failure.title || failure.name || 'Diseño desconocido');
    const error = escapeHtml(failure.error || failure.message || 'Error desconocido');
    const linkLabel = run.taskId === 'favoriteProfiles' ? 'Abrir perfil' : 'Abrir modelo';
    const url = failure.url ? ` · <a href="${escapeHtml(failure.url)}" target="_blank" rel="noreferrer">${linkLabel}</a>` : '';
    items.push(`<li><strong>${title}</strong>: ${error}${url}</li>`);
  }

  for (const design of downloaded) {
    const title = escapeHtml(design.title || 'Diseño sin título');
    const url = design.url ? ` · <a href="${escapeHtml(design.url)}" target="_blank" rel="noreferrer">Abrir modelo</a>` : '';
    const meta = [];
    if (design.downloadMethod === '3mf-direct') meta.push('3MF directo');
    if (design.rewardStatus === 'unverified') meta.push('puntos no verificados');
    const suffix = meta.length ? ` <span class="muted">(${meta.map(escapeHtml).join(' · ')})</span>` : '';
    items.push(`<li><strong>${title}</strong>: descarga realizada${suffix}${url}</li>`);
  }

  for (const design of acted) {
    const title = escapeHtml(design.title || 'Diseño sin título');
    const url = design.url ? ` · <a href="${escapeHtml(design.url)}" target="_blank" rel="noreferrer">Abrir modelo</a>` : '';
    const reward = actionRewardText(design.rewardVerification);
    const rewardSuffix = reward ? ` <span class="muted">(${escapeHtml(reward)})</span>` : '';
    items.push(`<li><strong>${title}</strong>: ${actionDoneText(run.taskId)}${rewardSuffix}${url}</li>`);
  }

  for (const design of alreadyApplied) {
    const title = escapeHtml(design.title || 'Diseño sin título');
    const url = design.url ? ` · <a href="${escapeHtml(design.url)}" target="_blank" rel="noreferrer">Abrir modelo</a>` : '';
    items.push(`<li><strong>${title}</strong>: ya tenía el me gusta aplicado; se omitió${url}</li>`);
  }

  if (run.taskId === 'uploadDesigns') {
    for (const design of run.details?.cleaned || []) items.push('<li><strong>' + escapeHtml(design.name) + '</strong>: archivos eliminados tras confirmar el modelo público.</li>');
    for (const design of run.details?.uploaded || []) items.push('<li><strong>' + escapeHtml(design.name) + '</strong>: entregado · <a href="' + escapeHtml(design.url) + '" target="_blank" rel="noreferrer">Abrir modelo</a></li>');
    if (run.details?.rewardPending) items.push('<li>Recompensa pendiente de aprobación. Se comprobará con el contador Upload Models.</li>');
  }
  if (run.taskId === 'rewardSync') {
    for (const [key, value] of Object.entries(run.details?.dailyProgress || {})) {
      items.push('<li>' + escapeHtml(scheduleTaskTypeText(key)) + ': ' + escapeHtml(value.done + '/' + value.valid) + '</li>');
    }
  }
  if (run.taskId === 'makeNow') {
    const project = run.details?.project;
    if (project) items.push('<li><strong>Proyecto de Dev</strong>: ' + escapeHtml(project.tool || run.details.tool || '')
      + ' · ' + escapeHtml(project.projectId || 'identificador no disponible') + ' · Perfil CC: '
      + escapeHtml(project.profileName || project.profileId || 'sin identificar') + '</li>');
    for (const tool of run.details?.inventory || []) {
      items.push('<li>' + escapeHtml(tool.name) + ': ' + escapeHtml(tool.used === undefined ? tool.status : `${tool.used}/${tool.limit}`) + '</li>');
    }
    for (const event of run.details?.events || []) {
      items.push('<li>' + escapeHtml(formatDate(event.at)) + ' · ' + escapeHtml(event.message) + '</li>');
    }
    const reward = actionRewardText(run.details?.rewardVerification);
    if (reward) items.push('<li><strong>Recompensa MakeNow</strong>: ' + escapeHtml(reward) + '</li>');
  }

  if (run.taskId === 'modelBoosts' && run.details?.raffle) {
    const prizes = Array.isArray(run.details.raffle.prizes) ? run.details.raffle.prizes.filter(Boolean) : [];
    const result = prizes.length ? prizes.join(', ') : run.details.raffle.status === 'no_tickets' ? 'Sin boletos disponibles' : 'Procesada';
    items.push(`<li><strong>Lotería</strong>: ${escapeHtml(result)}</li>`);
  }

  const resultDetails = items.length ? `<ul class="run-details">${items.join('')}</ul>` : '';
  return `${resultDetails}${renderDiagnostics(diagnostics)}`;
}

function renderDiagnostics(diagnostics) {
  if (!diagnostics.length) return '';
  return `<div class="diagnostic-list">${diagnostics.map((diagnostic) => {
    const responses = Array.isArray(diagnostic.responses) ? diagnostic.responses : [];
    const responseSummary = responses.length
      ? responses.map((response) => {
        const headers = Object.entries(response.headers || {})
          .map(([name, value]) => `${name}: ${value}`)
          .join(' · ');
        const timing = [response.startedAt, Number.isFinite(response.durationMs) ? `${response.durationMs} ms` : '']
          .filter(Boolean)
          .join(' · ');
        const requestBody = response.requestBody ? `\n  Envío: ${response.requestBody}` : '';
        const body = response.body ? `\n  Respuesta: ${response.body}` : '';
        return `${response.method || 'GET'} ${response.status} ${response.resourceType || 'request'} · ${response.url || ''}${timing ? `\n  ${timing}` : ''}${headers ? `\n  ${headers}` : ''}${requestBody}${body}`;
      }).join('\n')
      : '';
    const failedRequests = Array.isArray(diagnostic.failedRequests) ? diagnostic.failedRequests : [];
    const failedSummary = failedRequests.map((request) => {
      const requestBody = request.requestBody ? `\n  Envío: ${request.requestBody}` : '';
      return `${request.method || 'GET'} FALLÓ ${request.resourceType || 'request'} · ${request.url || ''}\n  ${request.error || 'Error de red'}${requestBody}`;
    }).join('\n');
    const progress = diagnostic.before?.found || diagnostic.after?.found
      ? `Incentivo: ${diagnostic.before?.found ? `${diagnostic.before.done}/${diagnostic.before.valid}` : 'no disponible'} → ${diagnostic.after?.found ? `${diagnostic.after.done}/${diagnostic.after.valid}` : 'no disponible'}`
      : '';
    const network = diagnostic.network
      ? `Red: ${diagnostic.network.code || 'SIN_CLASIFICAR'} · ${diagnostic.network.message || ''}\nCooldown confirmado: ${diagnostic.network.cooldownConfirmed ? 'sí' : 'no'}${diagnostic.network.retryAfter ? `\nRetry-After: ${diagnostic.network.retryAfter}` : ''}`
      : '';
    const actionEvidence = diagnostic.actionEvidence
      ? `Estado de la acción: ${JSON.stringify(diagnostic.actionEvidence)}`
      : '';
    const taskCompletion = diagnostic.taskCompletion
      ? `Confirmación de tarea: ${JSON.stringify(diagnostic.taskCompletion)}`
      : '';
    const technical = [
      formatTechnicalDetails(diagnostic.technical),
      progress,
      network,
      responseSummary,
      failedSummary,
      actionEvidence,
      taskCompletion,
      diagnostic.retryAfter ? `Retry-After: ${diagnostic.retryAfter}` : '',
      diagnostic.recovery ? `Recuperación: ${JSON.stringify(diagnostic.recovery)}` : ''
    ].filter(Boolean).join('\n');
    return `
      <section class="diagnostic-entry">
        <div><strong>Diagnóstico:</strong> ${escapeHtml(diagnostic.message || 'Error no identificado')}</div>
        <div class="diagnostic-meta">
          <code>${escapeHtml(diagnostic.code || 'UNKNOWN')}</code>
          <span>${escapeHtml(diagnostic.category || 'technical')}</span>
          ${diagnostic.systemic ? '<span>incidencia general</span>' : ''}
        </div>
        ${diagnostic.url ? `<a href="${escapeHtml(diagnostic.url)}" target="_blank" rel="noreferrer">Abrir página detectada</a>` : ''}
        ${technical ? `<details><summary>Datos técnicos</summary><pre>${escapeHtml(technical)}</pre></details>` : ''}
      </section>
    `;
  }).join('')}</div>`;
}

function uniqueDiagnostics(values) {
  const seen = new Set();
  return values.filter((value) => {
    if (!value) return false;
    const key = `${value.code || ''}|${value.detectedAt || ''}|${value.url || ''}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

async function api(url, options = {}) {
  const method = options.method || 'GET';
  const requestUrl = method === 'GET'
    ? `${url}${url.includes('?') ? '&' : '?'}_=${Date.now()}`
    : url;
  const response = await fetch(appUrl(requestUrl), {
    method,
    cache: 'no-store',
    headers: options.body ? { 'Content-Type': 'application/json' } : undefined,
    body: options.body ? JSON.stringify(options.body) : undefined
  });
  const body = await response.json().catch(() => ({ ok: false, error: 'Respuesta no válida.' }));
  return body;
}

function formatTechnicalDetails(value) {
  if (!value) return '';
  if (typeof value === 'string') return value;
  try {
    return JSON.stringify(value, null, 2);
  } catch {
    return String(value);
  }
}

async function apiWhenBrowserAvailable(url, options, button) {
  const text = button?.querySelector('span');
  const originalText = text?.textContent || '';
  const originalTitle = button?.title || '';
  while (!fields.finishPrintConfigModal.hidden && button?.isConnected) {
    const result = await api(url, options);
    if (result.error !== 'BROWSER_BUSY') {
      if (text) text.textContent = originalText;
      button.title = originalTitle;
      button.classList.remove('is-browser-waiting');
      return result;
    }
    if (text) text.textContent = 'Esperando...';
    button.title = 'Esperando a que termine la operación en curso';
    button.classList.add('is-browser-waiting');
    await new Promise((resolve) => setTimeout(resolve, 1500));
  }
  button?.classList.remove('is-browser-waiting');
  return { ok: false, cancelled: true };
}

function toast(message) {
  const node = $('#toast');
  node.textContent = message;
  node.hidden = false;
  clearTimeout(node.timer);
  node.timer = setTimeout(() => { node.hidden = true; }, 3500);
}

function errorMessage(error, payload = {}) {
  if (error === 'INVALID_TIMEZONE') {
    return 'La zona horaria no es válida. Usa un identificador como Europe/Madrid.';
  }
  if (error === 'WINDOW_TOO_SHORT') {
    return `Necesitas al menos ${payload.requiredMinutes || 0} minutos de ventana.`;
  }
  if (error === 'WINDOW_START_EQUALS_END') {
    return 'La hora de inicio y la hora de fin deben ser diferentes para programar el check-in.';
  }
  return ({
    FAVORITE_PROFILE_URL_INVALID: 'Introduce una URL válida de un perfil de Creality Cloud.',
    FAVORITE_PROFILE_IS_OWN: 'No puedes añadir tu propio perfil a favoritos.',
    FAVORITE_PROFILE_DUPLICATE: 'Este perfil ya está en favoritos.',
    FAVORITE_PROFILE_EMPTY: 'Este perfil no tiene diseños publicados y no puede añadirse como favorito.',
    SHOP_ORDER_NOT_ARCHIVABLE: 'Este pedido no se puede archivar todavía.',
    SHOP_ORDER_NOT_DISMISSIBLE: 'Este pedido no se puede eliminar del seguimiento.',
    FAVORITE_PROFILE_NOT_FOUND: 'No se pudo encontrar ese perfil en Creality Cloud.',
    FAVORITE_PROFILE_DEFAULT: 'El perfil predeterminado no se puede eliminar.',
    FAVORITE_PROFILE_UNAVAILABLE: 'No se pudieron obtener los datos del perfil.',
    FAVORITE_FOLLOW_BUSY: 'Ya hay una revisión del seguimiento en curso.',
    FAVORITE_FOLLOW_NOT_CONFIRMED: 'Creality Cloud no confirmó el seguimiento. Puedes volver a intentarlo.',
    FAVORITE_FOLLOW_UNAVAILABLE: 'No se pudo comprobar el seguimiento. Puedes volver a intentarlo.',
    FAVORITE_FOLLOW_ACCOUNT_CHANGED: 'La cuenta conectada ha cambiado. Actualiza tu perfil en Sesión antes de continuar.',
    LOGIN_REQUIRED: 'Inicia sesión en Creality Cloud antes de comprobar o seguir perfiles.',
    FINISH_PRINT_PRINTER_DUPLICATE: 'Cada impresora solo puede aparecer en un bloque.',
    FINISH_PRINT_PRINTER_REQUIRED: 'Selecciona una impresora en cada bloque.',
    FINISH_PRINT_FILE_REQUIRED: 'Selecciona y guarda al menos un archivo G-code por impresora.',
    FINISH_PRINT_PROFILE_PENDING: 'No puedes eliminar la impresora que tiene una impresión pendiente de verificar.',
    BROWSER_BUSY: 'Hay otra operación utilizando el navegador. Inténtalo de nuevo cuando termine.'
  })[error] || error || 'No se pudo completar la acción.';
}

function labelStatus(status) {
  return ({
    never: 'Sin ejecutar',
    success: 'Correcto',
    cancelled: 'Cancelada manualmente',
    failed: 'Fallido',
    error: 'Error',
    skipped: 'Sin trabajo pendiente',
    started: 'Iniciado'
  })[status] || status || '-';
}

function renderShineVisibility() {
  const card = document.querySelector('#shine-card');
  if (card) card.hidden = state.shineEnded === true && state.config?.hideUnavailableModules !== false;
}

const shineCard = document.querySelector('#shine-card');
if (shineCard) {
  const dialog = $('#shine-config');
  const toggle = $('#shine-enabled');
  const progress = $('#shine-progress');
  $('#open-shine-config').addEventListener('click', () => dialog.showModal());
  const historyPanel = $('#shine-history');
  const list = $('#shine-list');
  const official = $('#shine-official');
  let historyVersion = 0;
  function showOptions() {
    historyVersion++;
    if ($('#shine-back').textContent === 'Volver a ajustes' && dialog.open) dialog.close();
    $('#shine-back').textContent = 'Volver a opciones';
    historyPanel.hidden = true;
    $('#shine-options').hidden = false;
    $('#shine-title').textContent = 'Hecho para brillar';
    list.replaceChildren();
    if (dialog.open) $('#shine-prizes').focus();
  }
  dialog.addEventListener('close', showOptions);
  $('#shine-back').addEventListener('click', showOptions);
  $('#shine-prizes').addEventListener('click', async () => {
    const version = ++historyVersion;
    $('#shine-title').textContent = 'Mis premios';
    $('#shine-options').hidden = true;
    historyPanel.hidden = false;
    official.hidden = true;
    list.textContent = 'Consultando premios…';
    $('#shine-back').focus();
    try {
      const result = await api('/api/made-to-shine', { method: 'POST', body: { action: 'prizes' } });
      if (version !== historyVersion) return;
      if (!result.ok) throw new Error(result.message || 'No se pudo consultar el historial.');
      official.href = 'https://share.crealitycloud.com/my-prize?channel=7&lang=7&activeId=' + encodeURIComponent(result.id);
      official.hidden = false;
      list.textContent = result.prizes.length ? '' : 'Todavía no tienes premios en este sorteo.';
      for (const prize of result.prizes) {
        const row = document.createElement('article');
        const title = document.createElement('strong');
        title.textContent = prize.name;
        row.append(title);
        if (prize.time) {
          const value = Number(prize.time);
          const date = new Date(value ? (value < 1e12 ? value * 1000 : value) : prize.time);
          if (Number.isFinite(date.getTime())) {
            const time = document.createElement('time');
            time.dateTime = date.toISOString();
            time.textContent = 'Ganado el ' + date.toLocaleString('es-ES', {dateStyle:'short', timeStyle:'short'});
            row.append(time);
          }
        }
        list.append(row);
      }
    } catch (error) {
      if (version === historyVersion) list.textContent = error.message;
    }
  });
  toggle.addEventListener('change', () => {
    const action = toggle.checked ? 'enable' : 'disable';
    toggle.checked = !toggle.checked;
    updateShine(action);
  });
  let loading = false;
  let dirty = false;
  let consulted = '';
  let current;
  const keys = ['creators', 'models', 'repeat', 'fill', 'replace', 'autoDraw'];
  const windows = ['windowStart', 'windowEnd'];
  const control = key => $('#shine-' + key + (keys.includes(key) ? '-pref' : ''));
  const feedback = $('#shine-feedback');
  const buttons = dialog.querySelectorAll('#shine-options button');
  const fields = [...windows, ...keys].map(control);
  const localTime = value => value ? new Date(value).toLocaleString('es-ES', {
    timeZone: current.timezone || state.config?.timezone, dateStyle: 'short', timeStyle: 'short'
  }) : '-';
  const today = () => new Date(Date.now() + 8 * 3600000).toISOString().slice(0, 10);
  const settings = () => Object.fromEntries([...windows, ...keys].map(key =>
    [key, keys.includes(key) ? control(key).checked : control(key).value]));
  for (const field of fields) field.addEventListener('input', () => {
    dirty = true;
    feedback.textContent = 'Cambios sin guardar';
  });
  $('#shine-archive').addEventListener('click', () => {
    dialog.showModal();
    $('#shine-prizes').click();
    $('#shine-back').textContent = 'Volver a ajustes';
  });
  function renderShine(result, action) {
    current = result;
    state.shineEnded = result.ended === true;
    renderShineVisibility();
    if (shineCard.hidden && dialog.open && historyPanel.hidden) dialog.close();
    toggle.checked = !!result.enabled && !state.shineEnded;
    $('#shine-alert').textContent = result.error || '';
    $('#shine-enable').hidden = state.shineEnded || !!result.enabled;
    $('#shine-disable').hidden = state.shineEnded || !result.enabled;
    const badge = $('#shine-mode');
    const last = result.last;
    const fresh = !state.shineEnded && last?.open && last.date === today();
    const groups = fresh ? last.groups : [];
    const completed = groups.filter(group => group.total > 0 && group.used === group.total).length;
    badge.classList.toggle('is-complete', completed === 2);
    badge.textContent = state.shineEnded ? 'Finalizada' : completed + '/2';
    $('#shine-last').textContent = localTime(result.lastRun);
    badge.title = state.shineEnded ? 'Votación finalizada' : 'Última comprobación: ' + localTime(result.checkedAt);
    $('#shine-next').textContent = localTime(result.next);
    const [creators, models] = groups;
    progress.textContent = state.shineEnded ? 'La votación de Made to Shine 2026 ha terminado.'
      : fresh ? 'Creadores ' + creators.used + '/' + creators.total + ' · Modelos ' + models.used + '/' + models.total +
        ' · Boletos: ' + (last.tickets ?? '—') : last?.message || 'Consulta los votos de esta ronda en la configuración.';
    if (fresh && (result.error || (result.enabled && result.currentCheck === false))) {
      progress.textContent += ' · Últimos datos guardados';
      badge.classList.remove('is-complete');
    }
    if (!dirty && result.settings) {
      for (const key of windows) control(key).value = result.settings[key];
      for (const key of keys) control(key).checked = result.settings[key];
    }
    const zone = result.timezone || state.config?.timezone || 'Europe/Madrid';
    const end = new Date(today() + 'T16:00:00Z').getTime();
    const minutes = Math.max(0, Math.ceil((end - Date.now()) / 60000));
    $('#shine-checked').textContent = 'Última comprobación: ' + localTime(result.checkedAt) +
      (result.currentCheck === false && result.enabled ? ' · Pendiente de actualizar' : '');
    $('#shine-schedule').textContent = 'Una vez por ronda · ' + zone + ' · Próxima ejecución: ' + localTime(result.next);
    $('#shine-summary').textContent = fresh ? 'Ronda ' + last.date + ' · Quedan ' +
      Math.floor(minutes / 60) + ' h ' + minutes % 60 + ' min' : progress.textContent;
    if (action === 'refresh' && fresh && !result.error) consulted = last.date;
    if (!fresh || result.error) consulted = '';
    $('#shine-round').hidden = !consulted;
    for (const [i, key] of ['creators', 'models'].entries()) {
      const group = groups[i];
      const done = group?.total > 0 && group.used === group.total;
      const button = $('#shine-' + key);
      button.disabled = !consulted || !group?.total || done;
      button.textContent = done ? 'Completado ✓' : 'Ejecutar ahora';
      $('#shine-count-' + key).textContent = group ? group.used + '/' + group.total : '-';
      $('#shine-bar-' + key).value = group?.total ? group.used / group.total : 0;
    }
    $('#shine-draw').disabled = !consulted || !!last?.pendingDraw || !(last?.tickets > 0);
    $('#shine-import').disabled = state.shineEnded;
    $('#shine-balance').textContent = 'Boletos disponibles: ' + (fresh ? last.tickets ?? '—' : '-') +
      ' · Último premio: ' + (result.lastPrize || last?.prizes?.at(-1) || '-');
    const entries = last?.selections || [];
    const count = type => entries.filter(item => item.type === type).reduce((n, item) => n + item.names.length, 0);
    $('#shine-saved').textContent = 'Elecciones guardadas · ' + (entries.length ?
      'Creadores: ' + count(1) + ' · Modelos: ' + count(2) : last?.saved || 0);
    if (action === 'choices' && !result.error) {
      const names = $('#shine-names');
      names.hidden = false;
      names.textContent = last?.saved ? '' : 'Aún no hay elecciones guardadas.';
      for (const item of entries.filter(item => item.names.length)) {
        const row = document.createElement('p');
        row.textContent = item.award + ' · ' + item.names.join(', ');
        names.append(row);
      }
    } else if (action !== 'status') $('#shine-names').hidden = true;
    if (action !== 'status') {
      const updated = { settings: 'Programación guardada', enable: 'Programación activada',
        disable: 'Programación desactivada', import: 'Selección actualizada',
        draw: result.drawResult?.prizes?.join(' · ') || (last?.tickets === 0
          ? 'No hay boletos disponibles.' : 'No se ha realizado el sorteo. Pulsa Consultar para revisar el saldo.') };
      feedback.textContent = result.error || (last?.notices || []).join(' · ') || updated[action] || 'Datos actualizados';
    }
  }
  async function updateShine(action) {
    if (loading) return;
    if (dirty && !['settings', 'status', 'refresh', 'choices', 'disable'].includes(action)) {
      feedback.textContent = 'Guarda los cambios antes de ejecutar.';
      if (!dialog.open) dialog.showModal();
      return;
    }
    const randomChoice = control('fill').checked || control('replace').checked
      ? ' Se podrán elegir candidaturas al azar.' : '';
    const draw = control('autoDraw').checked ? ' Se usarán los boletos disponibles.' : '';
    const confirmText = {
      enable: '¿Activar la programación diaria con las preferencias guardadas? Los votos son definitivos.' + randomChoice + draw,
      import: '¿Actualizar las elecciones guardadas con tus votos de hoy?',
      models: '¿Ejecutar ahora la votación de modelos? Los votos son definitivos.' + randomChoice + draw,
      creators: '¿Ejecutar ahora la votación de creadores? Los votos son definitivos.' + randomChoice + draw,
      draw: '¿Usar ahora los boletos disponibles del canal 7?'
    };
    const recheck = ['models', 'creators'].includes(action);
    if (recheck) confirmText[action] += ' Si hay envíos anteriores pendientes, se reintentarán solo si Creality indica que faltan en dos consultas y la candidatura figura sin votar.';
    if (confirmText[action] && !confirm(confirmText[action])) return;
    loading = true;
    toggle.disabled = true;
    buttons.forEach(button => { button.disabled = true; });
    fields.forEach(field => { field.disabled = true; });
    if (action !== 'status') feedback.textContent = 'Consultando…';
    try {
      const result = await api('/api/made-to-shine', { method: 'POST', body: {
        action, date: consulted, recheck, ...(action === 'settings' ? { settings: settings() } : {})
      } });
      if (!result.ok) throw new Error(result.message || 'No se pudo consultar la campaña.');
      if (action === 'settings') dirty = false;
      current = result;
    } catch (error) {
      consulted = '';
      feedback.textContent = error.message;
      $('#shine-alert').textContent = error.message;
      action = 'status';
      if (current) current = { ...current, error: error.message };
    } finally {
      loading = false;
      buttons.forEach(button => { button.disabled = false; });
      fields.forEach(field => { field.disabled = false; });
      if (current) renderShine(current, action);
      toggle.disabled = !!state.shineEnded;
    }
  }
  for (const action of ['enable', 'disable', 'refresh', 'settings', 'choices', 'import', 'models', 'creators', 'draw']) {
    $('#shine-' + action).addEventListener('click', () => updateShine(action));
  }
  state.refreshShine = () => updateShine('refresh');
  updateShine('status');
  setInterval(() => { if (!document.hidden) updateShine('status'); }, 60000);
}

function taskLabel(taskId) {
  return ({
    madeToShine: 'Hecho para brillar',
    creality: 'Check-in diario',
    crealitySession: 'Sesión de Creality Cloud',
    finishPrintCatalog: 'Biblioteca G-code',
    finishPrint: 'Enviar una impresión',
    modelDownloads: 'Descarga de diseños',
    comments: 'Comentarios',
    modelBoosts: 'Impulsar diseños',
    modelLikes: 'Dar me gusta',
    rewardSync: 'Sincronización de recompensas',
    uploadDesigns: 'Subir diseños',
    makeNow: 'Crear un proyecto',
    modelCollections: 'Añadir a la colección',
    favoriteProfiles: 'Perfiles favoritos',
    shopRedemption: 'Canje de objetivo'
  })[taskId] || taskId || '-';
}

function actionDoneText(taskId) {
  return ({
    modelLikes: 'me gusta completado',
    modelCollections: 'añadido a la colección',
    comments: 'comentario publicado',
    modelBoosts: 'boost aplicado'
  })[taskId] || 'acción completada';
}

function statusIcon(type, completed, actionState = 'pending', designId = '', action = '') {
  const paths = {
    heart: 'M241 87.1l15 20.7 15-20.7C296 52.5 336.2 32 378.9 32 452.4 32 512 91.6 512 165.1l0 2.6c0 112.2-139.9 242.5-212.9 298.2-12.4 9.4-27.6 14.1-43.1 14.1s-30.8-4.6-43.1-14.1C139.9 410.2 0 279.9 0 167.7l0-2.6C0 91.6 59.6 32 133.1 32 175.8 32 216 52.5 241 87.1z',
    bookmark: 'M0 48C0 21.5 21.5 0 48 0h288c26.5 0 48 21.5 48 48v440c0 9-5 17.2-13 21.3s-17.6 3.4-24.9-1.8L192 400 37.9 507.5c-7.4 5.2-17 5.9-24.9 1.8S0 497 0 488V48z'
  };
  const warning = ['applied_uncredited', 'ambiguous'].includes(actionState);
  const className = completed ? 'is-done' : warning ? 'is-warning' : '';
  const title = actionState === 'manual_completed'
    ? 'Marcado manualmente como completado. Pulsa para dejarlo pendiente'
    : actionState === 'already_applied'
    ? 'Ya completado fuera de CC Tools Dev'
    : completed
    ? 'Completado con recompensa. Pulsa para dejarlo pendiente'
    : warning ? 'Acción enviada sin recompensa; pulsa para cambiar el estado' : 'Pendiente. Pulsa para marcar como completado';
  return `<button class="design-status ${className}" type="button" data-design-id="${escapeHtml(designId)}" data-design-action="${action}" aria-pressed="${completed}" title="${title}" aria-label="${title}"><svg viewBox="0 0 ${type === 'bookmark' ? '384 512' : '512 512'}" aria-hidden="true"><path d="${paths[type]}"></path></svg></button>`;
}

function designAuthorCell(design = {}) {
  const author = String(design.author || '').trim();
  if (!author) return '<span class="design-author-missing">Desconocido</span>';
  const authorUrl = safeCrealityProfileUrl(design.authorUrl);
  return authorUrl
    ? `<a href="${escapeHtml(authorUrl)}" target="_blank" rel="noreferrer">${escapeHtml(author)}</a>`
    : escapeHtml(author);
}

function designCategoryCell(design = {}) {
  const category = String(design.category || '').trim();
  return category
    ? `<span class="design-category" title="${escapeHtml(category)}">${escapeHtml(category)}</span>`
    : '<span class="design-category-missing">-</span>';
}

function safeCrealityProfileUrl(value) {
  try {
    const url = new URL(String(value || '').trim());
    const allowedHost = url.hostname === 'crealitycloud.com' || url.hostname.endsWith('.crealitycloud.com');
    return url.protocol === 'https:' && allowedHost && /^\/(?:[a-z]{2}\/)?user\/[^/]+\/?$/i.test(url.pathname)
      ? url.toString()
      : '';
  } catch {
    return '';
  }
}

function commentStatusIcon(completed) {
  const title = completed ? 'El diseño ha recibido un comentario' : 'El diseño no ha recibido ningún comentario';
  return `<span class="design-status is-static ${completed ? 'is-done' : ''}" title="${title}" aria-label="${title}"><svg viewBox="0 0 512 512" aria-hidden="true"><path d="M512 240c0 114.9-114.6 208-256 208c-37.1 0-72.3-6.4-104.1-17.9L34.8 510.7c-5.8 4-13.6 4.5-19.8 1.2S5.5 501.5 7.3 494.7l32.7-121.4C14.8 337.8 0 296.1 0 251.3V240C0 125.1 114.6 32 256 32s256 93.1 256 208z"></path></svg></span>`;
}

function boostStatusIcon(count) {
  const total = Math.max(0, Number(count) || 0);
  const title = total ? `Este diseño ha recibido ${total} boost${total === 1 ? '' : 's'}` : 'Este diseño todavía no ha recibido ningún boost';
  return `<span class="design-status boost-status-icon is-static ${total ? 'is-done' : ''}" title="${title}" aria-label="${title}"><svg viewBox="0 0 512 512" aria-hidden="true"><path d="M256 32C174 78 128 166 128 272v72l-56 56 40 40 64-40v56l48-32 32 56 32-56 48 32v-56l64 40 40-40-56-56v-72C384 166 338 78 256 32Zm0 112a48 48 0 1 1 0 96 48 48 0 0 1 0-96Z"></path></svg></span>`;
}

// Gen2 printers of «Mis impresoras» for «Valorar perfil impresión». Mirrors
// src/rateProfilePrinter.js: with a single gen2 printer it is chosen automatically.
function rateMakeGen2Printers() {
  return finishPrintProfilesFromConfig()
    .filter((profile) => isCxyGen2Printer(profile) && String(profile.printerInterName || '').trim());
}

function rateMakeSelectedPrinter() {
  const printers = rateMakeGen2Printers();
  const chosenId = String(state.config?.tasks?.rateMake?.printerProfileId || '');
  return printers.find((profile) => profile.id === chosenId) || (printers.length === 1 ? printers[0] : null);
}

function renderRateMakePrinter(rateMake = {}) {
  const printers = rateMakeGen2Printers();
  const selected = rateMakeSelectedPrinter();
  fields.rateMakePrinter.replaceChildren(...(printers.length ? printers : [null]).map((profile) => {
    const option = document.createElement('option');
    option.value = profile?.id || '';
    option.textContent = profile
      ? `${profile.printerName || profile.printerDeviceName || 'Impresora'} (${profile.printerModel || profile.printerInterName})`
      : 'Sin impresoras gen2';
    return option;
  }));
  fields.rateMakePrinter.value = selected?.id || '';
  fields.rateMakePrinter.disabled = printers.length === 0;
  fields.rateMakePrinterWarning.hidden = printers.length > 0;
  fields.rateMakeCardWarning.hidden = !state.config.rateProfileAvailable || printers.length > 0;
}

// Print profile («Configuración de impresión») of the design. Mirrors
// designPrintProfileStar() in src/modelPrintProfiles.js: the fill says how many profiles
// have ratings (empty / half / full) and green means at least one is rated by the user.
const PROFILE_STAR_PATH = 'M12 17.27 18.18 21l-1.64-7.03L22 9.24l-7.19-.61L12 2 9.19 8.63 2 9.24l5.46 4.73L5.82 21z';
const PROFILE_HALF_STAR_PATH = 'M12 2 9.19 8.63 2 9.24l5.46 4.73L5.82 21 12 17.27z';

function printProfileStatusIcon(design = {}) {
  const profiles = Array.isArray(design.printProfiles) ? design.printProfiles : null;
  const ratedIds = Array.isArray(design.ratedProfileIds) ? design.ratedProfileIds : [];
  const byMe = (profile) => Number(profile?.myScore) > 0 || ratedIds.includes(profile?.id);
  const rated = (profile) => Number(profile?.score) > 0 || byMe(profile);
  const printer = rateMakeSelectedPrinter();
  const printerCode = String(printer?.printerInterName || '').trim();
  const printerLabel = printer ? (printer.printerName || printer.printerModel || printerCode) : '';
  const fitsPrinter = (profile) => Boolean(printerCode) && profile?.canPrint !== false
    && (profile?.printerInternalName === printerCode || (profile?.supportInternalNames || []).includes(printerCode));
  let fill;
  let mine = false;
  let title;
  if (!profiles) {
    fill = 'unknown';
    title = 'Perfil de impresión sin comprobar';
  } else if (!profiles.length) {
    fill = 'none';
    title = 'El diseño no tiene perfil de impresión';
  } else {
    const ratedCount = profiles.filter(rated).length;
    const mineCount = profiles.filter(byMe).length;
    const compatible = profiles.filter(fitsPrinter).length;
    fill = ratedCount === 0 ? 'empty' : ratedCount < profiles.length ? 'half' : 'full';
    mine = mineCount > 0;
    const plural = (count, word) => `${count} ${word}${count === 1 ? '' : (word.endsWith('l') ? 'es' : 's')}`;
    const compatibility = printer
      ? `${compatible} compatible${compatible === 1 ? '' : 's'} con ${printerLabel}`
      : 'sin impresora gen2 elegida';
    title = `${plural(profiles.length, 'perfil')} de impresión (${compatibility}): `
      + `${ratedCount} con valoraciones, ${mineCount} valorado${mineCount === 1 ? '' : 's'} por ti`;
    const lines = profiles.map((profile) => `• ${profile.summary || profile.id}${byMe(profile) ? ' — valorado por ti' : rated(profile) ? ` — ${profile.score} ★` : ''}`);
    title += ['', ...lines].join(String.fromCharCode(10));
  }
  const label = escapeHtml(title);
  const half = fill === 'half' ? `<path class="star-fill" d="${PROFILE_HALF_STAR_PATH}"/>` : '';
  return `<span class="design-status profile-status-icon is-static is-${fill}${mine ? ' is-mine' : ''}" title="${label}" aria-label="${label}"><svg viewBox="0 0 24 24" aria-hidden="true">${half}<path class="star-shape" d="${PROFILE_STAR_PATH}"/></svg></span>`;
}

function formatDate(value) {
  if (!value) return '-';
  return new Intl.DateTimeFormat('es-ES', {
    dateStyle: 'short',
    timeStyle: 'short'
  }).format(new Date(value));
}

function formatDateOnly(value) {
  if (!value) return '-';
  return new Intl.DateTimeFormat('es-ES', {
    dateStyle: 'short'
  }).format(new Date(value));
}

function formatShortDate(value) {
  if (!value) return '-';
  return new Intl.DateTimeFormat('es-ES', {
    day: '2-digit',
    month: '2-digit',
    year: '2-digit',
    hour: '2-digit',
    minute: '2-digit'
  }).format(new Date(value));
}

function actionRewardText(verification = {}) {
  const label = ({
    credited: 'punto acreditado',
    not_credited: 'punto no acreditado',
    already_completed: 'recompensa diaria ya completada',
    unverified: 'recompensa no verificada',
    lottery_completed: 'lotería ejecutada',
    lottery_unverified: 'lotería no confirmada'
  })[verification.status] || '';
  const before = verification.before;
  const after = verification.after;
  const progress = before?.found && after?.found
    ? `${before.done}/${before.valid} → ${after.done}/${after.valid}`
    : '';
  return label && progress ? `${label}: ${progress}` : label;
}

function formatTime(value) {
  if (!value) return 'Sin programar';
  return new Intl.DateTimeFormat('es-ES', {
    hour: '2-digit',
    minute: '2-digit'
  }).format(new Date(value));
}

function scheduleStatusText(status) {
  return ({
    done: 'Ejecutada',
    failed: 'Fallida',
    pending: 'Programada',
    waiting: 'Pendiente',
    disabled: 'Desactivada'
  })[status] || 'Programada';
}

function pause(milliseconds) {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, (char) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#039;'
  })[char]);
}

window.addEventListener('uploads-changed', () => refresh());

// «Impresiones y puntuación» of the signed-in user (prints and their ratings).
function updatePrintRecordLinks(userId) {
  for (const link of $$('.print-record-link')) {
    if (userId) {
      link.href = `https://www.crealitycloud.com/es/user/${encodeURIComponent(userId)}/print-record`;
      link.setAttribute('aria-disabled', 'false');
    } else {
      link.setAttribute('href', '#');
      link.setAttribute('aria-disabled', 'true');
    }
  }
}

for (const scope of ['24h','all']) {
  const button = document.querySelector('#clear-logs-' + scope);
  button.addEventListener('click', async () => {
    if (!confirm(scope === 'all' ? '¿Borrar todo el historial visible y recalcular sus estadísticas? Se conservan los registros internos necesarios para los límites diarios y para evitar duplicados.' : '¿Borrar las ejecuciones de las últimas 24 horas y recalcular sus estadísticas? Se conservan los límites diarios y la protección contra duplicados.')) return;
    button.disabled = true;
    try {
      const result = await api('/api/runs/clear', {method:'POST', body:{scope,confirm:true}});
      if (!result.ok) throw new Error(result.error);
      await refresh(); await loadLogs(1); toast('Historial visible limpiado. Los límites diarios se conservan.');
    } catch (error) { toast(error.message); }
    finally {button.disabled = false;}
  });
}
