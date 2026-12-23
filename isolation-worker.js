// Service worker that adds the headers for cross-origin isolation, see
// isolation.js. It doesn't store anything.

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', e => e.waitUntil(self.clients.claim()));

self.addEventListener('fetch', e => {
  if (new URL(e.request.url).origin !== location.origin) {
    return;
  }
  e.respondWith(fetch(e.request).then(response => {
    if (response.type !== 'basic') {
      return response; // such as a redirect
    }
    let headers = new Headers(response.headers);
    headers.set('Cross-Origin-Opener-Policy', 'same-origin');
    headers.set('Cross-Origin-Embedder-Policy', 'require-corp');
    return new Response(response.body, {
      status: response.status,
      statusText: response.statusText,
      headers: headers,
    });
  }));
});
