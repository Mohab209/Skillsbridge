import { useEffect, useState } from "react";
import api from "../api/api.js";
import { useLanguage } from "../context/LanguageContext.jsx";

const Skills = () => {
  const [skills, setSkills] = useState([]);
  const [showForm, setShowForm] = useState(false);
  const [formData, setFormData] = useState({
    skill_name: "",
    type: "HAS"
  });
  const [showAssessment, setShowAssessment] = useState(false);
  const [assessmentData, setAssessmentData] = useState({
    description: "",
    experience_years: "",
    projects: ""
  });
  const [assessing, setAssessing] = useState(false);
  const [assessmentResult, setAssessmentResult] = useState(null);
  const { t, language } = useLanguage();

  const isAr = language === "ar";

  useEffect(() => {
    fetchSkills();
  }, []);

  const fetchSkills = async () => {
    try {
      const response = await api.get("/user-skills");
      setSkills(response.data.skills || []);
    } catch (error) {
      console.error("Failed to fetch skills:", error);
    }
  };

  const handleAddSkill = (e) => {
    e.preventDefault();
    
    // If WANTS, add directly
    if (formData.type === "WANTS") {
      addSkillToDatabase(null);
    } else {
      // If HAS, show assessment modal FIRST
      setShowAssessment(true);
    }
  };

  const addSkillToDatabase = async (level) => {
    try {
      const payload = {
        skill_name: formData.skill_name,
        type: formData.type,
        skill_level: level
      };
      
      await api.post("/user-skills", payload);
      
      setShowForm(false);
      setFormData({ skill_name: "", type: "HAS" });
      fetchSkills();
    } catch (error) {
      console.error("Failed to add skill:", error);
      alert(isAr ? "فشل إضافة المهارة" : "Failed to add skill");
    }
  };

  const handleAssessmentSubmit = async (e) => {
    e.preventDefault();
    setAssessing(true);
    
    try {
      // First, call AI assessment
      const assessmentResponse = await api.post("/assessment", {
        skill_name: formData.skill_name,
        ...assessmentData
      });
      
      const determinedLevel = assessmentResponse.data.assessment.level;
      setAssessmentResult(assessmentResponse.data.assessment);
      
      // Then add skill with the determined level
      await addSkillToDatabase(determinedLevel);
      
      setShowAssessment(false);
      setAssessmentData({ description: "", experience_years: "", projects: "" });
      setAssessmentResult(null);
    } catch (error) {
      console.error("Assessment failed:", error);
      alert(isAr ? "فشل التقييم" : "Assessment failed");
    } finally {
      setAssessing(false);
    }
  };

  const handleDelete = async (id) => {
    if (!confirm(isAr ? "هل أنت متأكد؟" : "Are you sure?")) return;
    try {
      await api.delete("/user-skills/" + id);
      fetchSkills();
    } catch (error) {
      console.error("Failed to delete:", error);
    }
  };

  const getTypeBadge = (type) => {
    if (type === "HAS") {
      return <span className="badge badge-success">{t("iHave")}</span>;
    }
    return <span className="badge badge-warning">{t("iWant")}</span>;
  };

  const getLevelBadge = (level) => {
    if (!level) return null;
    
    const levelMap = {
      beginner: "primary",
      intermediate: "warning",
      advanced: "success",
      expert: "danger"
    };
    const color = levelMap[level.toLowerCase()] || "secondary";
    return <span className={"badge badge-" + color}>{t(level.toLowerCase())}</span>;
  };

  const getLevelColor = (level) => {
    const colors = {
      beginner: "#3b82f6",
      intermediate: "#f59e0b",
      advanced: "#10b981",
      expert: "#ef4444"
    };
    return colors[level] || "#6b7280";
  };

  return (
    <div className="container" style={{ padding: "2rem 1rem" }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "2rem", flexWrap: "wrap", gap: "1rem" }}>
        <h1 style={{ fontSize: "2rem" }}>{t("skills")}</h1>
        <button onClick={() => setShowForm(!showForm)} className="btn btn-primary">
          {showForm ? "✕" : "+ " + t("addSkill")}
        </button>
      </div>

      {showForm && (
        <div className="card" style={{ marginBottom: "2rem" }}>
          <h2 style={{ fontSize: "1.5rem", marginBottom: "1.5rem" }}>{t("addSkill")}</h2>
          <form onSubmit={handleAddSkill}>
            <div className="form-group">
              <label className="label">{t("skillName")}</label>
              <input
                type="text"
                className="input"
                value={formData.skill_name}
                onChange={(e) => setFormData({ ...formData, skill_name: e.target.value })}
                required
              />
            </div>

            <div className="form-group">
              <label className="label">{t("type")}</label>
              <select
                className="input"
                value={formData.type}
                onChange={(e) => setFormData({ ...formData, type: e.target.value })}
              >
                <option value="HAS">{t("iHave")}</option>
                <option value="WANTS">{t("iWant")}</option>
              </select>
            </div>

            {formData.type === "HAS" && (
              <div style={{ padding: "1rem", backgroundColor: "rgba(99, 102, 241, 0.1)", borderRadius: "0.5rem", marginBottom: "1rem", borderLeft: "4px solid var(--primary-color)" }}>
                <p style={{ fontSize: "0.9rem", color: "var(--primary-color)", fontWeight: "600", marginBottom: "0.5rem" }}>
                  🤖 {isAr ? "تقييم الذكاء الاصطناعي مطلوب" : "AI Assessment Required"}
                </p>
                <p style={{ fontSize: "0.85rem", color: "var(--text-secondary)" }}>
                  {isAr 
                    ? "بعد الضغط على إضافة، سيُطلب منك وصف خبرتك لتحديد مستواك"
                    : "After clicking Add, you will be asked to describe your experience to determine your level"}
                </p>
              </div>
            )}

            <button type="submit" className="btn btn-primary">
              {isAr ? "إضافة المهارة" : "Add Skill"}
            </button>
          </form>
        </div>
      )}

      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(300px, 1fr))", gap: "1.5rem" }}>
        {skills.map((skill) => (
          <div key={skill.id} className="card">
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "start", marginBottom: "1rem", gap: "0.5rem", flexWrap: "wrap" }}>
              <h3 style={{ fontSize: "1.25rem", flex: 1 }}>{skill.skill_name}</h3>
              {getTypeBadge(skill.type)}
            </div>

            <div style={{ marginBottom: "1rem", display: "flex", gap: "0.5rem", flexWrap: "wrap", alignItems: "center" }}>
              {getLevelBadge(skill.skill_level)}
            </div>

            <button
              onClick={() => handleDelete(skill.id)}
              className="btn btn-secondary"
              style={{ width: "100%", backgroundColor: "rgba(239, 68, 68, 0.1)", color: "var(--danger-color)", border: "none" }}
            >
              {t("delete")}
            </button>
          </div>
        ))}
      </div>

      {skills.length === 0 && !showForm && (
        <div style={{ textAlign: "center", padding: "3rem", color: "var(--text-secondary)" }}>
          <p style={{ fontSize: "1.25rem", marginBottom: "1rem" }}>{t("noSkills")}</p>
          <p>{t("noSkillsDesc")}</p>
        </div>
      )}

      {/* AI Assessment Modal - Shows BEFORE adding skill */}
      {showAssessment && (
        <div style={{
          position: "fixed",
          top: 0,
          left: 0,
          right: 0,
          bottom: 0,
          backgroundColor: "rgba(0, 0, 0, 0.5)",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          zIndex: 1000,
          padding: "1rem"
        }}>
          <div className="card" style={{ maxWidth: "500px", width: "100%", maxHeight: "90vh", overflowY: "auto" }}>
            {assessmentResult ? (
              <>
                <div style={{ textAlign: "center", marginBottom: "1.5rem" }}>
                  <div style={{ fontSize: "4rem", marginBottom: "1rem" }}>🎯</div>
                  <h2 style={{ fontSize: "1.5rem", marginBottom: "0.5rem" }}>
                    {isAr ? "تم تقييم مستواك!" : "Your Level Has Been Assessed!"}
                  </h2>
                  <p style={{ color: "var(--text-secondary)" }}>{formData.skill_name}</p>
                </div>

                <div style={{
                  padding: "1.5rem",
                  backgroundColor: "var(--bg-tertiary)",
                  borderRadius: "0.5rem",
                  textAlign: "center",
                  marginBottom: "1.5rem"
                }}>
                  <p style={{ fontSize: "0.9rem", color: "var(--text-secondary)", marginBottom: "0.5rem" }}>
                    {isAr ? "مستواك المقترح" : "Your Assessed Level"}
                  </p>
                  <span
                    className="badge"
                    style={{
                      fontSize: "1.5rem",
                      padding: "0.75rem 1.5rem",
                      backgroundColor: getLevelColor(assessmentResult.level),
                      color: "white",
                      textTransform: "capitalize"
                    }}
                  >
                    {t(assessmentResult.level)}
                  </span>
                  <p style={{ fontSize: "0.8rem", color: "var(--text-secondary)", marginTop: "0.5rem" }}>
                    {isAr ? "ثقة التقييم" : "Confidence"}: {assessmentResult.confidence}%
                  </p>
                </div>

                {assessmentResult.justification && (
                  <div style={{
                    padding: "1rem",
                    backgroundColor: "rgba(99, 102, 241, 0.1)",
                    borderRadius: "0.5rem",
                    marginBottom: "1.5rem"
                  }}>
                    <p style={{ fontSize: "0.85rem", color: "var(--text-secondary)", marginBottom: "0.5rem", fontWeight: "600" }}>
                      {isAr ? "التبرير" : "Justification"}:
                    </p>
                    <p style={{ fontSize: "0.9rem" }}>{assessmentResult.justification}</p>
                  </div>
                )}

                <button
                  onClick={() => {
                    setShowAssessment(false);
                    setAssessmentData({ description: "", experience_years: "", projects: "" });
                    setAssessmentResult(null);
                  }}
                  className="btn btn-primary"
                  style={{ width: "100%" }}
                >
                  {isAr ? "إغلاق" : "Close"}
                </button>
              </>
            ) : (
              <>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "1.5rem" }}>
                  <h2 style={{ fontSize: "1.5rem" }}>
                    {isAr ? "🤖 تقييم المستوى" : "🤖 AI Skill Assessment"}
                  </h2>
                  <button
                    onClick={() => {
                      setShowAssessment(false);
                      setShowForm(false);
                      setAssessmentData({ description: "", experience_years: "", projects: "" });
                    }}
                    style={{ background: "none", border: "none", fontSize: "1.5rem", cursor: "pointer", color: "var(--text-secondary)" }}
                  >
                    ✕
                  </button>
                </div>

                <p style={{ color: "var(--text-secondary)", marginBottom: "1.5rem", fontSize: "0.9rem" }}>
                  {isAr
                    ? "صف خبرتك في " + formData.skill_name + " وسيحدد الذكاء الاصطناعي مستواك"
                    : "Describe your experience with " + formData.skill_name + " and AI will determine your level"}
                </p>

                <form onSubmit={handleAssessmentSubmit}>
                  <div className="form-group">
                    <label className="label">
                      {isAr ? "صف خبرتك ومهاراتك" : "Describe your experience and skills"}
                    </label>
                    <textarea
                      className="input"
                      value={assessmentData.description}
                      onChange={(e) => setAssessmentData({ ...assessmentData, description: e.target.value })}
                      rows={4}
                      required
                      placeholder={isAr
                        ? "مثال: أستخدم Python منذ سنتين في تحليل البيانات وأعمل مع pandas وnumpy..."
                        : "e.g., I have been using Python for 2 years in data analysis, working with pandas and numpy..."}
                    />
                  </div>

                  <div className="form-group">
                    <label className="label">
                      {isAr ? "سنوات الخبرة" : "Years of Experience"}
                    </label>
                    <input
                      type="number"
                      className="input"
                      value={assessmentData.experience_years}
                      onChange={(e) => setAssessmentData({ ...assessmentData, experience_years: e.target.value })}
                      min="0"
                      max="50"
                      step="0.5"
                      placeholder="2"
                    />
                  </div>

                  <div className="form-group">
                    <label className="label">
                      {isAr ? "مشاريع بارزة (اختياري)" : "Notable Projects (optional)"}
                    </label>
                    <textarea
                      className="input"
                      value={assessmentData.projects}
                      onChange={(e) => setAssessmentData({ ...assessmentData, projects: e.target.value })}
                      rows={3}
                      placeholder={isAr
                        ? "اذكر أي مشاريع قمت بها..."
                        : "Mention any projects you have worked on..."}
                    />
                  </div>

                  <button
                    type="submit"
                    className="btn btn-primary"
                    style={{ width: "100%" }}
                    disabled={assessing}
                  >
                    {assessing
                      ? (isAr ? "جاري التقييم..." : "Assessing...")
                      : (isAr ? "🤖 ابدأ التقييم" : "🤖 Start Assessment")}
                  </button>
                </form>
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
};

export default Skills;
