// SkillsBridge service worker - handles Web Push notifications.
// Registered from src/push.js. Runs even when no tab of the site is open,
// which is the whole point: a match or a new message should notify you
// without the site being open in the browser.

self.addEventListener("push", (event) => {
  let data = { title: "SkillsBridge", body: "You have a new notification", url: "/" };
  try {
    if (event.data) {
      data = { ...data, ...event.data.json() };
    }
  } catch (e) {
    // Not JSON - fall back to plain text as the body.
    if (event.data) data.body = event.data.text();
  }

  const options = {
    body: data.body,
    data: { url: data.url || "/" },
  };

  event.waitUntil(self.registration.showNotification(data.title, options));
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const targetUrl = (event.notification.data && event.notification.data.url) || "/";

  event.waitUntil(
    clients.matchAll({ type: "window", includeUncontrolled: true }).then((clientList) => {
      for (const client of clientList) {
        // If a tab is already open, focus it and navigate there instead of
        // opening a duplicate tab.
        if ("focus" in client) {
          client.focus();
          if ("navigate" in client) client.navigate(targetUrl);
          return;
        }
      }
      if (clients.openWindow) {
        return clients.openWindow(targetUrl);
      }
    })
  );
});
