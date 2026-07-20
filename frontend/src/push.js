import api from "./api/api.js";

function urlBase64ToUint8Array(base64String) {
  const padding = "=".repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, "+").replace(/_/g, "/");
  const rawData = atob(base64);
  const outputArray = new Uint8Array(rawData.length);
  for (let i = 0; i < rawData.length; i++) outputArray[i] = rawData.charCodeAt(i);
  return outputArray;
}

async function sendSubscriptionToServer(subscription) {
  const raw = subscription.toJSON();
  await api.post("/push/subscribe", { endpoint: raw.endpoint, keys: raw.keys });
}

// Registers the service worker and subscribes this browser for push
// notifications (matches, chat messages, meeting reminders/bans), so they
// arrive even if the site isn't open. Safe to call every time a user logs
// in - it no-ops quietly if the browser doesn't support push, if the user
// denies/ignores the permission prompt, or if push isn't configured on the
// server yet (no VAPID key).
export async function registerPush() {
  if (!("serviceWorker" in navigator) || !("PushManager" in window)) return;
  try {
    const registration = await navigator.serviceWorker.register("/sw.js");

    const existing = await registration.pushManager.getSubscription();
    if (existing) {
      // Already subscribed on this browser - re-send to the server so it's
      // linked to the current account too (harmless if already linked).
      await sendSubscriptionToServer(existing);
      return;
    }

    const permission = await Notification.requestPermission();
    if (permission !== "granted") return;

    const { data } = await api.get("/push/vapid-public-key");
    if (!data?.publicKey) return;

    const subscription = await registration.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: urlBase64ToUint8Array(data.publicKey),
    });

    await sendSubscriptionToServer(subscription);
  } catch (e) {
    // Never let a push-registration hiccup affect the rest of the app.
    console.error("Push registration failed:", e);
  }
}
