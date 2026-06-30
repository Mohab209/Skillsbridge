import { useEffect, useState } from "react";
import api from "../api/api.js";

const Matches = () => {
  const [matches, setMatches] = useState([]);
  const [loading, setLoading] = useState(true);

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

  if (loading) {
    return (
      <div className="container" style={{ padding: "2rem 1rem", textAlign: "center" }}>
        <p>Loading matches...</p>
      </div>
    );
  }

  return (
    <div className="container" style={{ padding: "2rem 1rem" }}>
      <h1 style={{ fontSize: "2rem", marginBottom: "0.5rem" }}>AI Skill Matches</h1>
      <p style={{ color: "var(--text-secondary)", marginBottom: "2rem" }}>
        Powered by semantic AI matching
      </p>
      {matches.length === 0 ? (
        <div style={{ textAlign: "center", padding: "3rem", color: "var(--text-secondary)" }}>
          <p style={{ fontSize: "1.25rem", marginBottom: "1rem" }}>No matches found</p>
          <p>Add more skills to find people with complementary skills!</p>
        </div>
      ) : (
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(300px, 1fr))", gap: "1.5rem" }}>
          {matches.map((match, index) => (
            <div key={index} className="card">
              <div style={{ display: "flex", alignItems: "center", gap: "1rem", marginBottom: "1rem" }}>
                <div style={{ width: "60px", height: "60px", borderRadius: "50%", backgroundColor: "var(--primary-color)", display: "flex", alignItems: "center", justifyContent: "center", color: "white", fontSize: "1.5rem", fontWeight: "bold" }}>
                  {match.name ? match.name.charAt(0).toUpperCase() : '?'}
                </div>
                <div>
                  <h3 style={{ fontSize: "1.25rem", marginBottom: "0.25rem" }}>{match.name}</h3>
                  <p style={{ color: "var(--text-secondary)", fontSize: "0.875rem" }}>{match.email}</p>
                </div>
              </div>
              
              <div style={{ padding: "1rem", backgroundColor: "var(--bg-secondary)", borderRadius: "0.5rem", marginBottom: "1rem" }}>
                <p style={{ fontSize: "0.875rem", color: "var(--text-secondary)", marginBottom: "0.5rem" }}>Wants to learn:</p>
                <p style={{ fontWeight: "600", color: "var(--primary-color)", marginBottom: "0.5rem" }}>{match.skill_name}</p>
                {match.skill_level && (
                  <span className={'badge badge-' + (
                    match.skill_level === "advanced" || match.skill_level === "Advanced" ? "success" :
                    match.skill_level === "intermediate" || match.skill_level === "Intermediate" ? "warning" :
                    match.skill_level === "beginner" || match.skill_level === "Beginner" ? "primary" : "secondary"
                  )}>
                    {match.skill_level}
                  </span>
                )}
              </div>

              {match.match_reason && (
                <div style={{ marginBottom: "1rem", padding: "0.75rem", backgroundColor: "rgba(99, 102, 241, 0.1)", borderRadius: "0.5rem", fontSize: "0.875rem" }}>
                  <span style={{ color: "var(--text-secondary)" }}>AI Reason: </span>
                  <span style={{ color: "var(--primary-color)", fontWeight: "500" }}>{match.match_reason}</span>
                </div>
              )}

              <div style={{ marginBottom: "1rem" }}>
                <div style={{ display: "flex", justifyContent: "space-between", marginBottom: "0.25rem" }}>
                  <span style={{ fontSize: "0.875rem", color: "var(--text-secondary)" }}>Match Score</span>
                  <span style={{ fontSize: "0.875rem", fontWeight: "600", color: match.similarity_score >= 80 ? "var(--success-color)" : match.similarity_score >= 60 ? "var(--warning-color)" : "var(--primary-color)" }}>
                    {match.similarity_score}%
                  </span>
                </div>
                <div style={{ width: "100%", height: "8px", backgroundColor: "var(--border-color)", borderRadius: "4px", overflow: "hidden" }}>
                  <div style={{ 
                    width: match.similarity_score + '%', 
                    height: "100%", 
                    backgroundColor: match.similarity_score >= 80 ? "var(--success-color)" : match.similarity_score >= 60 ? "var(--warning-color)" : "var(--primary-color)",
                    transition: "width 0.3s ease"
                  }}></div>
                </div>
              </div>

              <button className="btn btn-primary" style={{ width: "100%" }}>Start Chat</button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};

export default Matches;
