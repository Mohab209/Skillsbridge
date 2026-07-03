import { useState, useEffect } from "react";
import api from "../api/api.js";

const Assessment = () => {
  const [skillName, setSkillName] = useState("");
  const [quizQuestions, setQuizQuestions] = useState([]);
  const [userAnswers, setUserAnswers] = useState({}); // لحفظ إجابات الاختياري والمقالي
  const [loading, setLoading] = useState(false);
  const [errorMessage, setErrorMessage] = useState("");
  const [quizStarted, setQuizStarted] = useState(false);
  const [evaluationResult, setEvaluationResult] = useState(null);

  // ============ نظام حماية الأسئلة ومنع النسخ ============
  useEffect(() => {
    if (!quizStarted) return;

    const handleContextMenu = (e) => e.preventDefault(); // منع كليك يمين
    const handleKeyDown = (e) => {
      // منع Ctrl+C, Ctrl+A, Ctrl+U, F12
      if (
        (e.ctrlKey && (e.key === "c" || e.key === "a" || e.key === "u")) ||
        e.key === "F12"
      ) {
        e.preventDefault();
      }
    };

    document.addEventListener("contextmenu", handleContextMenu);
    document.addEventListener("keydown", handleKeyDown);

    return () => {
      document.removeEventListener("contextmenu", handleContextMenu);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [quizStarted]);

  // ============ جلب الامتحان من الـ Backend ============
  const handleStartQuiz = async (e) => {
    e.preventDefault();
    setLoading(true);
    setErrorMessage("");
    setEvaluationResult(null);
    try {
      // استدعاء رابط توليد الأسئلة الجديد المربوط بـ Groq
      const response = await api.post("/assessment/questions", { skill_name: skillName });
      
      if (response.data.success && response.data.quiz?.questions) {
        setQuizQuestions(response.data.quiz.questions);
        setQuizStarted(true);
        setUserAnswers({});
      } else {
        setErrorMessage("Failed to load quiz structure.");
      }
    } catch (error) {
      console.error("Quiz generation failed:", error);
      // إذا رفض السيرفر المهارة لأنها غير منطقية (مثل Eating رجعت 400)
      if (error.response && error.response.data?.message) {
        setErrorMessage(error.response.data.message);
      } else {
        setErrorMessage("An error occurred while generating the quiz. Please try again.");
      }
    } finally {
      setLoading(false);
    }
  };

  // ============ تسجيل إجابة المستخدم ============
  const handleSelectOption = (questionIndex, optionLetter) => {
    setUserAnswers({
      ...userAnswers,
      [questionIndex]: optionLetter,
    });
  };

  const handleEssayChange = (questionIndex, textValue) => {
    setUserAnswers({
      ...userAnswers,
      [questionIndex]: textValue,
    });
  };

  // ============ تسليم الامتحان وتقييمه ============
  const handleSubmitQuiz = async () => {
    setLoading(true);
    try {
      let correctCount = 0;
      let mcqCount = 0;

      // حساب نتيجة الأسئلة الاختيارية الـ 3 تلقائياً في الفرونت إند
      quizQuestions.forEach((q, index) => {
        if (q.type === "mcq") {
          mcqCount++;
          if (userAnswers[index] === q.correct_answer) {
            correctCount++;
          }
        }
      });

      const scorePercentage = Math.round((correctCount / mcqCount) * 100);

      // إرسال البيانات للـ Backend لحفظ النتيجة وتحديث مستوى المهارة
      const response = await api.post("/assessment/evaluate-quiz", {
        skill_name: skillName,
        answers: userAnswers,
        frontend_score: scorePercentage,
        correct_count: correctCount
      });

      if (response.data.success) {
        setEvaluationResult(response.data.evaluation);
        setQuizStarted(false);
      }
    } catch (error) {
      console.error("Evaluation failed:", error);
      setErrorMessage("Failed to evaluate your quiz.");
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="container quiz-container" style={{ padding: "2rem 1rem", userSelect: "none", WebkitUserSelect: "none" }}>
      <h1 style={{ fontSize: "2rem", marginBottom: "0.5rem" }}>AI Skill Assessment</h1>
      <p style={{ color: "var(--text-secondary)", marginBottom: "2rem" }}>Test your knowledge with an automated dynamic quiz</p>

      {errorMessage && (
        <div style={{ padding: "1rem", backgroundColor: "#ffdddd", color: "#d8000c", borderRadius: "0.5rem", marginBottom: "1.5rem" }}>
          {errorMessage}
        </div>
      )}

      {!quizStarted && !evaluationResult && (
        <div className="card" style={{ maxWidth: "600px", margin: "0 auto" }}>
          <h2 style={{ fontSize: "1.5rem", marginBottom: "1.5rem" }}>Enter Skill to Test</h2>
          <form onSubmit={handleStartQuiz}>
            <div className="form-group">
              <label className="label">Skill Name</label>
              <input 
                type="text" 
                className="input" 
                value={skillName} 
                onChange={(e) => setSkillName(e.target.value)} 
                placeholder="e.g., React, Python, UI/UX" 
                required 
              />
            </div>
            <button type="submit" className="btn btn-primary" style={{ width: "100%" }} disabled={loading}>
              {loading ? "Generating Quiz..." : "Start Quiz"}
            </button>
          </form>
        </div>
      )}

      {quizStarted && (
        <div style={{ maxWidth: "800px", margin: "0 auto" }}>
          <h2 style={{ marginBottom: "2rem" }}>Testing Skill: {skillName}</h2>
          
          {quizQuestions.map((q, index) => (
            <div className="card" key={index} style={{ marginBottom: "1.5rem" }}>
              <h3 style={{ fontSize: "1.15rem", marginBottom: "1rem" }}>
                Q{index + 1}: {q.question}
              </h3>

              {/* إذا كان السؤال اختيار من متعدد MCQ */}
              {q.type === "mcq" ? (
                <div style={{ display: "flex", flexDirection: "column", gap: "0.5rem" }}>
                  {q.options.map((option, optIdx) => {
                    const letter = option.trim().charAt(0).toUpperCase(); // بياخد حرف A أو B أو C أو D
                    const isSelected = userAnswers[index] === letter;
                    return (
                      <button
                        key={optIdx}
                        type="button"
                        onClick={() => handleSelectOption(index, letter)}
                        style={{
                          textAlign: "left",
                          padding: "0.75rem 1rem",
                          borderRadius: "0.375rem",
                          border: isSelected ? "2px solid var(--btn-primary, #0070f3)" : "1px solid var(--border, #ccc)",
                          backgroundColor: isSelected ? "var(--bg-highlight, #e6f7ff)" : "transparent",
                          cursor: "pointer",
                          fontSize: "0.95rem"
                        }}
                      >
                        {option}
                      </button>
                    );
                  })}
                </div>
              ) : (
                /* إذا كان السؤال مقالي أو كود للتحدي Coding / Essay */
                <div>
                  <textarea
                    className="input"
                    rows={6}
                    placeholder={skillName.toLowerCase().includes("python") || skillName.toLowerCase().includes("javascript") || skillName.toLowerCase().includes("react") ? "Write your code snippet here..." : "Type your descriptive answer here..."}
                    value={userAnswers[index] || ""}
                    onChange={(e) => handleEssayChange(index, e.target.value)}
                    style={{ fontFamily: "monospace", fontSize: "0.9rem" }}
                  />
                </div>
              )}
            </div>
          ))}

          <button 
            type="button" 
            className="btn btn-primary" 
            style={{ width: "100%", padding: "1rem", fontSize: "1.1rem" }} 
            onClick={handleSubmitQuiz}
            disabled={loading}
          >
            {loading ? "Submitting..." : "Submit Quiz"}
          </button>
        </div>
      )}

      {evaluationResult && (
        <div className="card" style={{ maxWidth: "600px", margin: "0 auto", textAlign: "center", padding: "3rem 2rem" }}>
          <h2 style={{ fontSize: "2rem", color: "green", marginBottom: "1rem" }}>Quiz Completed!</h2>
          <p style={{ fontSize: "1.2rem", marginBottom: "1.5rem" }}>
            Your calculated level for <strong>{skillName}</strong> is:
          </p>
          <div style={{ 
            display: "inline-block", 
            padding: "0.5rem 2rem", 
            backgroundColor: "var(--bg-secondary, #f0f0f0)", 
            fontSize: "1.5rem", 
            fontWeight: "bold", 
            borderRadius: "2rem",
            textTransform: "uppercase",
            color: "var(--btn-primary, #0070f3)",
            marginBottom: "1.5rem"
          }}>
            {evaluationResult.level}
          </div>
          <p style={{ color: "var(--text-secondary)" }}>
            Score based on objective questions: {evaluationResult.score}% ({evaluationResult.total_points})
          </p>
          <p style={{ marginTop: "1rem", fontStyle: "italic", color: "var(--text-secondary)" }}>
            *Your practical open-ended code/essay answer has been recorded for review.
          </p>
          <button 
            className="btn btn-secondary" 
            style={{ marginTop: "2rem" }} 
            onClick={() => { setEvaluationResult(null); setSkillName(""); }}
          >
            Test Another Skill
          </button>
        </div>
      )}
    </div>
  );
};

export default Assessment;