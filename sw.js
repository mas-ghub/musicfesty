// sw.js — OFFLINE-FIRST, CORS-aware, manifest-preload, iOS-stable

// ——— Versions (bump to force a clean install) ———
const CACHE = 'musicfesty-v7';
const DYNAMIC_CACHE = 'musicfesty-dynamic-v7';
const MAX_DYNAMIC_ITEMS = 500;

// ——— Core (kept for completeness; manifest drives the bulk) ———
const CORE = [
  './',
  './index.html',
  './css/style.css',
  './js/app.js',
  './data/EOTR2025.json',
  './data/artist-map.json',
  './data/artist-details.json',
  './manifest.webmanifest',
  './icons/icon-192.png',
  './icons/icon-512.png',
  // External assets cached dynamically
];

// ——— iOS-stability tunables ———
const CONCURRENCY = 40;     // 2—4 is safe on iOS
const TIMEOUT_MS  = 12000; // abort any single fetch beyond this
const RETRIES     = 2;     // total attempts per file = 1 + RETRIES
const DELAY_MS    = 80;    // micro pause between batches (socket release)
const EXPECTED_ASSET_COUNT = 200; // Skip install if cache has at least this many items

// ——— Utilities ———
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const chunk = (arr, size) => {
  const out = [];
  for (let i = 0; i < arr.length; i += size) out.push(arr.slice(i, i + size));
  return out;
};

// Helper at top of sw.js
function logToServer(msg) {
  fetch(`${self.location.origin}/log_sw?msg=${encodeURIComponent(msg)}`).catch(() => {});
}

// Abortable fetch with timeout and no-store during install
async function fetchWithTimeout(input, timeoutMs) {

  const request = typeof input === 'string'
    ? new Request(input, { credentials: 'same-origin' })
    : input;    

  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), timeoutMs);

  try {


    const res = await fetch(request, {
      signal: ctrl.signal,
      credentials: 'same-origin'
    });

    // Accept only OK, non-opaque during core install
    if (!res || !res.ok || res.type === 'opaque') {
      throw new Error(`Bad response: ${res ? res.status : 'no response'} for ${request.url}`);
    }
    return res;
  } finally {
    clearTimeout(t);
  }
}

async function cacheOne(cache, url, idx, total) {
  const req = typeof url === 'string'
    ? new Request(url, { credentials: 'same-origin' })
    : url;

  const match = await cache.match(req);
  if (match) {
    console.log(`[SW] Skipping already cached: ${req.url}`);
    return { url: req.url, ok: true };
  }

  // Proceed with fetch + cache if not found
  let lastErr;
  for (let attempt = 0; attempt <= RETRIES; attempt++) {
    try {
      const res = await fetchWithTimeout(req, TIMEOUT_MS);
      await cache.put(req, res.clone());
      return { url: req.url, ok: true };
    } catch (err) {
      lastErr = err;
      await sleep(120 + attempt * 80);
    }
  }
  return { url: req.url, ok: false, error: String(lastErr) };
}
// Add near your constants
const LAUNCH_CACHE = 'launch-cache-v1';

// Modified install handler
self.addEventListener('install', event => {
  console.log('[SW] Install event started');
  logToServer('[SW] Install event started');

  event.waitUntil((async () => {
    logToServer("About to open caches");
    const cache = await caches.open(CACHE);
    const launchCache = await caches.open(LAUNCH_CACHE);
    const keys = await cache.keys();
    logToServer("About to check existing cache keys");

    // ✅ Skip install logic if cache is already populated
    if (keys.length >= EXPECTED_ASSET_COUNT) {
      console.log('[SW] Cache already primed, skipping install logic');
      logToServer('[SW] Cache already primed, skipping install logic');

      try {
        const clientsArr = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
        clientsArr.forEach(c => c.postMessage({
          type: 'CACHE_READY',
          done: keys.length,
          failed: 0,
          total: keys.length
        }));
      } catch {}

      await self.skipWaiting();
      return;
    }


    let manifestList = [];
    try {

      const res = await fetch('./asset-manifest.json', { credentials: 'same-origin' });      
      if (!res.ok) throw new Error(`Manifest HTTP ${res.status}`);
      manifestList = await res.json();
      if (!Array.isArray(manifestList)) throw new Error('Manifest is not an array');

      console.log(`[SW] Loaded manifest with ${manifestList.length} assets`);
      logToServer(`[SW] Loaded manifest with ${manifestList.length} assets`);
      fetch(`${self.location.origin}/log_asset_list?list=${encodeURIComponent(JSON.stringify(manifestList))}`).catch(() => {});
    } catch (err) {
      console.error('[SW] Failed to load manifest', err);
      logToServer(`[SW] Failed to load manifest — ${err}`);
    }

    // Also pull any URLs we trapped during previous cold starts
    const priorLaunchReqs = (await launchCache.keys()).map(req => new URL(req.url).pathname);
    const dedup = Array.from(new Set([...CORE, ...manifestList, ...priorLaunchReqs]));
    const total = dedup.length;

    console.log(`[SW] Caching ${total} assets in batches of ${CONCURRENCY}`);
    logToServer(`[SW] Caching ${total} assets in batches of ${CONCURRENCY}`);

    let done = 0;
    let failed = 0;
    const batches = chunk(dedup, CONCURRENCY);

    for (let bi = 0; bi < batches.length; bi++) {
      const batch = batches[bi];

      const stampStart = new Date().toISOString();
      console.log(`[SW] ⏩ Starting batch ${bi + 1}/${batches.length} @ ${stampStart}`);
      logToServer(`[SW] ⏩ Starting batch ${bi + 1}/${batches.length} @ ${stampStart}`);

      const results = await Promise.allSettled(
        batch.map((u, k) => cacheOne(cache, u, bi * CONCURRENCY + k, total))
      );

      for (const r of results) {
        if (r.status === 'fulfilled' && r.value.ok) {
          done++;
        } else {
          failed++;
          const v = r.status === 'fulfilled' ? r.value : r.reason;
          const msg = v && v.error ? v.error : String(v);
          console.error(`[SW] ⌐ Failed: ${v && v.url ? v.url : 'unknown'} — ${msg}`);
          logToServer(`[SW] ⌐ Failed: ${v && v.url ? v.url : 'unknown'} — ${msg}`);
        }
        try {
          const clientsArr = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
          clientsArr.forEach(c => c.postMessage({ type: 'CACHE_PROGRESS', done, total }));
        } catch {}
      }

      const stampEnd = new Date().toISOString();
      console.log(`[SW] ⏹ Finished batch ${bi + 1}/${batches.length} @ ${stampEnd}`);
      logToServer(`[SW] ⏹ Finished batch ${bi + 1}/${batches.length} @ ${stampEnd}`);

      await sleep(DELAY_MS);
    }

    try {
      const clientsArr = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
      clientsArr.forEach(c => c.postMessage({ type: 'CACHE_READY', done, failed, total }));
    } catch {}

    console.log(`[SW] All caching attempts finished — done=${done}, failed=${failed}`);
    logToServer(`[SW] All caching attempts finished — done=${done}, failed=${failed}`);

    await self.skipWaiting();
  })());
});

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    const keep = new Set([CACHE, DYNAMIC_CACHE]);
    const keys = await caches.keys();
    await Promise.all(keys.map(k => keep.has(k) ? Promise.resolve() : caches.delete(k)));

    const cache = await caches.open(CACHE);
    const cached = await cache.keys();

    try {
      const clientsArr = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
      clientsArr.forEach(c => c.postMessage({
        type: 'CACHE_READY',
        done: cached.length,
        failed: 0,
        total: cached.length
      }));
    } catch {}

    await self.clients.claim();
  })());
});


// ——— Message: optional media prefetch (kept, improved) ———
self.addEventListener('message', (event) => {
  const data = event.data;

  // ——— Utility: Validate URL ———
  const isValidUrl = (u) => {
    try {
      new URL(u);
      return true;
    } catch {
      return false;
    }
  };

  // ——— PREFETCH_MEDIA: Optional media prefetch ———
  if (data?.type === 'PREFETCH_MEDIA') {
    const urlsToPrefetch = data.urls || [];
    event.waitUntil((async () => {
      const cache = await caches.open(DYNAMIC_CACHE);

      await Promise.all(urlsToPrefetch.map(async (u) => {
        if (!isValidUrl(u)) {
          console.warn(`Skipped invalid URL: ${u}`);
          logToServer(`Skipped invalid URL: ${u}`);
          return;
        }

        try {
          const req = new Request(u, { credentials: 'omit' }); // no 'no-cache'
          const cached = await cache.match(req);
          if (cached) return;
          const resp = await fetch(req);
          await cache.put(req, resp);
        } catch (err) {
          console.warn(`Prefetch failed for: ${u}`, err);
          logToServer(`Prefetch failed for: ${u} — ${err?.message || err}`);
        }
      }));

      // Loose cap enforcement
      try {
        const keys = await cache.keys();
        if (keys.length > MAX_DYNAMIC_ITEMS) {
          const toDelete = keys.length - MAX_DYNAMIC_ITEMS;
          for (let i = 0; i < toDelete; i++) await cache.delete(keys[i]);
        }
      } catch {}

      // Notify all clients
      try {
        const clientsArr = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
        clientsArr.forEach(c => c.postMessage({ type: 'PREFETCH_COMPLETE' }));
      } catch {}
    })());
  }

  // ——— CACHE_STATUS_REQUEST: Respond with cache status ———
  else if (data?.type === 'CACHE_STATUS_REQUEST') {
    event.waitUntil((async () => {
      try {
        const cache = await caches.open(CACHE);
        const keys = await cache.keys();
        const clientsArr = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
        clientsArr.forEach(c => c.postMessage({
          type: 'CACHE_READY',
          done: keys.length,
          failed: 0,
          total: keys.length
        }));
      } catch (err) {
        console.warn('CACHE_STATUS_REQUEST failed', err);
      }
    })());
  }
});

// ——— FIXED FETCH HANDLER - CACHE FIRST FOR SAME-ORIGIN, ESPECIALLY DATA FILES ———
self.addEventListener('fetch', event => {
  const req = event.request;

  // Handle navigation requests (e.g., tapping the PWA icon)
  if (req.mode === 'navigate') {
    event.respondWith((async () => {
      const cache = await caches.open(CACHE);

      // Try matching both '/' and './index.html'
      const cached = await cache.match('./index.html') || await cache.match('/');
      if (cached) return cached;

      // Fallback: show offline message
      return new Response('<h1>Offline</h1><p>App shell not available.</p>', {
        status: 503,
        headers: { 'Content-Type': 'text/html' }
      });
    })());
    return;
  }

  // Handle other requests (CSS, JS, JSON, etc.)
  event.respondWith((async () => {
    const cache = await caches.open(CACHE);
    const cached = await cache.match(req);
    if (cached) return cached;

    try {
      const res = await fetch(req);
      if (res && res.ok) {
        const dynamicCache = await caches.open(DYNAMIC_CACHE);
        dynamicCache.put(req, res.clone());
      }
      return res;
    } catch (err) {
      return new Response('Offline', { status: 503 });
    }
  })());
});