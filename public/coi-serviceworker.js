// The editor no longer needs a service worker. This file stays so browsers that
// installed the old one pick up this version, which removes itself.
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) => event.waitUntil(self.registration.unregister()));
