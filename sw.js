/* TShare service worker — app shell cache with network-first navigation. */
"use strict";

const VERSION = "tshare-v1.0.0";
const STATIC_CACHE = VERSION + "-static";
const APP_SHELL = [
  "./",
  "./index.html",
  "./receive.html",
  "./rooms.html",
  "./dashboard.html",
  "./legal.html",
  "./css/styles.css",
  "./js/config.js",
  "./js/app.js",
  "./js/share.js",
  "./js/receive.js",
  "./js/rooms.js",
  "./js/dashboard.js",
  "./js/legal.js",
  "./manifest.webmanifest",
  "./favicon.svg",
  "./assets/icon-192.png",
  "./assets/icon-512.png",
  "./assets/icon-maskable-512.png"
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(STATIC_CACHE)
      .then((cache) => cache.addAll(APP_SHELL))
      .then(() => self.skipWaiting())
      .catch((error) => {
        console.warn("[TShare sw] Shell precache incomplete.", error);
      })
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((key) => key.startsWith("tshare-") && key !== STATIC_CACHE)
            .map((key) => caches.delete(key))
        )
      )
      .then(() => self.clients.claim())
  );
});

function isSameOriginCacheable(request) {
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return false;
  if (url.pathname.endsWith("/sw.js")) return false;
  if (url.pathname.includes("/functions/v1/")) return false;
  if (request.headers.has("range")) return false;
  return true;
}

async function navigationFallback(request) {
  const direct = await caches.match(request, { ignoreSearch: true });
  if (direct) return direct;

  const url = new URL(request.url);
  const segments = url.pathname.split("/").filter(Boolean);
  const last = (segments[segments.length - 1] || "").toLowerCase();
  const candidates = [];
  if (!last) candidates.push("./index.html");
  else if (last === "receive" || last === "receive.html") candidates.push("./receive.html");
  else if (["index", "rooms", "dashboard", "legal", "receive"].includes(last)) {
    candidates.push("./" + last + ".html");
  }
  candidates.push("./index.html");

  for (const candidate of candidates) {
    const cached = await caches.match(candidate);
    if (cached) return cached;
  }
  return Response.error();
}

async function networkFirst(request) {
  try {
    const response = await fetch(request);
    if (response && response.ok) {
      const cache = await caches.open(STATIC_CACHE);
      cache.put(request, response.clone()).catch(() => {});
    }
    return response;
  } catch (error) {
    return navigationFallback(request);
  }
}

async function staleWhileRevalidate(request) {
  const cached = await caches.match(request);
  const network = fetch(request)
    .then((response) => {
      if (response && response.ok) {
        caches.open(STATIC_CACHE).then((cache) => cache.put(request, response.clone()));
      }
      return response;
    })
    .catch(() => null);
  return cached || network || Response.error();
}

self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET" || !isSameOriginCacheable(request)) return;

  if (request.mode === "navigate") {
    event.respondWith(networkFirst(request));
    return;
  }

  const destination = request.destination;
  if (["style", "script", "image", "font", "manifest"].includes(destination)) {
    event.respondWith(staleWhileRevalidate(request));
  }
});
