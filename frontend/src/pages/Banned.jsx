import { useEffect, useState } from "react";
import { useLanguage } from "../context/LanguageContext.jsx";
import { useAuth } from "../context/AuthContext.jsx";

const Banned = () => {
  const { language } = useLanguage();
  const { logout } = useAuth();
  const isAr = language === "ar";
  const [reason, setReason] = useState(sessionStorage.getItem("banReason") || "banned_permanent");

  useEffect(() => {
    // Keep whatever reason was captured even if this page reloads.
    sessionStorage.setItem("banReason", reason);
  }, [reason]);

  const isPermanent = reason === "banned_permanent";
  let untilText = null;
  if (!isPermanent && reason.startsWith("banned_until:")) {
    const iso = reason.replace("banned_until:", "");
    const d = new Date(iso + "Z");
    if (!isNaN(d.getTime())) {
      untilText = d.toLocaleString(isAr ? "ar-EG" : "en-US");
    }
  }

  return (
    <div style={{ textAlign: "center", padding: "4rem 2rem", maxWidth: 560, margin: "0 auto" }}>
      <div style={{ fontSize: "3rem", marginBottom: "1rem" }}>🚫</div>
      <h1 style={{ marginBottom: "1rem" }}>
        {isPermanent
          ? (isAr ? "تم حظر حسابك بشكل نهائي" : "Your account has been permanently banned")
          : (isAr ? "حسابك موقوف مؤقتًا" : "Your account is temporarily suspended")}
      </h1>
      <p style={{ color: "var(--text-secondary)", marginBottom: "1.5rem" }}>
        {isPermanent
          ? (isAr
              ? "السبب: تكرار عدم الحضور للاجتماعات المجدولة عدة مرات."
              : "Reason: repeated no-shows on scheduled meetings.")
          : (isAr
              ? "السبب: عدم حضور اجتماعات مجدولة. لو تكرر الأمر بعد انتهاء الإيقاف، سيتم حظر الحساب نهائيًا."
              : "Reason: missed scheduled meetings. Repeating this after the suspension ends will result in a permanent ban.")}
      </p>
      {untilText && (
        <p style={{ fontWeight: 600, marginBottom: "1.5rem" }}>
          {isAr ? `الحظر ينتهي في: ${untilText}` : `Suspension ends: ${untilText}`}
        </p>
      )}
      <button className="btn btn-secondary" onClick={logout}>
        {isAr ? "تسجيل الخروج" : "Log out"}
      </button>
    </div>
  );
};

export default Banned;
