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

  useEffect(() => {
    fetchMeetings();
    fetchConversations();
  }, []);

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

  const handleCreateMeeting = async (e) => {
    e.preventDefault();
    setFormError("");
    if (!otherUserId || !scheduledTime) {
      setFormError(isAr ? "برجاء اختيار المستخدم وتحديد الوقت" : "Please select a user and time");
      return;
    }

    try {
      setSubmitting(true);
      const isoTime = new Date(scheduledTime).toISOString();
      await api.post("/meetings", {
        other_user_id: parseInt(otherUserId, 10),
        scheduled_time: isoTime,
      });
      setScheduledTime("");
      fetchMeetings();
    } catch (err) {
      const msg = err.response?.data?.detail || (isAr ? "فشل إنشاء الاجتماع" : "Failed to create meeting");
      setFormError(msg);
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
      fetchMeetings();
    } catch (err) {
      const detail = err.response?.data?.detail || "";
      if (detail.startsWith("too_early:")) {
        const timeStr = detail.split("too_early:")[1];
        const dateObj = new Date(timeStr);
        alert(
          isAr
            ? `الموعد لم يحن بعد! يمكنك الانضمام قبل الموعد بـ 10 دقائق (${dateObj.toLocaleTimeString(
                "ar-EG"
              )})`
            : `Too early! You can join 10 minutes before the scheduled time (${dateObj.toLocaleTimeString(
                "en-US"
              )})`
        );
      } else if (detail === "meeting_expired") {
        alert(isAr ? "انتهت مدة هذا الاجتماع" : "This meeting has expired");
        fetchMeetings();
      } else {
        alert(isAr ? "فشل الانضمام للاجتماع" : "Failed to join meeting");
      }
    }
  };

  const handleEndMeeting = async (meetingId) => {
    if (!window.confirm(isAr ? "هل أنت تأكد من إنهاء اللقاء رسمياً؟" : "Are you sure you want to end this meeting?")) {
      return;
    }
    try {
      await api.post(`/meetings/${meetingId}/end`);
      if (activeRoom && activeRoom.id === meetingId) {
        setActiveRoom(null);
      }
      fetchMeetings();
    } catch (err) {
      alert(isAr ? "فشل إنهاء الاجتماع" : "Failed to end meeting");
    }
  };

  const handleCancel = async (meetingId) => {
    if (!window.confirm(isAr ? "هل أنت تأكد من إلغاء الموعد؟" : "Are you sure you want to cancel?")) {
      return;
    }
    try {
      await api.post(`/meetings/${meetingId}/cancel`);
      fetchMeetings();
    } catch (err) {
      alert(isAr ? "فشل إلغاء الاجتماع" : "Failed to cancel meeting");
    }
  };

  const statusBadge = (status) => {
    const styles = {
      scheduled: { bg: "#e0f2fe", color: "#0369a1", text: isAr ? "مجدول" : "Scheduled" },
      completed: { bg: "#dcfce7", color: "#15803d", text: isAr ? "مكتمل" : "Completed" },
      missed: { bg: "#fee2e2", color: "#b91c1c", text: isAr ? "لم يحضر" : "Missed" },
      cancelled: { bg: "#f3f4f6", color: "#4b5563", text: isAr ? "ملغى" : "Cancelled" },
    };
    const s = styles[status] || styles.scheduled;
    return (
      <span
        style={{
          backgroundColor: s.bg,
          color: s.color,
          padding: "0.25rem 0.6rem",
          borderRadius: "9999px",
          fontSize: "0.8rem",
          fontWeight: 600,
        }}
      >
        {s.text}
      </span>
    );
  };

  return (
    <div className="container" style={{ padding: "2rem 1rem", maxWidth: "900px", margin: "0 auto" }}>
      <h1 style={{ marginBottom: "1.5rem" }}>{isAr ? "اللقاءات والمواعيد" : "Meetings & Schedule"}</h1>

      {/* Active Jitsi room embedded if user joined */}
      {activeRoom && (
        <div
          className="card"
          style={{
            marginBottom: "2rem",
            padding: "1rem",
            border: "2px solid var(--primary-color, #2563eb)",
          }}
        >
          <div
            style={{
              display: "flex",
              justify: "space-between",
              alignItems: "center",
              marginBottom: "1rem",
            }}
          >
            <h2 style={{ margin: 0, fontSize: "1.25rem" }}>
              {isAr ? `اجتماع جاري مع: ${activeRoom.other_name}` : `Active Meeting with: ${activeRoom.other_name}`}
            </h2>
            <div style={{ display: "flex", gap: "0.5rem" }}>
              <button
                className="btn"
                style={{ backgroundColor: "#dc2626", color: "#fff" }}
                onClick={() => handleEndMeeting(activeRoom.id)}
              >
                {isAr ? "إنهاء اللقاء" : "End Meeting"}
              </button>
              <button className="btn btn-secondary" onClick={() => setActiveRoom(null)}>
                {isAr ? "إغلاق الشاشة" : "Minimize Window"}
              </button>
            </div>
          </div>
          <div style={{ width: "100%", height: "500px", borderRadius: "8px", overflow: "hidden" }}>
            <iframe
              src={`https://meet.jit.si/${activeRoom.room_name}`}
              title="Jitsi Meeting"
              style={{ width: "100%", height: "100%", border: 0 }}
              allow="camera; microphone; display-capture; autoplay"
            />
          </div>
        </div>
      )}

      {/* Schedule a new meeting card */}
      <div className="card" style={{ padding: "1.5rem", marginBottom: "2rem" }}>
        <h2 style={{ fontSize: "1.2rem", marginBottom: "1rem" }}>
          {isAr ? "جدولة لقاء جديد" : "Schedule a New Meeting"}
        </h2>
        {formError && (
          <div
            style={{
              color: "#b91c1c",
              backgroundColor: "#fee2e2",
              padding: "0.5rem",
              borderRadius: "4px",
              marginBottom: "1rem",
            }}
          >
            {formError}
          </div>
        )}
        <form
          onSubmit={handleCreateMeeting}
          style={{ display: "grid", gap: "1rem", gridTemplateColumns: "1fr 1fr auto" }}
        >
          <div>
            <label style={{ display: "block", marginBottom: "0.25rem", fontSize: "0.875rem" }}>
              {isAr ? "اختر الشخص" : "Select Partner"}
            </label>
            <select
              className="input"
              value={otherUserId}
              onChange={(e) => setOtherUserId(e.target.value)}
              required
            >
              <option value="">{isAr ? "-- اختر محادثة --" : "-- Select Conversation --"}</option>
              {conversations.map((c) => (
                <option key={c.other_user_id} value={c.other_user_id}>
                  {c.name}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label style={{ display: "block", marginBottom: "0.25rem", fontSize: "0.875rem" }}>
              {isAr ? "الموعد والوقت" : "Date & Time"}
            </label>
            <input
              type="datetime-local"
              className="input"
              value={scheduledTime}
              onChange={(e) => setScheduledTime(e.target.value)}
              required
            />
          </div>

          <div style={{ display: "flex", alignItems: "flex-end" }}>
            <button className="btn btn-primary" type="submit" disabled={submitting}>
              {submitting ? (isAr ? "جاري الحفظ..." : "Scheduling...") : isAr ? "حجز الموعد" : "Schedule"}
            </button>
          </div>
        </form>
      </div>

      {/* Meetings List */}
      <h2>{isAr ? "قائمة اللقاءات" : "Your Meetings"}</h2>
      {loading ? (
        <p>{isAr ? "جاري التحميل..." : "Loading meetings..."}</p>
      ) : meetings.length === 0 ? (
        <p>{isAr ? "لا توجد لقاءات مجدولة حالياً." : "No scheduled meetings found."}</p>
      ) : (
        <div style={{ display: "grid", gap: "1rem", marginTop: "1rem" }}>
          {meetings.map((m) => (
            <div
              key={m.id}
              className="card"
              style={{
                padding: "1rem",
                display: "flex",
                justify: "space-between",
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
                  <button
                    className="btn"
                    style={{ backgroundColor: "#dc2626", color: "#fff" }}
                    onClick={() => handleEndMeeting(m.id)}
                  >
                    {isAr ? "إنهاء" : "End"}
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