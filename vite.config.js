import { createHash } from 'node:crypto';
import { defineConfig } from 'vite';

// Маленький service worker: кладёт все файлы сборки в кеш, чтобы страница открывалась без сети.
function offline() {
  return {
    name: 'offline-sw',
    apply: 'build',
    generateBundle(_, bundle) {
      const files = ['./', './manifest.webmanifest', './icon.svg', ...Object.keys(bundle).map((f) => `./${f}`)].filter(
        (f) => f !== './index.html',
      );
      const version = createHash('sha1').update(files.join('|')).digest('hex').slice(0, 10);
      const source = `const CACHE = 'brick-steps-${version}';
const FILES = ${JSON.stringify(files)};
self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(FILES)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});
self.addEventListener('fetch', (e) => {
  if (e.request.method !== 'GET') return;
  // Саму страницу сначала берём из сети, чтобы обновления приходили сразу; без сети — из кеша.
  if (e.request.mode === 'navigate') {
    e.respondWith(
      fetch(e.request)
        .then((res) => {
          const copy = res.clone();
          caches.open(CACHE).then((c) => c.put('./', copy));
          return res;
        })
        .catch(() => caches.match('./')),
    );
    return;
  }
  e.respondWith(
    caches.match(e.request, { ignoreSearch: true }).then((hit) => hit || fetch(e.request)),
  );
});
`;
      this.emitFile({ type: 'asset', fileName: 'sw.js', source });
    },
  };
}

export default defineConfig({
  base: './',
  plugins: [offline()],
  build: { target: 'es2020', chunkSizeWarningLimit: 900 },
});
