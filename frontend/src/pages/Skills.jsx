import { useEffect, useState, useRef } from "react";
import api from "../api/api.js";
import { useLanguage } from "../context/LanguageContext.jsx";

const Skills = () => {
  const [skills, setSkills] = useState([]);
  const [showForm, setShowForm] = useState(false);
  const [formData, setFormData] = useState({
    skill_name: "",
    type: "HAS"
  });
  
  // Quiz state
  const [quizStep, setQuizStep] = useState(0); // 0: hidden, 1: description, 2: question, 3: result
  const [descriptionData, setDescriptionData] = useState({
    description: "",
    experience_years: ""
  });
  const [currentQuestion, setCurrentQuestion] = useState(null);
  const [answer, setAnswer] = useState("");
  const [quizResult, setQuizResult] = useState(null);
  const [loading, setLoading] = useState(false);
  const [cheatWarning, setCheatWarning] = useState(null);
  const [pasteCount, setPasteCount] = useState(0);
  
  const answerRef = useRef(null);
  const { t, language } = useLanguage();
  const isAr = language === "ar";

  useEffect(() => {
    fetchSkills();
  }, []);

  // Anti-cheat: Detect tab switch
  useEffect(() => {
    if (quizStep === 2) {
      const handleVisibilityChange = () => {
        if (document.hidden) {
          handleCheatDetected("tab_switch");
        }
      };
      
      const handleBlur = () => {
        handleCheatDetected("window_blur");
      };
      
      document.addEventListener("visibilitychange", handleVisibilityChange);
      window.addEventListener("blur", handleBlur);
      
      return () => {
        document.removeEventListener("visibilitychange", handleVisibilityChange);
        window.removeEventListener("blur", handleBlur);
      };
    }
  }, [quizStep]);

  // Anti-cheat: Detect paste
  useEffect(() => {
    if (quizStep === 2 && answerRef.current) {
      const textarea = answerRef.current;
      
      const handlePaste = (e) => {
        e.preventDefault();
        const newCount = pasteCount + 1;
        setPasteCount(newCount);
        
        if (newCount >= 2) {
          handleCheatDetected("paste");
          return;
        }
        
        // Insert plain text only (strip formatting)
        const text = (e.clipboardData || window.clipboardData).getData("text");
        const start = textarea.selectionStart;
        const end = textarea.selectionEnd;
        const value = textarea.value;
        textarea.value = value.substring(0, start) + text + value.substring(end);
        textarea.selectionStart = textarea.selectionEnd = start + text.length;
        
        setCheatWarning(isAr 
          ? "تحذير: تم كشف لصق نص. اللصق مرة أخرى سيلغي الامتحان." 
          : "Warning: Paste detected. Pasting again will cancel the exam.");
        
        setTimeout(() => setCheatWarning(null), 3000);
      };
      
      textarea.addEventListener("paste", handlePaste);
      return () => textarea.removeEventListener("paste", handlePaste);
    }
  }, [quizStep, pasteCount]);

  const handleCheatDetected = (reason) => {
    console.log("Cheat detected:", reason);
    setCheatWarning(null);
    setPasteCount(0);
    setQuizStep(0);
    setAnswer("");
    setCurrentQuestion(null);
    alert(isAr 
      ? "تم إلغاء الامتحان! تم كشف محاولة غش (تبديل التاب أو لصق نص). ابدأ من جديد." 
      : "Exam cancelled! Cheat attempt detected (tab switch or paste). Start over.");
  };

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
    
    if (formData.type === "WANTS") {
      addSkillToDatabase(null);
    } else {
      setQuizStep(1);
    }
  };

  const handleDescriptionSubmit = async (e) => {
    e.preventDefault();
    setLoading(true);
    
    try {
      const response = await api.post("/assessment/question", {
        skill_name: formData.skill_name,
        ...descriptionData
      });
      
      setCurrentQuestion(response.data.question);
      setQuizStep(2);
      setPasteCount(0);
      setAnswer("");
    } catch (error) {
      console.error("Failed to generate question:", error);
      alert(isAr ? "فشل توليد السؤال" : "Failed to generate question");
    } finally {
      setLoading(false);
    }
  };

  const handleAnswerSubmit = async (e) => {
    e.preventDefault();
    
    if (answer.trim().length < 20) {
      alert(isAr 
        ? "الإجابة قصيرة جداً. اكتب إجابة مفصلة (20 حرف على الأقل)." 
        : "Answer too short. Write a detailed answer (at least 20 characters).");
      return;
    }
    
    setLoading(true);
    
    try {
      const response = await api.post("/assessment/evaluate", {
        skill_name: formData.skill_name,
        ...descriptionData,
        question: currentQuestion.question,
        answer: answer
      });
      
      const evaluation = response.data.evaluation;
      setQuizResult(evaluation);
      setQuizStep(3);
      
      // Save skill with determined level after showing result
      setTimeout(async () => {
        try {
          await addSkillToDatabase(evaluation.level);
          resetQuiz();
        } catch (error) {
          console.error("Failed to save skill:", error);
        }
      }, 3000);
      
    } catch (error) {
      console.error("Evaluation failed:", error);
      alert(isAr ? "فشل التقييم" : "Evaluation failed");
    } finally {
      setLoading(false);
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
      await fetchSkills();
    } catch (error) {
      console.error("Failed to add skill:", error);
      throw error;
    }
  };

  const resetQuiz = () => {
    setQuizStep(0);
    setDescriptionData({ description: "", experience_years: "" });
    setCurrentQuestion(null);
    setAnswer("");
    setQuizResult(null);
    setCheatWarning(null);
    setPasteCount(0);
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
      advanced: "10b981",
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
                   {isAr ? "اختبار تقني مطلوب" : "Technical Quiz Required"}
                </p>
                <p style={{ fontSize: "0.85rem", color: "var(--text-secondary)", marginBottom: "0.5rem" }}>
                  {isAr 
                    ? "سيتم اختبارك بسؤال تقني لتحديد مستواك الحقيقي"
                    : "You will be tested with a technical question to determine your actual level"}
                </p>
                <p style={{ fontSize: "0.8rem", color: "var(--danger-color)" }}>
                  ⚠️ {isAr 
                    ? "تحذير: تبديل التاب أو لصق نص سيلغي الامتحان فوراً"
                    : "Warning: Tab switch or paste will immediately cancel the exam"}
                </p>
              </div>
            )}

            <button type="submit" className="btn btn-primary">
              {isAr ? "متابعة" : "Continue"}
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

      {skills.length === 0 && !showForm && quizStep === 0 && (
        <div style={{ textAlign: "center", padding: "3rem", color: "var(--text-secondary)" }}>
          <p style={{ fontSize: "1.25rem", marginBottom: "1rem" }}>{t("noSkills")}</p>
          <p>{t("noSkillsDesc")}</p>
        </div>
      )}

      {/* Quiz Modal - Multi-step */}
      {quizStep > 0 && (
        <div style={{
          position: "fixed",
          top: 0,
          left: 0,
          right: 0,
          bottom: 0,
          backgroundColor: "rgba(0, 0, 0, 0.7)",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          zIndex: 1000,
          padding: "1rem"
        }}>
          <div className="card" style={{ maxWidth: "600px", width: "100%", maxHeight: "90vh", overflowY: "auto" }}>
            
            {/* Cheat Warning Banner */}
            {cheatWarning && (
              <div style={{
                padding: "1rem",
                backgroundColor: "rgba(239, 68, 68, 0.1)",
                color: "var(--danger-color)",
                borderRadius: "0.5rem",
                marginBottom: "1rem",
                border: "1px solid var(--danger-color)",
                fontWeight: "600",
                textAlign: "center"
              }}>
                ⚠️ {cheatWarning}
              </div>
            )}

            {/* Progress Indicator */}
            <div style={{ display: "flex", justifyContent: "center", gap: "0.5rem", marginBottom: "1.5rem" }}>
              {[1, 2, 3].map(step => (
                <div key={step} style={{
                  width: "40px",
                  height: "4px",
                  borderRadius: "2px",
                  backgroundColor: quizStep >= step ? "var(--primary-color)" : "var(--border-color)"
                }}></div>
              ))}
            </div>

            {/* Step 1: Description */}
            {quizStep === 1 && (
              <>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "1rem" }}>
                  <h2 style={{ fontSize: "1.5rem" }}>
                    {isAr ? "📝 الخطوة 1: صف خبرتك" : " Step 1: Describe Your Experience"}
                  </h2>
                  <button onClick={resetQuiz} style={{ background: "none", border: "none", fontSize: "1.5rem", cursor: "pointer" }}>✕</button>
                </div>

                <p style={{ color: "var(--text-secondary)", marginBottom: "1.5rem" }}>
                  {isAr 
                    ? `أخبرنا عن خبرتك في ${formData.skill_name}`
                    : `Tell us about your experience with ${formData.skill_name}`}
                </p>

                <form onSubmit={handleDescriptionSubmit}>
                  <div className="form-group">
                    <label className="label">{isAr ? "سنوات الخبرة" : "Years of Experience"}</label>
                    <input
                      type="number"
                      className="input"
                      value={descriptionData.experience_years}
                      onChange={(e) => setDescriptionData({ ...descriptionData, experience_years: e.target.value })}
                      min="0"
                      max="50"
                      step="0.5"
                      required
                      placeholder="2"
                    />
                  </div>

                  <div className="form-group">
                    <label className="label">{isAr ? "صف خبرتك ومشاريعك" : "Describe your experience and projects"}</label>
                    <textarea
                      className="input"
                      value={descriptionData.description}
                      onChange={(e) => setDescriptionData({ ...descriptionData, description: e.target.value })}
                      rows={5}
                      required
                      placeholder={isAr
                        ? "مثال: عملت على مشاريع تحليل بيانات باستخدام Python وpandas لمدة سنتين..."
                        : "e.g., I worked on data analysis projects using Python and pandas for 2 years..."}
                    />
                  </div>

                  <button type="submit" className="btn btn-primary" style={{ width: "100%" }} disabled={loading}>
                    {loading 
                      ? (isAr ? "جاري توليد السؤال..." : "Generating question...") 
                      : (isAr ? "التالي: السؤال التقني →" : "Next: Technical Question →")}
                  </button>
                </form>
              </>
            )}

            {/* Step 2: Technical Question */}
            {quizStep === 2 && currentQuestion && (
              <>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "1rem" }}>
                  <h2 style={{ fontSize: "1.5rem" }}>
                    {isAr ? " السؤال التقني" : "🎯 Technical Question"}
                  </h2>
                  <button onClick={resetQuiz} style={{ background: "none", border: "none", fontSize: "1.5rem", cursor: "pointer" }}>✕</button>
                </div>

                <div style={{
                  padding: "1.5rem",
                  backgroundColor: "rgba(99, 102, 241, 0.1)",
                  borderRadius: "0.5rem",
                  marginBottom: "1rem",
                  borderLeft: "4px solid var(--primary-color)"
                }}>
                  <div style={{ display: "flex", gap: "0.5rem", marginBottom: "0.75rem" }}>
                    <span className="badge badge-primary">{currentQuestion.topic}</span>
                    <span className="badge badge-warning">{currentQuestion.difficulty}</span>
                  </div>
                  <p style={{ fontSize: "1.1rem", fontWeight: "600", lineHeight: "1.6" }}>
                    {currentQuestion.question}
                  </p>
                </div>

                <div style={{
                  padding: "0.75rem",
                  backgroundColor: "rgba(239, 68, 68, 0.05)",
                  borderRadius: "0.5rem",
                  marginBottom: "1rem",
                  fontSize: "0.85rem",
                  color: "var(--danger-color)",
                  border: "1px dashed var(--danger-color)"
                }}>
                  ️ {isAr 
                    ? "لا تقم بتبديل التاب أو لصق نص. الإجابة يجب أن تكون من كتابتك."
                    : "Do not switch tabs or paste text. Answer must be in your own words."}
                </div>

                <form onSubmit={handleAnswerSubmit}>
                  <div className="form-group">
                    <label className="label">{isAr ? "إجابتك" : "Your Answer"}</label>
                    <textarea
                      ref={answerRef}
                      className="input"
                      value={answer}
                      onChange={(e) => setAnswer(e.target.value)}
                      rows={6}
                      required
                      placeholder={isAr
                        ? "اكتب إجابتك هنا بالتفصيل..."
                        : "Write your detailed answer here..."}
                      style={{ fontFamily: "monospace" }}
                    />
                    <p style={{ fontSize: "0.8rem", color: "var(--text-secondary)", marginTop: "0.5rem" }}>
                      {answer.length} {isAr ? "حرف" : "characters"} 
                      {answer.length < 20 && ` (${isAr ? "20 حرف على الأقل مطلوب" : "20 characters minimum required"})`}
                    </p>
                  </div>

                  <button 
                    type="submit" 
                    className="btn btn-primary" 
                    style={{ width: "100%" }} 
                    disabled={loading || answer.trim().length < 20}
                  >
                    {loading 
                      ? (isAr ? "جاري التقييم..." : "Evaluating...") 
                      : (isAr ? "📤 إرسال الإجابة" : "📤 Submit Answer")}
                  </button>
                </form>
              </>
            )}

            {/* Step 3: Result */}
            {quizStep === 3 && quizResult && (
              <div style={{ textAlign: "center", padding: "1rem" }}>
                <div style={{ fontSize: "4rem", marginBottom: "1rem" }}>
                  {quizResult.correct ? "✅" : "️"}
                </div>
                <h2 style={{ fontSize: "1.5rem", marginBottom: "0.5rem" }}>
                  {isAr ? "تم التقييم!" : "Assessment Complete!"}
                </h2>
                <p style={{ color: "var(--text-secondary)", marginBottom: "1.5rem" }}>{formData.skill_name}</p>

                <div style={{
                  padding: "1.5rem",
                  backgroundColor: "var(--bg-tertiary)",
                  borderRadius: "0.5rem",
                  marginBottom: "1rem"
                }}>
                  <p style={{ fontSize: "0.9rem", color: "var(--text-secondary)", marginBottom: "0.5rem" }}>
                    {isAr ? "مستواك المحدد" : "Your Determined Level"}
                  </p>
                  <span
                    className="badge"
                    style={{
                      fontSize: "1.5rem",
                      padding: "0.75rem 1.5rem",
                      backgroundColor: getLevelColor(quizResult.level),
                      color: "white",
                      textTransform: "capitalize",
                      display: "inline-block",
                      marginBottom: "0.5rem"
                    }}
                  >
                    {t(quizResult.level)}
                  </span>
                  <p style={{ fontSize: "0.85rem", color: "var(--text-secondary)" }}>
                    {isAr ? "النتيجة" : "Score"}: {quizResult.score}/100
                  </p>
                </div>

                {quizResult.feedback && (
                  <div style={{
                    padding: "1rem",
                    backgroundColor: "rgba(99, 102, 241, 0.1)",
                    borderRadius: "0.5rem",
                    marginBottom: "1rem",
                    textAlign: "left"
                  }}>
                    <p style={{ fontSize: "0.85rem", fontWeight: "600", marginBottom: "0.5rem" }}>
                      {isAr ? "ملاحظات التقييم" : "Feedback"}:
                    </p>
                    <p style={{ fontSize: "0.9rem" }}>{quizResult.feedback}</p>
                  </div>
                )}

                {quizResult.justification && (
                  <div style={{
                    padding: "1rem",
                    backgroundColor: "var(--bg-tertiary)",
                    borderRadius: "0.5rem",
                    marginBottom: "1rem",
                    textAlign: "left"
                  }}>
                    <p style={{ fontSize: "0.85rem", fontWeight: "600", marginBottom: "0.5rem" }}>
                      {isAr ? "التبرير" : "Justification"}:
                    </p>
                    <p style={{ fontSize: "0.9rem" }}>{quizResult.justification}</p>
                  </div>
                )}

                <p style={{ color: "var(--success-color)", fontWeight: "600" }}>
                  {isAr ? "✓ جاري حفظ المهارة..." : "✓ Saving skill..."}
                </p>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};

export default Skills;
