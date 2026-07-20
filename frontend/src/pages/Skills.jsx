import { useEffect, useState, useRef } from "react";
import api from "../api/api.js";
import analytics from "../analytics.js";
import { useLanguage } from "../context/LanguageContext.jsx";

const Skills = () => {
  const [skills, setSkills] = useState([]);
  const [showForm, setShowForm] = useState(false);
  const [formData, setFormData] = useState({ skill_name: "", type: "HAS" });
  
  const [quizStep, setQuizStep] = useState(0);
  const [quizQuestions, setQuizQuestions] = useState([]);
  const [currentQuestionIndex, setCurrentQuestionIndex] = useState(0);
  const [answers, setAnswers] = useState([]);
  const [currentAnswer, setCurrentAnswer] = useState("");
  const [mcqSelection, setMcqSelection] = useState("");
  const [trueFalseSelection, setTrueFalseSelection] = useState("");
  const [loading, setLoading] = useState(false);
  const [cheatWarning, setCheatWarning] = useState(null);
  const [pasteCount, setPasteCount] = useState(0);
  const [quizResult, setQuizResult] = useState(null);
  const [skillSaved, setSkillSaved] = useState(false);
  const [showAnswerReview, setShowAnswerReview] = useState(false);
  
  const answerRef = useRef(null);
  const { t, language } = useLanguage();
  const isAr = language === "ar";

  const cleanAnswer = (answer) => {
    if (!answer) return "";
    const str = String(answer).trim().toUpperCase();
    const match = str.match(/[A-D]/);
    return match ? match[0] : str;
  };

  const cleanTrueFalse = (answer) => {
    if (typeof answer === "boolean") return answer;
    const str = String(answer).trim().toLowerCase();
    return str === "true" || str === "1" || str === "yes";
  };

  useEffect(() => {
    fetchSkills();
  }, []);

  useEffect(() => {
    if (quizStep >= 1) {
      const handleVisibilityChange = () => {
        if (document.hidden) handleCheatDetected("tab_switch");
      };
      const handleBlur = () => handleCheatDetected("window_blur");
      
      document.addEventListener("visibilitychange", handleVisibilityChange);
      window.addEventListener("blur", handleBlur);
      
      return () => {
        document.removeEventListener("visibilitychange", handleVisibilityChange);
        window.removeEventListener("blur", handleBlur);
      };
    }
  }, [quizStep]);

  useEffect(() => {
    if (quizStep >= 1) {
      const handlePaste = (e) => {
        const target = e.target;
        if (target.tagName === "TEXTAREA" || target.tagName === "INPUT") {
          e.preventDefault();
          const newCount = pasteCount + 1;
          setPasteCount(newCount);
          
          if (newCount >= 2) {
            handleCheatDetected("paste");
            return;
          }
          
          const text = (e.clipboardData || window.clipboardData).getData("text");
          const start = target.selectionStart;
          const end = target.selectionEnd;
          const value = target.value;
          target.value = value.substring(0, start) + text + value.substring(end);
          target.selectionStart = target.selectionEnd = start + text.length;
          
          setCheatWarning(isAr 
            ? "تحذير: تم كشف لصق نص. اللصق مرة أخرى سيلغي الامتحان." 
            : "Warning: Paste detected. Pasting again will cancel the exam.");
          
          setTimeout(() => setCheatWarning(null), 5000);
        }
      };
      
      document.addEventListener("paste", handlePaste);
      return () => document.removeEventListener("paste", handlePaste);
    }
  }, [quizStep, pasteCount]);

  const handleCheatDetected = (reason) => {
    console.log("Cheat detected:", reason);
    setCheatWarning(null);
    setPasteCount(0);
    setQuizStep(0);
    setQuizQuestions([]);
    setAnswers([]);
    setCurrentAnswer("");
    setMcqSelection("");
    setTrueFalseSelection("");
    setQuizResult(null);
    setSkillSaved(false);
    alert(isAr ? "تم إلغاء الامتحان!" : "Exam cancelled!");
  };

  const fetchSkills = async () => {
    try {
      const response = await api.get("/user-skills");
      setSkills(response.data.skills || []);
    } catch (error) {
      console.error("Failed to fetch skills:", error);
    }
  };

  const handleAddSkill = async (e) => {
    e.preventDefault();
    if (formData.type === "WANTS") {
      try {
        await addSkillToDatabase(null);
      } catch (error) {
        alert(error.response?.data?.detail || (isAr ? "فشل إضافة المهارة" : "Failed to add skill"));
      }
    } else {
      startQuiz();
    }
  };

  const startQuiz = async () => {
    setLoading(true);
    try {
      const response = await api.post("/assessment/questions", {
        skill_name: formData.skill_name
      });
      
      const cleanedQuestions = response.data.quiz.questions.map(q => {
        if (q.type === "mcq") {
          return { ...q, correct_answer: cleanAnswer(q.correct_answer) };
        } else if (q.type === "truefalse") {
          return { ...q, correct_answer: cleanTrueFalse(q.correct_answer) };
        }
        return q;
      });
      
      setQuizQuestions(cleanedQuestions);
      setAnswers([]);
      setCurrentQuestionIndex(0);
      setCurrentAnswer("");
      setMcqSelection("");
      setTrueFalseSelection("");
      setQuizStep(1);
      setPasteCount(0);
    } catch (error) {
      console.error("Failed to generate quiz:", error);
      alert(error.response?.data?.detail || (isAr ? "فشل توليد الاختبار" : "Failed to generate quiz"));
    } finally {
      setLoading(false);
    }
  };

  const handleNextQuestion = () => {
    const currentQ = quizQuestions[currentQuestionIndex];
    let answerValue = currentAnswer;
    let isCorrect = false;
    
    if (currentQ.type === "mcq") {
      answerValue = mcqSelection;
      isCorrect = cleanAnswer(mcqSelection) === cleanAnswer(currentQ.correct_answer);
    } else if (currentQ.type === "truefalse") {
      answerValue = trueFalseSelection;
      isCorrect = cleanTrueFalse(trueFalseSelection) === cleanTrueFalse(currentQ.correct_answer);
    } else {
      answerValue = currentAnswer;
      isCorrect = currentAnswer.trim().length >= 20;
    }
    
    const newAnswer = {
      type: currentQ.type,
      question: currentQ.question,
      answer: answerValue,
      correct_answer: currentQ.correct_answer,
      explanation: currentQ.explanation,
      options: currentQ.options,
      is_correct: isCorrect
    };
    
    const newAnswers = [...answers, newAnswer];
    setAnswers(newAnswers);
    
    if (currentQuestionIndex < quizQuestions.length - 1) {
      setCurrentQuestionIndex(currentQuestionIndex + 1);
      setCurrentAnswer("");
      setMcqSelection("");
      setTrueFalseSelection("");
    } else {
      evaluateQuiz(newAnswers);
    }
  };

  const evaluateQuiz = async (finalAnswers) => {
    setLoading(true);
    try {
      let correctCount = 0;
      finalAnswers.forEach(a => {
        if (a.is_correct) correctCount++;
      });
      
      const percentage = Math.round((correctCount / finalAnswers.length) * 100);
      
      let level = "beginner";
      if (percentage >= 90) level = "expert";
      else if (percentage >= 70) level = "advanced";
      else if (percentage >= 50) level = "intermediate";
      
      const response = await api.post("/assessment/evaluate-quiz", {
        skill_name: formData.skill_name,
        answers: finalAnswers,
        frontend_score: percentage,
        frontend_level: level,
        correct_count: correctCount
      });
      
      const evaluation = response.data.evaluation;
      
      if (evaluation.score < 50 && percentage >= 50) {
        evaluation.score = percentage;
        evaluation.level = level;
      }
      
      setQuizResult(evaluation);
      analytics.trackQuizCompletion(formData.skill_name, evaluation.level, evaluation.score);
      setQuizStep(2);
      
      await addSkillToDatabase(evaluation.level);
      setSkillSaved(true);
      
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
      analytics.trackSkillAddition(formData.skill_name, formData.type);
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
    setQuizQuestions([]);
    setAnswers([]);
    setCurrentQuestionIndex(0);
    setCurrentAnswer("");
    setMcqSelection("");
    setTrueFalseSelection("");
    setQuizResult(null);
    setCheatWarning(null);
    setPasteCount(0);
    setSkillSaved(false);
    setShowAnswerReview(false);
    setShowForm(false);
    setFormData({ skill_name: "", type: "HAS" });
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
    const normalized = String(type || "").toUpperCase();
    if (normalized === "HAS") {
      return <span className="badge badge-success">{t("iHave")}</span>;
    }
    return <span className="badge badge-warning">{t("iWant")}</span>;
  };

  const getLevelBadge = (level, type) => {
    const normalizedType = String(type || "").toUpperCase();
    if (normalizedType !== "HAS" || !level) return null;
    const levelMap = {
      beginner: "primary",
      intermediate: "warning",
      advanced: "success",
      expert: "danger"
    };
    const color = levelMap[String(level || "").toLowerCase()] || "secondary";
    return <span className={"badge badge-" + color}>{t(String(level || "").toLowerCase())}</span>;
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

  const getQuestionTypeLabel = (type) => {
    const labels = {
      mcq: isAr ? "اختيار من متعدد" : "Multiple Choice",
      truefalse: isAr ? "صح أم خطأ" : "True/False",
      code: isAr ? "سؤال تقني" : "Technical Question",
      essay: isAr ? "سؤال مقالي" : "Essay Question"
    };
    return labels[type] || type;
  };

  const currentQuestion = quizQuestions[currentQuestionIndex];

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
                  🎯 {isAr ? "اختبار تقني مطلوب" : "Technical Quiz Required"}
                </p>
                <p style={{ fontSize: "0.8rem", color: "var(--danger-color)" }}>
                  ⚠️ {isAr ? "تبديل التاب أو لصق نص سيلغي الامتحان" : "Tab switch or paste will cancel the exam"}
                </p>
              </div>
            )}

            <button type="submit" className="btn btn-primary">
              {formData.type === "WANTS" ? t("addSkill") : (isAr ? "بدء الاختبار" : "Start Quiz")}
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
              {(skill.type && String(skill.type).toUpperCase() === "HAS") && getLevelBadge(skill.skill_level, skill.type)}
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

      {/* Quiz Modal */}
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
          <div className="card" style={{ maxWidth: "700px", width: "100%", maxHeight: "90vh", overflowY: "auto" }}>
            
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

            {quizStep === 1 && currentQuestion && (
              <>
                <div style={{ marginBottom: "1.5rem" }}>
                  <div style={{ display: "flex", justifyContent: "space-between", marginBottom: "0.5rem" }}>
                    <span style={{ fontSize: "0.9rem", color: "var(--text-secondary)" }}>
                      {isAr ? "السؤال" : "Question"} {currentQuestionIndex + 1} {isAr ? "من" : "of"} {quizQuestions.length}
                    </span>
                    <span className="badge badge-primary">{getQuestionTypeLabel(currentQuestion.type)}</span>
                  </div>
                  <div style={{ width: "100%", height: "6px", backgroundColor: "var(--border-color)", borderRadius: "3px" }}>
                    <div style={{ 
                      width: `${((currentQuestionIndex + 1) / quizQuestions.length) * 100}%`, 
                      height: "100%", 
                      backgroundColor: "var(--primary-color)",
                      borderRadius: "3px",
                      transition: "width 0.3s ease"
                    }}></div>
                  </div>
                </div>

                <div style={{
                  padding: "1.5rem",
                  backgroundColor: "rgba(99, 102, 241, 0.1)",
                  borderRadius: "0.5rem",
                  marginBottom: "1.5rem",
                  borderLeft: "4px solid var(--primary-color)"
                }}>
                  <div style={{ display: "flex", gap: "0.5rem", marginBottom: "0.75rem" }}>
                    <span className="badge badge-secondary">{currentQuestion.topic}</span>
                    <span className="badge badge-warning">{currentQuestion.difficulty}</span>
                  </div>
                  <p style={{ fontSize: "1.1rem", fontWeight: "600", lineHeight: "1.6" }}>
                    {currentQuestion.question}
                  </p>
                </div>

                {currentQuestion.type === "mcq" && (
                  <div style={{ marginBottom: "1.5rem" }}>
                    <label className="label">{isAr ? "اختر الإجابة الصحيحة" : "Select the correct answer"}</label>
                    <div style={{ display: "flex", flexDirection: "column", gap: "0.75rem" }}>
                      {currentQuestion.options.map((option, idx) => {
                        const letter = String.fromCharCode(65 + idx);
                        return (
                          <label key={idx} style={{
                            padding: "1rem",
                            border: `2px solid ${mcqSelection === letter ? "var(--primary-color)" : "var(--border-color)"}`,
                            borderRadius: "0.5rem",
                            cursor: "pointer",
                            transition: "all 0.2s",
                            backgroundColor: mcqSelection === letter ? "rgba(99, 102, 241, 0.1)" : "transparent"
                          }}>
                            <input
                              type="radio"
                              name="mcq"
                              value={letter}
                              checked={mcqSelection === letter}
                              onChange={(e) => setMcqSelection(e.target.value)}
                              style={{ marginRight: "0.75rem" }}
                            />
                            {option}
                          </label>
                        );
                      })}
                    </div>
                  </div>
                )}

                {currentQuestion.type === "truefalse" && (
                  <div style={{ marginBottom: "1.5rem" }}>
                    <label className="label">{isAr ? "اختر" : "Select"}</label>
                    <div style={{ display: "flex", gap: "1rem" }}>
                      <button
                        type="button"
                        onClick={() => setTrueFalseSelection("true")}
                        className="btn"
                        style={{
                          flex: 1,
                          backgroundColor: trueFalseSelection === "true" ? "var(--success-color)" : "var(--bg-tertiary)",
                          color: trueFalseSelection === "true" ? "white" : "var(--text-primary)",
                          border: `2px solid ${trueFalseSelection === "true" ? "var(--success-color)" : "var(--border-color)"}`
                        }}
                      >
                        ✓ {isAr ? "صح" : "True"}
                      </button>
                      <button
                        type="button"
                        onClick={() => setTrueFalseSelection("false")}
                        className="btn"
                        style={{
                          flex: 1,
                          backgroundColor: trueFalseSelection === "false" ? "var(--danger-color)" : "var(--bg-tertiary)",
                          color: trueFalseSelection === "false" ? "white" : "var(--text-primary)",
                          border: `2px solid ${trueFalseSelection === "false" ? "var(--danger-color)" : "var(--border-color)"}`
                        }}
                      >
                        ✗ {isAr ? "خطأ" : "False"}
                      </button>
                    </div>
                  </div>
                )}

                {(currentQuestion.type === "code" || currentQuestion.type === "essay") && (
                  <div className="form-group">
                    <label className="label">{isAr ? "إجابتك" : "Your Answer"}</label>
                    <textarea
                      ref={answerRef}
                      className="input"
                      value={currentAnswer}
                      onChange={(e) => setCurrentAnswer(e.target.value)}
                      rows={6}
                      required
                      placeholder={isAr ? "اكتب إجابتك هنا..." : "Write your answer here..."}
                      style={{ fontFamily: currentQuestion.type === "code" ? "monospace" : "inherit" }}
                    />
                    <p style={{ fontSize: "0.8rem", color: "var(--text-secondary)", marginTop: "0.5rem" }}>
                      {currentAnswer.length} {isAr ? "حرف" : "characters"}
                    </p>
                  </div>
                )}

                <button
                  onClick={handleNextQuestion}
                  className="btn btn-primary"
                  style={{ width: "100%" }}
                  disabled={
                    (currentQuestion.type === "mcq" && !mcqSelection) ||
                    (currentQuestion.type === "truefalse" && !trueFalseSelection) ||
                    ((currentQuestion.type === "code" || currentQuestion.type === "essay") && currentAnswer.trim().length < 10)
                  }
                >
                  {currentQuestionIndex < quizQuestions.length - 1
                    ? (isAr ? "السؤال التالي →" : "Next Question →")
                    : (isAr ? "إنهاء الاختبار" : "Finish Quiz")}
                </button>
              </>
            )}

            {quizStep === 2 && quizResult && !showAnswerReview && (
              <>
                <div style={{ textAlign: "center", marginBottom: "1.5rem" }}>
                  <div style={{ fontSize: "4rem", marginBottom: "1rem" }}>
                    {quizResult.score >= 70 ? "🎉" : quizResult.score >= 50 ? "👍" : "📚"}
                  </div>
                  <h2 style={{ fontSize: "1.5rem", marginBottom: "0.5rem" }}>
                    {isAr ? "اكتمل الاختبار!" : "Quiz Complete!"}
                  </h2>
                  <p style={{ color: "var(--text-secondary)" }}>{formData.skill_name}</p>
                </div>

                <div style={{
                  padding: "1.5rem",
                  backgroundColor: getLevelColor(quizResult.level) + "20",
                  borderRadius: "0.5rem",
                  marginBottom: "1rem",
                  border: "2px solid " + getLevelColor(quizResult.level),
                  textAlign: "center"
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
                    {isAr ? "النتيجة" : "Score"}: <strong>{quizResult.score}/100</strong>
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
                      {isAr ? "ملاحظات" : "Feedback"}:
                    </p>
                    <p style={{ fontSize: "0.9rem", lineHeight: "1.6" }}>{quizResult.feedback}</p>
                  </div>
                )}

                {skillSaved ? (
                  <div style={{
                    padding: "1rem",
                    backgroundColor: "rgba(16, 185, 129, 0.1)",
                    borderRadius: "0.5rem",
                    marginBottom: "1rem",
                    textAlign: "center",
                    color: "var(--success-color)",
                    fontWeight: "600"
                  }}>
                    ✓ {isAr ? "تم حفظ المهارة بنجاح!" : "Skill saved successfully!"}
                  </div>
                ) : (
                  <div style={{
                    padding: "1rem",
                    backgroundColor: "rgba(245, 158, 11, 0.1)",
                    borderRadius: "0.5rem",
                    marginBottom: "1rem",
                    textAlign: "center",
                    color: "var(--warning-color)",
                    fontWeight: "600"
                  }}>
                    ⏳ {isAr ? "جاري الحفظ..." : "Saving..."}
                  </div>
                )}

                <div style={{ display: "flex", gap: "0.5rem", marginBottom: "0.5rem" }}>
                  <button
                    onClick={() => setShowAnswerReview(true)}
                    className="btn btn-secondary"
                    style={{ flex: 1 }}
                  >
                    {isAr ? "📋 مراجعة الإجابات" : "📋 Review Answers"}
                  </button>
                  <button
                    onClick={resetQuiz}
                    className="btn btn-primary"
                    style={{ flex: 1 }}
                  >
                    {isAr ? "إغلاق" : "Close"}
                  </button>
                </div>
              </>
            )}

            {/* Answer Review Section */}
            {quizStep === 2 && showAnswerReview && (
              <>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "1.5rem" }}>
                  <h2 style={{ fontSize: "1.5rem" }}>
                    {isAr ? "📋 مراجعة الإجابات" : "📋 Answer Review"}
                  </h2>
                  <button
                    onClick={() => setShowAnswerReview(false)}
                    style={{ background: "none", border: "none", fontSize: "1.5rem", cursor: "pointer" }}
                  >
                    ✕
                  </button>
                </div>

                <div style={{ display: "flex", flexDirection: "column", gap: "1rem" }}>
                  {answers.map((answer, idx) => (
                    <div key={idx} style={{
                      padding: "1rem",
                      backgroundColor: answer.is_correct ? "rgba(16, 185, 129, 0.1)" : "rgba(239, 68, 68, 0.1)",
                      borderRadius: "0.5rem",
                      borderLeft: `4px solid ${answer.is_correct ? "var(--success-color)" : "var(--danger-color)"}`
                    }}>
                      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "start", marginBottom: "0.5rem" }}>
                        <span style={{ fontSize: "0.85rem", fontWeight: "600" }}>
                          {isAr ? "السؤال" : "Question"} {idx + 1} - {getQuestionTypeLabel(answer.type)}
                        </span>
                        <span style={{ fontSize: "1.2rem" }}>
                          {answer.is_correct ? "✅" : "❌"}
                        </span>
                      </div>
                      
                      <p style={{ fontSize: "0.9rem", marginBottom: "0.5rem", fontWeight: "500" }}>
                        {answer.question}
                      </p>
                      
                      <div style={{ fontSize: "0.85rem", marginBottom: "0.5rem" }}>
                        <strong>{isAr ? "إجابتك:" : "Your answer:"}</strong>{" "}
                        <span style={{ color: answer.is_correct ? "var(--success-color)" : "var(--danger-color)" }}>
                          {answer.type === "mcq" || answer.type === "truefalse" ? answer.answer : answer.answer.substring(0, 50) + "..."}
                        </span>
                      </div>
                      
                      {!answer.is_correct && answer.type === "mcq" && (
                        <div style={{ fontSize: "0.85rem", marginBottom: "0.5rem" }}>
                          <strong style={{ color: "var(--success-color)" }}>{isAr ? "الإجابة الصحيحة:" : "Correct answer:"}</strong>{" "}
                          <span style={{ color: "var(--success-color)" }}>
                            {answer.correct_answer}) {answer.options && answer.options[answer.correct_answer.charCodeAt(0) - 65]}
                          </span>
                        </div>
                      )}
                      
                      {!answer.is_correct && answer.type === "truefalse" && (
                        <div style={{ fontSize: "0.85rem", marginBottom: "0.5rem" }}>
                          <strong style={{ color: "var(--success-color)" }}>{isAr ? "الإجابة الصحيحة:" : "Correct answer:"}</strong>{" "}
                          <span style={{ color: "var(--success-color)" }}>
                            {answer.correct_answer ? (isAr ? "صح" : "True") : (isAr ? "خطأ" : "False")}
                          </span>
                        </div>
                      )}
                      
                      {answer.explanation && (
                        <div style={{ 
                          fontSize: "0.85rem", 
                          padding: "0.5rem", 
                          backgroundColor: "rgba(99, 102, 241, 0.05)", 
                          borderRadius: "0.25rem",
                          marginTop: "0.5rem"
                        }}>
                          <strong>{isAr ? "التوضيح:" : "Explanation:"}</strong> {answer.explanation}
                        </div>
                      )}
                    </div>
                  ))}
                </div>

                <button
                  onClick={() => setShowAnswerReview(false)}
                  className="btn btn-primary"
                  style={{ width: "100%", marginTop: "1rem" }}
                >
                  {isAr ? "رجوع" : "Back"}
                </button>
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
};

export default Skills;
