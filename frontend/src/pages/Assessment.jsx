import { useState } from "react";
import api from "../api/api.js";

const Assessment = () => {
  const [skillName, setSkillName] = useState("");
  const [description, setDescription] = useState("");
  const [assessment, setAssessment] = useState(null);
  const [loading, setLoading] = useState(false);

  const handleSubmit = async (e) => {
    e.preventDefault();
    setLoading(true);
    try {
      const response = await api.post("/assessment", { skill_name: skillName, description });
      setAssessment(response.data.assessment);
    } catch (error) { console.error("Assessment failed:", error); }
    finally { setLoading(false); }
  };

  return (
    <div className="container" style={{ padding: "2rem 1rem" }}>
      <h1 style={{ fontSize: "2rem", marginBottom: "0.5rem" }}>AI Skill Assessment</h1>
      <p style={{ color: "var(--text-secondary)", marginBottom: "2rem" }}>Get an AI-powered assessment of your skill level</p>
      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "2rem" }}>
        <div className="card">
          <h2 style={{ fontSize: "1.5rem", marginBottom: "1.5rem" }}>Enter Skill Details</h2>
          <form onSubmit={handleSubmit}>
            <div className="form-group">
              <label className="label">Skill Name</label>
              <input type="text" className="input" value={skillName} onChange={(e) => setSkillName(e.target.value)} placeholder="e.g., React, Python" required />
            </div>
            <div className="form-group">
              <label className="label">Description</label>
              <textarea className="input" value={description} onChange={(e) => setDescription(e.target.value)} rows={6} placeholder="Describe your experience..." required />
            </div>
            <button type="submit" className="btn btn-primary" style={{ width: "100%" }} disabled={loading}>{loading ? "Assessing..." : "Get Assessment"}</button>
          </form>
        </div>
        <div className="card">
          <h2 style={{ fontSize: "1.5rem", marginBottom: "1.5rem" }}>Assessment Result</h2>
          {!assessment ? (
            <div style={{ padding: "2rem", textAlign: "center", color: "var(--text-secondary)" }}>
              <p style={{ fontSize: "3rem", marginBottom: "1rem" }}>AI</p>
              <p>Submit your skill details to get an AI assessment</p>
            </div>
          ) : (
            <div>
              <pre style={{ whiteSpace: "pre-wrap", wordWrap: "break-word", padding: "1rem", backgroundColor: "var(--bg-secondary)", borderRadius: "0.5rem", fontSize: "0.875rem" }}>{assessment}</pre>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

export default Assessment;
