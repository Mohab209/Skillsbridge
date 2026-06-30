import { useEffect, useState } from "react";
import api from "../api/api.js";
import { useLanguage } from "../context/LanguageContext.jsx";

const Matches = () => {
  const [matches, setMatches] = useState([]);
  const [loading, setLoading] = useState(true);
  const { t } = useLanguage();

  useEffect(() => {
    fetchMatches();
  }, []);

  const fetchMatches = async () => {
    try {
      const response = await api.get("/match");
      setMatches(response.data.matches || []);
    } catch (error) {
      console.error("Failed to fetch matches:", error);
    } finally {
      setLoading(false);
    }
  };

  const startChat = async (userId) => {
    try {
      const response = await api.post("/chat/conversations", { userId2: userId });
      window.location.href = "/chat/" + response.data.conversationId;
    } catch (error) {
      console.error("Failed to start chat:", error);
    }
  };

  if (loading) {
    return (
      <div className="container" style={{ padding: "2rem 1rem", textAlign: "center" }}>
        <p>{t("loading")}</p>
      </div>
    );
  }

  return (
    <div className="container" style={{ padding: "2rem 1rem" }}>
      <h1 style={{ fontSize: "2rem", marginBottom: "0.5rem" }}>{t("matches")}</h1>
      <p style={{ color: "var(--text-secondary)", marginBottom: "2rem" }}>
        {t("noMatchesDesc")}
      </p>
      
      {matches.length === 0 ? (
        <div style={{ textAlign: "center", padding: "3rem", color: "var(--text-secondary)" }}>
          <p style={{ fontSize: "1.25rem", marginBottom: "1rem" }}>{t("noMatches")}</p>
        </div>
      ) : (
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(350px, 1fr))", gap: "1.5rem" }}>
          {matches.map((match, index) => (
            <div key={index} className="card">
              <div style={{ display: "flex", alignItems: "center", gap: "1rem", marginBottom: "1.5rem" }}>
                <div style={{ 
                  width: "60px", 
                  height: "60px", 
                  borderRadius: "50%", 
                  background: "linear-gradient(135deg, var(--primary-color), var(--secondary-color))",
                  display: "flex", 
                  alignItems: "center", 
                  justifyContent: "center", 
                  color: "white", 
                  fontSize: "1.5rem", 
                  fontWeight: "bold" 
                }}>
                  {match.name ? match.name.charAt(0).toUpperCase() : '?'}
                </div>
                <div>
                  <h3 style={{ fontSize: "1.25rem", marginBottom: "0.25rem" }}>{match.name}</h3>
                  <p style={{ color: "var(--text-secondary)", fontSize: "0.875rem" }}>{match.email}</p>
                </div>
              </div>

              {/* I Can Teach Section */}
              <div style={{ marginBottom: "1rem", padding: "1rem", backgroundColor: "rgba(16, 185, 129, 0.1)", borderRadius: "0.5rem", borderLeft: "4px solid var(--success-color)" }}>
                <p style={{ fontSize: "0.875rem", color: "var(--success-color)", fontWeight: "600", marginBottom: "0.5rem" }}>
                  ? {t("canTeach")}:
                </p>
                {match.i_can_teach.map((item, i) => (
                  <div key={i} style={{ fontSize: "0.9rem", marginBottom: "0.25rem" }}>
                    <strong>{item.my_skill}</strong> ? {item.their_want}
                    <span style={{ color: "var(--text-secondary)", fontSize: "0.75rem" }}> ({item.similarity}%)</span>
                  </div>
                ))}
              </div>

              {/* They Can Teach Section */}
              <div style={{ marginBottom: "1rem", padding: "1rem", backgroundColor: "rgba(99, 102, 241, 0.1)", borderRadius: "0.5rem", borderLeft: "4px solid var(--primary-color)" }}>
                <p style={{ fontSize: "0.875rem", color: "var(--primary-color)", fontWeight: "600", marginBottom: "0.5rem" }}>
                  ? {t("canLearn")}:
                </p>
                {match.they_can_teach.map((item, i) => (
                  <div key={i} style={{ fontSize: "0.9rem", marginBottom: "0.25rem" }}>
                    <strong>{item.their_skill}</strong> ? {item.my_want}
                    <span style={{ color: "var(--text-secondary)", fontSize: "0.75rem" }}> ({item.similarity}%)</span>
                  </div>
                ))}
              </div>

              {/* Overall Score */}
              <div style={{ marginBottom: "1rem" }}>
                <div style={{ display: "flex", justifyContent: "space-between", marginBottom: "0.25rem" }}>
                  <span style={{ fontSize: "0.875rem", color: "var(--text-secondary)" }}>{t("matchScore")}</span>
                  <span style={{ fontSize: "0.875rem", fontWeight: "600", color: match.overall_score >= 80 ? "var(--success-color)" : match.overall_score >= 60 ? "var(--warning-color)" : "var(--primary-color)" }}>
                    {match.overall_score}%
                  </span>
                </div>
                <div style={{ width: "100%", height: "8px", backgroundColor: "var(--border-color)", borderRadius: "4px", overflow: "hidden" }}>
                  <div style={{ 
                    width: match.overall_score + '%', 
                    height: "100%", 
                    background: "linear-gradient(90deg, var(--primary-color), var(--secondary-color))",
                    transition: "width 0.3s ease"
                  }}></div>
                </div>
              </div>

              <button 
                onClick={() => startChat(match.id)}
                className="btn btn-primary" 
                style={{ width: "100%" }}
              >
                {t("startChat")}
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};

export default Matches;
