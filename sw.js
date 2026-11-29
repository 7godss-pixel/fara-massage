/* Service worker خودتخریب: کش نسخه‌های قدیمی را پاک می‌کند و خودش را حذف می‌کند
   تا همیشه آخرین index.html از سرور خوانده شود. */
self.addEventListener('install', function (e) {
  self.skipWaiting();
});

self.addEventListener('activate', function (e) {
  e.waitUntil((async function () {
    try {
      var keys = await caches.keys();
      await Promise.all(keys.map(function (k) { return caches.delete(k); }));
    } catch (err) {}
    try {
      await self.registration.unregister();
    } catch (err) {}
    try {
      var cs = await self.clients.matchAll({ type: 'window' });
      cs.forEach(function (c) { try { c.navigate(c.url); } catch (e) {} });
    } catch (err) {}
  })());
});

/* هیچ درخواستی را رهگیری نمی‌کنیم */
