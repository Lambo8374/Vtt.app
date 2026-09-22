/*
 * Service worker de l'assistant vocal.
 *
 * Il ne sert pas a fonctionner hors ligne : sans reseau, il n'y a pas de Home
 * Assistant a piloter, donc rien a faire. Il sert a ce que l'application
 * installee sur une tablette murale s'ouvre instantanement et survive a une
 * coupure de reseau au demarrage — sans lui, l'ecran reste blanc jusqu'au
 * retour du Wi-Fi.
 *
 * Sa portee est `/maison/` : il ne touche pas a l'application VTT, qui a le
 * sien.
 */

const COQUILLE = 'maison-shell-v1';

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(COQUILLE).then((cache) => cache.addAll(['./', './manifest.webmanifest'])));
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((cles) => Promise.all(cles.filter((c) => c !== COQUILLE).map((c) => caches.delete(c))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  // Les appels a Home Assistant ne doivent jamais etre mis en cache : une
  // reponse d'hier sur l'etat d'une lampe serait pire que pas de reponse.
  if (url.origin !== self.location.origin) return;

  event.respondWith(coquille(request));
});

/** Reseau d'abord : l'inverse servirait indefiniment une version obsolete. */
async function coquille(request) {
  try {
    const reponse = await fetch(request);
    if (reponse.ok) {
      const cache = await caches.open(COQUILLE);
      await cache.put(request, reponse.clone());
    }
    return reponse;
  } catch {
    const trouve = await caches.match(request);
    if (trouve) return trouve;
    if (request.mode === 'navigate') {
      const index = await caches.match('./');
      if (index) return index;
    }
    throw new Error('Ressource indisponible hors ligne');
  }
}
