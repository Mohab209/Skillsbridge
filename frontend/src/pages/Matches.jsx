import { useEffect, useState } from "react";
import api from "../api/api.js";

const Matches = () => {
  const [matches, setMatches] = useState([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => { fetchMatches(); }, []);

  const fetchMatches = async () => {
    try {
      const response = await api.get("/match");
      setMatches(response.data.matches || []);
    } catch (error) { console.error("Failed to fetch matches:", error); }
    finally { setLoading(false); }
  };

  if (loading) return <div className="container" style={{ padding: "2rem 1rem", textAlign: "center" }}><p>Loading matches...</p></div>;

  return (
    <div className="container" style={{ padding: "2rem 1rem" }}>
      <h1 style={{ fontSize: "2rem", marginBottom: "2rem" }}>Skill Matches</h1>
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
                  {match.name?.charAt(0).toUpperCase()}
                </div>
                <div>
                  <h3 style={{ fontSize: "1.25rem", marginBottom: "0.25rem" }}>{match.name}</h3>
                  <p style={{ color: "var(--text-secondary)", fontSize: "0.875rem" }}>{match.email}</p>
                </div>
              </div>
              <div style={{ padding: "1rem", backgroundColor: "var(--bg-secondary)", borderRadius: "0.5rem", marginBottom: "1rem" }}>
                <p style={{ fontSize: "0.875rem", color: "var(--text-secondary)", marginBottom: "0.5rem" }}>Matching Skill:</p>
                <p style={{ fontWeight: "600", color: "var(--primary-color)" }}>{match.skill_name}</p>
                <span className="badge badge-primary" style={{ marginTop: "0.5rem" }}>{match.skill_level}</span>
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
