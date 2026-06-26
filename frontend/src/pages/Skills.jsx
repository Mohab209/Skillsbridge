import { useEffect, useState } from "react";
import api from "../api/api.js";

const Skills = () => {
  const [skills, setSkills] = useState([]);
  const [showForm, setShowForm] = useState(false);
  const [formData, setFormData] = useState({ skill_name: "", skill_level: "Intermediate", description: "", category: "" });

  useEffect(() => { fetchSkills(); }, []);

  const fetchSkills = async () => {
    try {
      const response = await api.get("/user-skills");
      setSkills(response.data.skills || []);
    } catch (error) { console.error("Failed to fetch skills:", error); }
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    try {
      await api.post("/user-skills", formData);
      setShowForm(false);
      setFormData({ skill_name: "", skill_level: "Intermediate", description: "", category: "" });
      fetchSkills();
    } catch (error) { console.error("Failed to add skill:", error); }
  };

  const handleDelete = async (id) => {
    if (!confirm("Are you sure?")) return;
    try { await api.delete('/user-skills/' + id); fetchSkills(); }
    catch (error) { console.error("Failed to delete skill:", error); }
  };

  return (
    <div className="container" style={{ padding: "2rem 1rem" }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "2rem" }}>
        <h1 style={{ fontSize: "2rem" }}>My Skills</h1>
        <button onClick={() => setShowForm(!showForm)} className="btn btn-primary">{showForm ? "Cancel" : "+ Add Skill"}</button>
      </div>
      {showForm && (
        <div className="card" style={{ marginBottom: "2rem" }}>
          <h2 style={{ fontSize: "1.5rem", marginBottom: "1.5rem" }}>Add New Skill</h2>
          <form onSubmit={handleSubmit}>
            <div className="form-group">
              <label className="label">Skill Name</label>
              <input type="text" className="input" value={formData.skill_name} onChange={(e) => setFormData({ ...formData, skill_name: e.target.value })} required />
            </div>
            <div className="form-group">
              <label className="label">Skill Level</label>
              <select className="input" value={formData.skill_level} onChange={(e) => setFormData({ ...formData, skill_level: e.target.value })}>
                <option value="Beginner">Beginner</option>
                <option value="Intermediate">Intermediate</option>
                <option value="Advanced">Advanced</option>
                <option value="Expert">Expert</option>
              </select>
            </div>
            <div className="form-group">
              <label className="label">Category</label>
              <input type="text" className="input" value={formData.category} onChange={(e) => setFormData({ ...formData, category: e.target.value })} placeholder="e.g., Programming, Design" />
            </div>
            <div className="form-group">
              <label className="label">Description</label>
              <textarea className="input" value={formData.description} onChange={(e) => setFormData({ ...formData, description: e.target.value })} rows={4} placeholder="Describe your experience..." />
            </div>
            <button type="submit" className="btn btn-primary">Add Skill</button>
          </form>
        </div>
      )}
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(300px, 1fr))", gap: "1.5rem" }}>
        {skills.map((skill) => (
          <div key={skill.id} className="card">
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "start", marginBottom: "1rem" }}>
              <h3 style={{ fontSize: "1.25rem", marginBottom: "0.5rem" }}>{skill.skill_name}</h3>
              <span className={'badge badge-' + (skill.skill_level === "Expert" ? "success" : skill.skill_level === "Advanced" ? "primary" : skill.skill_level === "Intermediate" ? "warning" : "secondary")}>{skill.skill_level}</span>
            </div>
            {skill.category && <p style={{ color: "var(--text-secondary)", fontSize: "0.875rem", marginBottom: "0.5rem" }}>Category: {skill.category}</p>}
            {skill.description && <p style={{ color: "var(--text-secondary)", marginBottom: "1rem" }}>{skill.description}</p>}
            <button onClick={() => handleDelete(skill.id)} className="btn btn-secondary" style={{ width: "100%", backgroundColor: "rgba(239, 68, 68, 0.1)", color: "var(--danger-color)", border: "none" }}>Delete</button>
          </div>
        ))}
      </div>
      {skills.length === 0 && !showForm && (
        <div style={{ textAlign: "center", padding: "3rem", color: "var(--text-secondary)" }}>
          <p style={{ fontSize: "1.25rem", marginBottom: "1rem" }}>No skills yet</p>
          <p>Click "Add Skill" to get started!</p>
        </div>
      )}
    </div>
  );
};

export default Skills;
