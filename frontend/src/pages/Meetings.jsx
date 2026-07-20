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

  useEffect(() => { fetchMeetings(); fetchConversations(); }, []);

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
    setFormError("");
    if (!otherUserId || !scheduledTime) return;
    try {
      setSubmitting(true);
      // The datetime-local input gives local wall-clock time with no
      // timezone marker. `new Date(...)` parses that as the browser's own
      // local time, and toISOString() converts it to a proper UTC instant -
      // so someone in Cairo scheduling "6pm" and someone in London viewing
      // it both see the correct moment, each in their own local time.
      const utcIso = new Date(scheduledTime).toISOString();
      await api.post("/meetings", { other_user_id: Number(otherUserId), scheduled_time: utcIso });
      setScheduledTime("");
      await fetchMeetings();
    } catch (err) {
      setFormError(err.response?.data?.detail || (isAr ? "فشل تحديد الميعاد" : "Failed to schedule meeting"));
    } finally {
      setSubmitting(false);
    }
  };

  const handleJoin = async (meeting) => {
    try {
      const res = await api.post(`/meetings/${meeting.id}/join`);
      setActiveRoom({ id: meeting.id, room_name: res.data.room_name, other_name: meeting.other_name });
    } catch (err) {
      const detail = err.response?.data?.detail || "";
      if (typeof detail === "string" && detail.startsWith("too_early:")) {
        const when = new Date(detail.replace("too_early:", "")).toLocaleString(isAr ? "ar-EG" : "en-US");
        alert(isAr ? `لسه بدري - الانضمام هيتفتح قريب من الميعاد (${when})` : `Too early - joining opens closer to the scheduled time (${when})`);
      } else {
        alert(detail || (isAr ? "تعذر الانضمام للاجتماع" : "Could not join the meeting"));
      }
    }
  };

  const handleCancel = async (meetingId) => {
    if (!window.confirm(isAr ? "تأكيد إلغاء الاجتماع؟" : "Cancel this meeting?")) return;
    try {
      await api.post(`/meetings/${meetingId}/cancel`);
      await fetchMeetings();
    } catch (err) {
      alert(err.response?.data?.detail || (isAr ? "تعذر إلغاء الاجتماع" : "Could not cancel the meeting"));
    }
  };

  const statusBadge = (status) => {
    const map = {
      scheduled: { bg: "var(--primary-color)", label: isAr ? "مجدول" : "Scheduled" },
      completed: { bg: "var(--success-color, #16a34a)", label: isAr ? "تم" : "Completed" },
      missed: { bg: "var(--danger-color, #dc2626)", label: isAr ? "لم يحضر" : "Missed" },
      cancelled: { bg: "var(--text-secondary)", label: isAr ? "ملغي" : "Cancelled" },
    };
    const s = map[status] || map.scheduled;
    return (
      <span style={{ backgroundColor: s.bg, color: "white", padding: "0.2rem 0.6rem", borderRadius: "1rem", fontSize: "0.75rem" }}>
        {s.label}
      </span>
    );
  };

  // In-call view: full Jitsi embed, no signup/API key needed.
  if (activeRoom) {
    return (
      <div className="container" style={{ padding: "1rem" }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "1rem" }}>
          <h2 style={{ fontSize: "1.25rem" }}>
            {isAr ? `اجتماع مع ${activeRoom.other_name}` : `Meeting with ${activeRoom.other_name}`}
          </h2>
          <button className="btn btn-secondary" onClick={() => { setActiveRoom(null); fetchMeetings(); }}>
            {isAr ? "إنهاء والعودة" : "Leave & go back"}
          </button>
        </div>
        <iframe
          title="meeting"
          src={`https://meet.jit.si/${activeRoom.room_name}#config.prejoinPageEnabled=true`}
          allow="camera; microphone; fullscreen; display-capture; autoplay"
          style={{ width: "100%", height: "75vh", border: 0, borderRadius: "0.75rem" }}
        />
      </div>
    );
  }

  return (
    <div className="container" style={{ padding: "2rem 1rem" }}>
      <h1 style={{ fontSize: "2rem", marginBottom: "1.5rem" }}>{isAr ? "الاجتماعات" : "Meetings"}</h1>

      <div className="card" style={{ padding: "1.5rem", marginBottom: "2rem" }}>
        <h2 style={{ fontSize: "1.25rem", marginBottom: "1rem" }}>{isAr ? "تحديد ميعاد جديد" : "Schedule a new meeting"}</h2>
        <form onSubmit={handleSchedule} style={{ display: "flex", gap: "0.75rem", flexWrap: "wrap", alignItems: "flex-end" }}>
          <div>
            <label style={{ display: "block", fontSize: "0.875rem", marginBottom: "0.25rem" }}>
              {isAr ? "مع" : "With"}
            </label>
            <select className="input" value={otherUserId} onChange={(e) => setOtherUserId(e.target.value)} required>
              <option value="">{isAr ? "اختر شخص من محادثاتك" : "Choose someone from your chats"}</option>
              {conversations.map((c) => (
                <option key={c.other_user_id} value={c.other_user_id}>{c.name}</option>
              ))}
            </select>
          </div>
          <div>
            <label style={{ display: "block", fontSize: "0.875rem", marginBottom: "0.25rem" }}>
              {isAr ? "الميعاد" : "Date & time"}
            </label>
            <input
              type="datetime-local"
              className="input"
              value={scheduledTime}
              onChange={(e) => setScheduledTime(e.target.value)}
              required
            />
          </div>
          <button type="submit" className="btn btn-primary" disabled={submitting}>
            {isAr ? "تحديد الميعاد" : "Schedule"}
          </button>
        </form>
        {formError && <p style={{ color: "var(--danger-color, #dc2626)", marginTop: "0.5rem" }}>{formError}</p>}
      </div>

      <h2 style={{ fontSize: "1.25rem", marginBottom: "1rem" }}>{isAr ? "اجتماعاتي" : "My meetings"}</h2>
      {loading ? (
        <p>{isAr ? "جارٍ التحميل..." : "Loading..."}</p>
      ) : meetings.length === 0 ? (
        <p style={{ color: "var(--text-secondary)" }}>{isAr ? "لا توجد اجتماعات بعد" : "No meetings yet"}</p>
      ) : (
        <div style={{ display: "flex", flexDirection: "column", gap: "0.75rem" }}>
          {meetings.map((m) => (
            <div key={m.id} className="card" style={{ padding: "1rem", display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: "0.75rem" }}>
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
