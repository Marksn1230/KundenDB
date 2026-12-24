// Customer data, login pages and API requests must never enter an offline cache.
const pages = /^\/(?:kunden(?:\/[1-9]\d*)?|import|reports|runden|einstellungen|meine-offenen-kunden)?$/;
self.addEventListener('activate', event => event.waitUntil(self.clients.claim()));
self.addEventListener('fetch', event => {
  const request = event.request;
  if (request.mode !== 'navigate' || request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin || !pages.test(url.pathname)) return;
  event.respondWith(fetch(request).catch(() => new Response(`<!doctype html>
<html lang="de"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Kundenraum · Offline</title>
<style>body{display:grid;place-items:center;min-height:100dvh;margin:0;background:#123d31;color:white;font:16px/1.5 system-ui}main{padding:28px;max-width:23em}b{color:#c9f398}a{display:inline-block;margin-top:12px;padding:12px 18px;border-radius:12px;background:#c9f398;color:#123d31;font-weight:600;text-decoration:none}</style>
</head><body><main><b>Kundenraum.</b><h1>Du bist offline.</h1><p>Für aktuelle Kundendaten brauchst du eine Verbindung. Prüfe nach dem Verbinden den Zahlungsstatus, bevor du erneut buchst.</p><a href="/">Erneut versuchen</a></main></body></html>`, {
    status: 503,
    headers: {'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store',
      'Content-Security-Policy':"default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'"},
  })));
});
