const DEFAULT_TIMEOUT_MS = 45_000;
// Language route keys used by the Creality Cloud web client. Do not strip
// arbitrary first path segments or normalize routes on unrelated hosts.
const WEB_LANGUAGES = new Set(['en', 'zh', 'zh-hk', 'ru', 'ko', 'ar', 'es', 'de', 'fr', 'ja', 'pt', 'nl', 'it', 'pt-br', 'tr', 'ro', 'pl', 'hu', 'uk', 'id', 'th', 'ms', 'vi']);

export async function navigateToCrealityPage(page, url, options = {}) {
  const timeout = Math.max(1_000, Number(options.timeout) || DEFAULT_TIMEOUT_MS);
  const attempts = Math.max(1, Number(options.attempts) || 2);
  let lastError = null;

  for (let attempt = 0; attempt < attempts; attempt += 1) {
    try {
      await page.goto(url, {
        waitUntil: attempt === 0 ? 'domcontentloaded' : 'commit',
        timeout
      });
      if (sameNavigationTarget(page.url(), url)) return;
      lastError = navigationTargetError(page.url(), url);
    } catch (error) {
      lastError = error;
      if (!isNavigationTimeout(error)) throw error;
      if (sameNavigationTarget(page.url(), url) && await documentAvailable(page)) return;
    }

    if (attempt + 1 < attempts) {
      await page.waitForTimeout(1_500).catch(() => {});
    }
  }

  throw lastError || navigationTargetError(page.url(), url);
}

export function sameNavigationTarget(currentUrl, requestedUrl) {
  try {
    const current = new URL(currentUrl);
    const requested = new URL(requestedUrl);
    return current.origin === requested.origin
      && navigationPath(current) === navigationPath(requested)
      && Array.from(requested.searchParams.entries())
        .every(([name, value]) => current.searchParams.get(name) === value);
  } catch {
    return String(currentUrl || '') === String(requestedUrl || '');
  }
}

export function isNavigationTimeout(error) {
  return /(?:Timeout \d+ms exceeded|Navigation timeout)/i.test(error?.message || String(error));
}

async function documentAvailable(page) {
  return page.locator('body').first().isVisible({ timeout: 3_000 }).catch(() => false);
}

function navigationTargetError(currentUrl, requestedUrl) {
  const error = new Error(`El navegador permaneció en ${currentUrl || 'una página desconocida'} al intentar abrir ${requestedUrl}.`);
  error.code = 'NAVIGATION_TARGET_MISMATCH';
  error.category = 'page';
  error.systemic = false;
  return error;
}

function trimTrailingSlash(value) {
  return String(value || '').replace(/\/+$/, '') || '/';
}

function navigationPath(url) {
  let pathname = url.pathname;
  if (url.protocol === 'https:' && ['www.crealitycloud.com', 'crealitycloud.com'].includes(url.hostname)) {
    const segments = pathname.split('/');
    if (WEB_LANGUAGES.has(segments[1].toLowerCase())) pathname = '/' + segments.slice(2).join('/');
  }
  return trimTrailingSlash(pathname);
}
