import { useEffect, useState } from "react";
import { useSearchParams } from "react-router-dom";
import api from "../api/api.js";
import { useLanguage } from "../context/LanguageContext.jsx";

const Meetings = () => {
  const { language } = useLanguage();
  const isAr = language === "ar";
  const [searchParams] = useSearchParams();

  const [meetings, setMeetings] = useState([]);
  const [conversations, setConversations] = useState([]);
  const [loading, setLoading] = useState(true);
  const [otherUserId, setOtherUserId] = useState(searchParams.get("with") || "");
  const [scheduledTime, setScheduledTime] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState("");
  const [activeRoom, setActiveRoom] = useState(null); // { id, room_name, other_name }

  // حالات العداد التنازلي والتنبيه والإنهاء
  const [timeLeft, setTimeLeft] = useState(3600); // 3600 ثانية = 60 دقيقة
  const [showWarning, setShowWarning] = useState(false);
  const [isMeetingEnded, setIsMeetingEnded] = useState(false);

  useEffect(() => {
    fetchMeetings();
    fetchConversations();
  }, []);

  // إدارة التايمر عند الانضمام لغرفة اجتماعات
  useEffect(() => {
    if (!activeRoom) return;

    // إعادة ضبط التايمر عند بدء الاجتماع
    setTimeLeft(3600);
    setShowWarning(false);
    setIsMeetingEnded(false);

    const timer = setInterval(() => {
      setTimeLeft((prev) => {
        if (prev <= 1) {
          clearInterval(timer);
          setIsMeetingEnded(true); // إظهار شاشة النهاية
          setActiveRoom(null);     // إغلاق غرفة الاجتماع
          return 0;
        }

        // إظهار تنبيه عند متبقي 5 دقائق (300 ثانية)
        if (prev === 300) {
          setShowWarning(true);
        }

        return prev - 1;
      });
    }, 1000);

    return () => clearInterval(timer);
  }, [activeRoom]);

  // تنسيق الوقت المتبقي mm:ss
  const formatTime = (seconds) => {
    const mins = Math.floor(seconds / 60);
    const secs = seconds % 60;
    return `${mins.toString().padStart(2, "0")}:${secs.toString().padStart(2, "0")}`;
  };

  const fetchConversations = async () => {
    try {
      const res = await api.get("/chat/conversations");
      setConversations(res.data.conversations || []);
    } catch (err) {
      console.error("Failed to fetch conversations:", err);
    }
  };

  const fetchMeetings = async () => {
    try {
      setLoading(true);
      const res = await api.get("/meetings");
      setMeetings(res.data.meetings || []);
    } catch (err) {
      console.error("Failed to fetch meetings:", err);
    } finally {
      setLoading(false);
    }
  };

  const handleSchedule = async (e) => {
    e.preventDefault();
    if (!otherUserId || !scheduledTime) {
      setFormError(isAr ? "برجاء اختيار المستخدم وتحديد موعد الاجتماع" : "Please select a user and meeting time");
      return;
    }
    setFormError("");
    setSubmitting(true);
    try {
      await api.post("/meetings", {
        other_user_id: parseInt(otherUserId, 10),
        scheduled_time: new Date(scheduledTime).toISOString(),
      });
      setScheduledTime("");
      fetchMeetings();
    } catch (err) {
      console.error("Failed to schedule meeting:", err);
      setFormError(err.response?.data?.detail || (isAr ? "فشل جدولة الاجتماع" : "Failed to schedule meeting"));
    } finally {
      setSubmitting(false);
    }
  };

  const handleJoin = async (meeting) => {
    try {
      const res = await api.post(`/meetings/${meeting.id}/join`);
      setActiveRoom({
        id: meeting.id,
        room_name: res.data.room_name,
        other_name: meeting.other_name,
      });
    } catch (err) {
      console.error("Failed to join meeting:", err);
    }
  };

  const handleCancel = async (id) => {
    try {
      await api.post(`/meetings/${id}/cancel`);
      fetchMeetings();
    } catch (err) {
      console.error("Failed to cancel meeting:", err);
    }
  };

  const statusBadge = (status) => {
    const styles = {
      scheduled: { bg: "rgba(16, 185, 129, 0.1)", color: "var(--accent-emerald)" },
      cancelled: { bg: "rgba(239, 68, 68, 0.1)", color: "#ef4444" },
      completed: { bg: "rgba(148, 163, 184, 0.1)", color: "var(--text-secondary)" },
    };
    const labels = {
      scheduled: isAr ? "مجدول" : "Scheduled",
      cancelled: isAr ? "ملغى" : "Cancelled",
      completed: isAr ? "مكتمل" : "Completed",
    };
    const s = styles[status] || styles.completed;
    return (
      <span
        style={{
          padding: "0.25rem 0.6rem",
          borderRadius: "12px",
          fontSize: "0.75rem",
          fontWeight: "600",
          backgroundColor: s.bg,
          color: s.color,
        }}
      >
        {labels[status] || status}
      </span>
    );
  };

  if (activeRoom) {
    return (
      <div style={{ position: "relative", width: "100%", height: "100vh", backgroundColor: "#000" }}>
        {/* شريط العداد التنازلي العلوي */}
        <div
          style={{
            position: "absolute",
            top: "15px",
            left: "50%",
            transform: "translateX(-50%)",
            zIndex: 1000,
            backgroundColor: timeLeft <= 300 ? "#dc2626" : "#1e293b",
            color: "#ffffff",
            padding: "8px 20px",
            borderRadius: "20px",
            fontWeight: "bold",
            fontSize: "0.95rem",
            boxShadow: "0 4px 12px rgba(0,0,0,0.4)",
            display: "flex",
            alignItems: "center",
            gap: "8px",
            transition: "all 0.3s ease",
            border: "1px solid rgba(255,255,255,0.1)",
          }}
        >
          <span>⏱️ {isAr ? "الوقت المتبقي:" : "Time Left:"} {formatTime(timeLeft)}</span>
        </div>

        {/* بنر التنبيه عند متبقي 5 دقائق */}
        {showWarning && timeLeft > 0 && (
          <div
            style={{
              position: "absolute",
              top: "65px",
              left: "50%",
              transform: "translateX(-50%)",
              zIndex: 1000,
              backgroundColor: "#f59e0b",
              color: "#000000",
              padding: "10px 20px",
              borderRadius: "8px",
              fontWeight: "600",
              fontSize: "0.875rem",
              boxShadow: "0 4px 12px rgba(0,0,0,0.3)",
              display: "flex",
              alignItems: "center",
              gap: "8px",
            }}
          >
            <span>⚠️ {isAr ? "متبقي 5 دقائق فقط على نهاية مدة الاجتماع!" : "Only 5 minutes remaining for this meeting!"}</span>
            <button
              onClick={() => setShowWarning(false)}
              style={{
                background: "none",
                border: "none",
                cursor: "pointer",
                fontWeight: "bold",
                marginRight: isAr ? "8px" : "0",
                marginLeft: isAr ? "0" : "8px",
              }}
            >
              ✕
            </button>
          </div>
        )}

        {/* زر إغلاق الاجتماع */}
        <div style={{ position: "absolute", top: "15px", right: "15px", zIndex: 1000 }}>
          <button className="btn btn-secondary" onClick={() => setActiveRoom(null)}>
            {isAr ? "مغادرة الاجتماع" : "Leave Meeting"}
          </button>
        </div>

        {/* إطار Jitsi Meeting */}
        <iframe
          src={`https://meet.jit.si/${activeRoom.room_name}`}
          title="Jitsi Meeting"
          style={{ width: "100%", height: "100%", border: "none" }}
          allow="camera; microphone; display-capture; autoplay; clipboard-write"
        />
      </div>
    );
  }

  return (
    <div className="container page-content" style={{ maxWidth: "800px" }}>
      <h2 style={{ marginBottom: "1.5rem" }}>{isAr ? "الاجتماعات" : "Meetings"}</h2>

      {/* شاشة الانتهاء اللطيفة بعد مرور 60 دقيقة */}
      {isMeetingEnded && (
        <div
          style={{
            position: "fixed",
            top: 0,
            left: 0,
            right: 0,
            bottom: 0,
            backgroundColor: "rgba(15, 23, 42, 0.85)",
            display: "flex",
            justifyContent: "center",
            alignItems: "center",
            zIndex: 2000,
            padding: "1rem",
          }}
        >
          <div
            className="card"
            style={{
              padding: "2.5rem",
              textAlign: "center",
              maxWidth: "450px",
              width: "100%",
              backgroundColor: "#1e293b",
              borderRadius: "16px",
              border: "1px solid rgba(255,255,255,0.1)",
            }}
          >
            <div style={{ fontSize: "3rem", marginBottom: "1rem" }}>👏</div>
            <h3 style={{ color: "#fff", marginBottom: "0.5rem" }}>
              {isAr ? "انتهت مدة الجلسة (60 دقيقة)" : "Session Ended (60 Mins)"}
            </h3>
            <p style={{ color: "var(--text-secondary)", marginBottom: "1.5rem", fontSize: "0.95rem" }}>
              {isAr
                ? "شكراً لمشاركتك المعرفة عبر SkillsBridge! نتمنى أن تكون الجلسة كانت مثمرة لك ولشريكك."
                : "Thank you for sharing knowledge on SkillsBridge! We hope you had a productive session."}
            </p>
            <button
              className="btn btn-primary"
              onClick={() => setIsMeetingEnded(false)}
              style={{ width: "100%" }}
            >
              {isAr ? "العودة لقائمة الاجتماعات" : "Back to Meetings"}
            </button>
          </div>
        </div>
      )}

      {/* نموذج جدولة اجتماع جديد */}
      <div className="card" style={{ padding: "1.5rem", marginBottom: "2rem" }}>
        <h3 style={{ fontSize: "1.1rem", marginBottom: "1rem" }}>
          {isAr ? "جدولة اجتماع جديد" : "Schedule New Meeting"}
        </h3>

        {formError && (
          <div style={{ color: "#ef4444", fontSize: "0.875rem", marginBottom: "1rem" }}>
            {formError}
          </div>
        )}

        <form onSubmit={handleSchedule} style={{ display: "flex", flexDirection: "column", gap: "1rem" }}>
          <div>
            <label style={{ display: "block", fontSize: "0.875rem", marginBottom: "0.3rem" }}>
              {isAr ? "المستخدم" : "User"}
            </label>
            <select
              className="input-field"
              value={otherUserId}
              onChange={(e) => setOtherUserId(e.target.value)}
              style={{ width: "100%", padding: "0.5rem" }}
            >
              <option value="">{isAr ? "-- اختر مستخدماً --" : "-- Select User --"}</option>
              {conversations.map((c) => (
                <option key={c.other_user_id} value={c.other_user_id}>
                  {c.name}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label style={{ display: "block", fontSize: "0.875rem", marginBottom: "0.3rem" }}>
              {isAr ? "الموعد" : "Date & Time"}
            </label>
            <input
              type="datetime-local"
              className="input-field"
              value={scheduledTime}
              onChange={(e) => setScheduledTime(e.target.value)}
              style={{ width: "100%", padding: "0.5rem" }}
            />
          </div>

          <button className="btn btn-primary" type="submit" disabled={submitting}>
            {submitting ? (isAr ? "جاري الحفظ..." : "Scheduling...") : isAr ? "حفظ الموعد" : "Schedule"}
          </button>
        </form>
      </div>

      {/* قائمة الاجتماعات */}
      <h3 style={{ fontSize: "1.1rem", marginBottom: "1rem" }}>
        {isAr ? "قائمة الاجتماعات" : "Meeting List"}
      </h3>

      {loading ? (
        <div>{isAr ? "جاري التحميل..." : "Loading..."}</div>
      ) : meetings.length === 0 ? (
        <div style={{ color: "var(--text-secondary)" }}>
          {isAr ? "لا يوجد اجتماعات مجدولة حالياً" : "No scheduled meetings yet."}
        </div>
      ) : (
        <div style={{ display: "flex", flexDirection: "column", gap: "1rem" }}>
          {meetings.map((m) => (
            <div
              key={m.id}
              className="card"
              style={{
                padding: "1rem",
                display: "flex",
                justifyContent: "space-between",
                alignItems: "center",
                flexWrap: "wrap",
                gap: "0.75rem",
              }}
            >
              <div>
                <div style={{ fontWeight: 600 }}>{m.other_name}</div>
                <div style={{ fontSize: "0.875rem", color: "var(--text-secondary)" }}>
                  {new Date(m.scheduled_time).toLocaleString(isAr ? "ar-EG" : "en-US")}
                </div>
                <div style={{ marginTop: "0.4rem", display: "flex", gap: "0.5rem", alignItems: "center" }}>
                  {statusBadge(m.status)}
                  {m.status === "scheduled" && m.my_confirmed && (
                    <span style={{ fontSize: "0.75rem", color: "var(--text-secondary)" }}>
                      {isAr ? "✔ أكدت حضورك" : "✔ You confirmed"}
                    </span>
                  )}
                </div>
              </div>
              {m.status === "scheduled" && (
                <div style={{ display: "flex", gap: "0.5rem" }}>
                  <button className="btn btn-primary" onClick={() => handleJoin(m)}>
                    {isAr ? "انضمام" : "Join"}
                  </button>
                  <button className="btn btn-secondary" onClick={() => handleCancel(m.id)}>
                    {isAr ? "إلغاء" : "Cancel"}
                  </button>
                </div>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
};

export default Meetings;