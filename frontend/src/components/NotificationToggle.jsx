import { useEffect, useState } from "react";
import api from "../api/api.js";
import { registerPush } from "../push.js";
import { useLanguage } from "../context/LanguageContext.jsx";

// Shows the push-notification status for THIS browser/device only. Each
// device has its own push subscription (its own row in push_subscriptions),
// so toggling here never affects the same account's other devices - that's
// just how the Push API + per-endpoint storage already work, not something
// extra to build.
const NotificationToggle = () => {
  const { language } = useLanguage();
  const isAr = language === "ar";
  const [status, setStatus] = useState("checking"); // checking | on | off | unsupported | denied
  const [busy, setBusy] = useState(false);

  useEffect(() => { checkStatus(); }, []);

  const checkStatus = async () => {
    if (!("serviceWorker" in navigator) || !("PushManager" in window)) {
      setStatus("unsupported");
      return;
    }
    if (typeof Notification !== "undefined" && Notification.permission === "denied") {
      setStatus("denied");
      return;
    }
    try {
      const reg = await navigator.serviceWorker.getRegistration();
      const sub = reg ? await reg.pushManager.getSubscription() : null;
      setStatus(sub ? "on" : "off");
    } catch {
      setStatus("off");
    }
  };

  const handleToggle = async () => {
    setBusy(true);
    try {
      if (status === "on") {
        const reg = await navigator.serviceWorker.getRegistration();
        const sub = reg ? await reg.pushManager.getSubscription() : null;
        if (sub) {
          try { await api.post("/push/unsubscribe", { endpoint: sub.endpoint }); } catch (e) { console.error(e); }
          await sub.unsubscribe();
        }
        setStatus("off");
      } else {
        await registerPush();
        await checkStatus();
      }
    } finally {
      setBusy(false);
    }
  };

  if (status === "unsupported") return null;

  if (status === "denied") {
    return (
      <span style={{ fontSize: "0.85rem", color: "var(--text-secondary)" }}>
        {isAr ? "🔕 الإشعارات محظورة من إعدادات المتصفح" : "🔕 Notifications blocked in browser settings"}
      </span>
    );
  }

  return (
    <button
      onClick={handleToggle}
      disabled={busy || status === "checking"}
      className="btn btn-secondary"
      style={{ padding: "0.5rem 1rem" }}
    >
      {status === "on"
        ? (isAr ? "🔔 الإشعارات مفعّلة على الجهاز ده" : "🔔 Notifications on for this device")
        : (isAr ? "🔕 فعّل الإشعارات على الجهاز ده" : "🔕 Enable notifications for this device")}
    </button>
  );
};

export default NotificationToggle;
