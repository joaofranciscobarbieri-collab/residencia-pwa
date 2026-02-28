const CACHE_NAME = "residencia-pwa-v1";
const ASSETS = [
  "index.html",
  "quiz.html",
  "result.html",
  "styles.css",
  "app.js",
  "manifest.webmanifest",
  "icons/icon-192.png",
  "icons/icon-512.png"
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(ASSETS))
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys().then(keys =>
      Promise.all(keys.map(k => (k !== CACHE_NAME ? caches.delete(k) : null)))
    )
  );
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  const url = new URL(req.url);

  // Não cachear chamadas à API do Google (sempre buscar online)
  if (url.hostname.includes("script.google.com") || url.hostname.includes("googleusercontent.com")) {
    return; // deixa o navegador fazer fetch normal
  }

  event.respondWith(
    caches.match(req).then((cached) => cached || fetch(req))
  );
});