import express from "express";
import cors from "cors";
import dotenv from "dotenv";
import mysql from "mysql2/promise";
import jwt from "jsonwebtoken";
import crypto from "crypto";
import Groq from "groq-sdk";

dotenv.config();

const app = express();

const groq = new Groq({ apiKey: process.env.GROQ_API_KEY });
const AI_MODEL = "llama-3.1-8b-instant"; 

app.use(cors({
  origin: process.env.ALLOWED_ORIGINS ? process.env.ALLOWED_ORIGINS.split(",") : ["http://localhost:5173"],
  credentials: true
}));
app.use(express.json());

const db = mysql.createPool({
  host: process.env.DB_HOST,
  port: parseInt(process.env.DB_PORT || "3306", 10),
  user: process.env.DB_USER,
  password: process.env.DB_PASS,
  database: process.env.DB_NAME,
  waitForConnections: true,
  connectionLimit: 15,
  queueLimit: 0,
  timezone: "Z",
  ssl: process.env.NODE_ENV === "production" ? { rejectUnauthorized: false } : false
});

const hashPassword = async (password) => {
  const salt = crypto.randomBytes(16).toString("hex");
  const hash = crypto.pbkdf2Sync(password, salt, 1000, 64, "sha512").toString("hex");
  return salt + ":" + hash;
};

const verifyPassword = async (password, stored) => {
  const parts = stored.split(":");
  const salt = parts[0];
  const hash = parts[1];
  const newHash = crypto.pbkdf2Sync(password, salt, 1000, 64, "sha512").toString("hex");
  return hash === newHash;
};

const authenticateToken = (req, res, next) => {
  const authHeader = req.headers["authorization"];
  const token = authHeader ? authHeader.split(" ")[1] : null;
  if (!token) return res.status(401).json({ message: "Access token required" });
  try {
    const decoded = jwt.verify(token, process.env.JWT_SECRET);
    req.userId = decoded.id;
    next();
  } catch (err) {
    return res.status(403).json({ message: "Invalid token" });
  }
};

const calculateSimilarity = (skill1, skill2) => {
  const s1 = skill1.toLowerCase().trim();
  const s2 = skill2.toLowerCase().trim();
  if (s1 === s2) return 100;
  if (s1.includes(s2) || s2.includes(s1)) return 85;
  const words1 = s1.split(/[\s]+/);
  const words2 = s2.split(/[\s]+/);
  const common = words1.filter(w => words2.includes(w));
  if (common.length > 0) {
    return Math.round((common.length / Math.max(words1.length, words2.length)) * 100);
  }
  return 0;
};

const extractJSON = (text) => {
  try {
    const jsonMatch = text.match(/\{[\s\S]*\}/);
    if (jsonMatch) return JSON.parse(jsonMatch[0]);
    return null;
  } catch (error) {
    return null;
  }
};

async function validateSkillWithAI(skillName) {
  try {
    const chatCompletion = await groq.chat.completions.create({
      messages: [
        { 
          role: "system", 
          content: "You are a strict validator. Determine if the input is a real professional, academic, technical, or practical learnable skill that people can be tested on. Common basic human functions like eating, sleeping, breathing, crying, or random nonsensical words MUST be marked as invalid." 
        },
        { 
          role: "user", 
          content: `Is "${skillName}" a real testable skill? 
          Return ONLY this JSON structure:
          {
            "is_valid": false,
            "normalized_name": ""
          }
          If it is valid, set "is_valid" to true and provide a cleaned title in "normalized_name". If it is a joke, basic human function, or non-testable activity, set "is_valid" to false.` 
        }
      ],
      model: AI_MODEL,
      temperature: 0.1,
      response_format: { type: "json_object" }
    });
    
    const resText = chatCompletion.choices[0].message.content.trim();
    return extractJSON(resText) || { is_valid: true, normalized_name: skillName.trim() };
  } catch (error) {
    console.error("Validation error, skipping:", error);
    return { is_valid: true, normalized_name: skillName.trim() };
  }
}

app.get(["/", "/api"], (req, res) => {
  res.json({ message: "Welcome to SkillsBridge Groq Powered API Server!", version: "11.0.0" });
});

app.get(["/health", "/api/health"], async (req, res) => {
  try {
    await db.query("SELECT 1");
    res.json({ status: "OK", database: "Connected", timestamp: new Date().toISOString() });
  } catch (error) {
    res.status(500).json({ status: "ERROR", error: error.message });
  }
});

// ============ AUTHENTICATIONS ============
const googleLoginHandler = async (req, res) => {
  try {
    const { token, email, name, picture } = req.body;
    if (!email || !name) return res.status(400).json({ message: "Email and name required" });
    let [users] = await db.query("SELECT User_ID, Email, Name FROM users WHERE Email = ?", [email.trim()]);
    let userId;
    if (users.length === 0) {
      const [result] = await db.query("INSERT INTO users (Email, Name, Password_Hash) VALUES (?, ?, NULL)", [email.trim(), name]);
      userId = result.insertId;
    } else {
      userId = users[0].User_ID;
    }
    const jwtToken = jwt.sign({ id: userId }, process.env.JWT_SECRET, { expiresIn: "7d" });
    res.json({ success: true, token: jwtToken, user: { id: userId, email, name, picture } });
  } catch (error) {
    res.status(500).json({ message: "Google login failed", error: error.message });
  }
};
app.post("/api/auth/google", googleLoginHandler);
app.post("/auth/google", googleLoginHandler);

app.post("/api/auth/register", async (req, res) => {
  try {
    const { email, password, name } = req.body;
    if (!email || !password || !name) return res.status(400).json({ message: "All fields are required" });
    const [existing] = await db.query("SELECT User_ID FROM users WHERE Email = ?", [email]);
    if (existing.length > 0) return res.status(400).json({ message: "User already exists" });
    const hashedPassword = await hashPassword(password);
    const [result] = await db.query("INSERT INTO users (Email, Password_Hash, Name) VALUES (?, ?, ?)", [email, hashedPassword, name]);
    const token = jwt.sign({ id: result.insertId }, process.env.JWT_SECRET, { expiresIn: "7d" });
    res.status(201).json({ success: true, token, user: { id: result.insertId, email, name } });
  } catch (error) {
    res.status(500).json({ message: "Registration failed", error: error.message });
  }
});

app.post("/api/auth/login", async (req, res) => {
  try {
    const { email, password } = req.body;
    if (!email || !password) return res.status(400).json({ message: "Email and password required" });
    const [users] = await db.query("SELECT User_ID, Email, Password_Hash, Name FROM users WHERE Email = ?", [email]);
    if (users.length === 0) return res.status(401).json({ message: "Invalid credentials" });
    const user = users[0];
    const isValid = await verifyPassword(password, user.Password_Hash);
    if (!isValid) return res.status(401).json({ message: "Invalid credentials" });
    const token = jwt.sign({ id: user.User_ID }, process.env.JWT_SECRET, { expiresIn: "7d" });
    res.json({ success: true, token, user: { id: user.User_ID, email: user.Email, name: user.Name } });
  } catch (error) {
    res.status(500).json({ message: "Login failed", error: error.message });
  }
});

// ============ USER SKILLS ============
app.get("/api/user-skills", authenticateToken, async (req, res) => {
  try {
    const [skills] = await db.query("SELECT us.ID as id, s.Skill_Name as skill_name, us.level as skill_level, us.Type as type FROM user_skills us JOIN skills s ON us.Skill_ID = s.Skill_ID WHERE us.User_ID = ?", [req.userId]);
    res.json({ success: true, skills });
  } catch (error) {
    res.status(500).json({ message: "Failed to fetch skills", error: error.message });
  }
});

app.post("/api/user-skills", authenticateToken, async (req, res) => {
  try {
    const { skill_name, type, skill_level } = req.body;
    if (!skill_name) return res.status(400).json({ message: "Skill name required" });
    const aiValidated = await validateSkillWithAI(skill_name);
    if (!aiValidated || aiValidated.is_valid === false) {
      return res.status(400).json({ success: false, message: `"${skill_name}" is not recognized as a valid professional skill.` });
    }
    const finalSkillName = aiValidated.normalized_name || skill_name.trim();
    let [skill] = await db.query("SELECT Skill_ID FROM skills WHERE Skill_Name = ?", [finalSkillName]);
    let skillId;
    if (skill.length === 0) {
      const [result] = await db.query("INSERT INTO skills (Skill_Name) VALUES (?)", [finalSkillName]);
      skillId = result.insertId;
    } else {
      skillId = skill[0].Skill_ID;
    }
    const [result] = await db.query("INSERT INTO user_skills (User_ID, Skill_ID, Type, level) VALUES (?, ?, ?, ?)", [req.userId, skillId, type || "HAS", skill_level || null]);
    res.status(201).json({ success: true, message: "Skill added successfully", id: result.insertId });
  } catch (error) {
    res.status(500).json({ message: "Failed to add skill", error: error.message });
  }
});

app.delete("/api/user-skills/:id", authenticateToken, async (req, res) => {
  try {
    await db.query("DELETE FROM user_skills WHERE ID = ? AND User_ID = ?", [req.params.id, req.userId]);
    res.json({ success: true, message: "Skill deleted" });
  } catch (error) {
    res.status(500).json({ message: "Failed to delete skill", error: error.message });
  }
});

// ============ QUIZ GENERATION WITH GROQ ============
app.post("/api/assessment/questions", authenticateToken, async (req, res) => {
  try {
    const { skill_name } = req.body;
    if (!skill_name) return res.status(400).json({ message: "Skill name required" });

    const aiValidated = await validateSkillWithAI(skill_name);
    if (!aiValidated || aiValidated.is_valid === false) {
      return res.status(400).json({ 
        success: false, 
        message: `"${skill_name}" is not recognized as a valid professional or testable skill. Please enter a real skill.` 
      });
    }

    const finalSkillName = aiValidated.normalized_name || skill_name.trim();
    console.log(`Generating mixed quiz using ${AI_MODEL} for skill: ${finalSkillName}`);

    const chatCompletion = await groq.chat.completions.create({
      messages: [
        { 
          role: "system", 
          content: "You are a professional technical quiz generator. You must return ONLY a valid raw JSON object matching the requested schema. No markdown formatting, no text before or after the JSON." 
        },
        { 
          role: "user", 
          content: `Generate a dynamic quiz for the skill "${finalSkillName}" containing exactly 4 questions:
          - The first 3 questions MUST be multiple-choice ("type": "mcq").
          - The 4th question MUST be a practical open-ended question ("type": "essay"). If technical, make it a coding challenge. If theoretical, make it a descriptive situational essay question.

          Return exact JSON structure:
          {
            "questions": [
              {
                "type": "mcq",
                "question": "Question text?",
                "options": ["A) Choice 1", "B) Choice 2", "C) Choice 3", "D) Choice 4"],
                "correct_answer": "A",
                "explanation": "Brief explanation",
                "topic": "Subtopic",
                "difficulty": "intermediate"
              },
              {
                "type": "essay",
                "question": "Write a function that... / Explain how you would handle...",
                "options": [],
                "correct_answer": "Provide a sample ideal answer",
                "explanation": "What grading criteria should look for",
                "topic": "Practical Application",
                "difficulty": "advanced"
              }
            ]
          }`
        }
      ],
      model: AI_MODEL,
      temperature: 0.2,
      response_format: { type: "json_object" }
    });

    const resText = chatCompletion.choices[0].message.content.trim();
    const quizData = extractJSON(resText);

    if (!quizData || !quizData.questions || quizData.questions.length === 0) {
      return res.status(502).json({ success: false, message: "Groq AI could not compile questions." });
    }

    res.json({ success: true, quiz: quizData, validated_name: finalSkillName });
  } catch (error) {
    console.error("Groq Quiz Error:", error);
    res.status(502).json({ success: false, message: "AI service failed or timed out. Please try again." });
  }
});

// ============ QUIZ EVALUATION (مُؤمّن بالكامل ضد الـ 400) ============
app.post("/api/assessment/evaluate-quiz", authenticateToken, async (req, res) => {
  try {
    const { skill_name, quiz_questions, user_answers, frontend_score, correct_count } = req.body;
    
    // تأمين الحقول الأساسية لعدم إرجاع 400 عشوائياً
    if (!skill_name || !user_answers) {
      return res.status(400).json({ message: "Required fields (skill_name, user_answers) are missing" });
    }
    
    let essayScorePercent = 50; 
    let aiFeedback = "تم تسجيل إجابتك المقالية وسيتم مراجعتها.";

    // التقييم الذكي للمقالي فقط لو كانت مصفوفة الأسئلة مبعوتة بالكامل
    if (quiz_questions && Array.isArray(quiz_questions)) {
      const essayQuestionIndex = quiz_questions.findIndex(q => q.type === "essay");
      if (essayQuestionIndex !== -1) {
        const questionText = quiz_questions[essayQuestionIndex].question;
        const idealAnswer = quiz_questions[essayQuestionIndex].correct_answer;
        const studentAnswer = user_answers[essayQuestionIndex] || "";

        if (studentAnswer.trim().length > 0) {
          try {
            const aiEvalResponse = await groq.chat.completions.create({
              messages: [
                {
                  role: "system",
                  content: "You are an expert examiner grading an open-ended practical answer. Rate the answer from 0 to 100 and write a very short feedback in Arabic."
                },
                {
                  role: "user",
                  content: `Question: "${questionText}"
                  Ideal Reference: "${idealAnswer}"
                  Student Answer: "${studentAnswer}"
                  Return structure JSON: {"score": 85, "feedback": "جيد جداً"}`
                }
              ],
              model: AI_MODEL,
              temperature: 0.1,
              response_format: { type: "json_object" }
            });

            const aiEvalData = extractJSON(aiEvalResponse.choices[0].message.content.trim());
            if (aiEvalData && aiEvalData.score !== undefined) {
              essayScorePercent = parseInt(aiEvalData.score, 10);
              aiFeedback = aiEvalData.feedback || "تم التقييم.";
            }
          } catch (e) {
            console.error("AI Essay Grade Error:", e);
          }
        } else {
          essayScorePercent = 0;
          aiFeedback = "لم يتم تقديم إجابة على السؤال المقالي.";
        }
      }
    }

    const mcqScore = frontend_score !== undefined ? frontend_score : 100;
    const finalPercentage = Math.round((mcqScore * 0.7) + (essayScorePercent * 0.3));
    
    let level = "beginner";
    if (finalPercentage >= 40 && finalPercentage < 75) level = "intermediate";
    if (finalPercentage >= 75) level = "advanced";

    // تحديث أو إضافة المهارة في قاعدة البيانات للمستخدم
    let [skillRows] = await db.query("SELECT Skill_ID FROM skills WHERE Skill_Name = ?", [skill_name.trim()]);
    let skillId;
    if (skillRows.length === 0) {
      const [insertSkill] = await db.query("INSERT INTO skills (Skill_Name) VALUES (?)", [skill_name.trim()]);
      skillId = insertSkill.insertId;
    } else {
      skillId = skillRows[0].Skill_ID;
    }

    // فحص لو المهارة مضافة مسبقاً نحدثها، لو مش مضافة ننشئها كـ HAS ومستواها الجديد
    const [checkUserSkill] = await db.query("SELECT ID FROM user_skills WHERE User_ID = ? AND Skill_ID = ?", [req.userId, skillId]);
    if (checkUserSkill.length > 0) {
      await db.query("UPDATE user_skills SET level = ?, Type = 'HAS' WHERE User_ID = ? AND Skill_ID = ?", [level.toUpperCase(), req.userId, skillId]);
    } else {
      await db.query("INSERT INTO user_skills (User_ID, Skill_ID, Type, level) VALUES (?, ?, 'HAS', ?)", [req.userId, skillId, level.toUpperCase()]);
    }
    
    res.json({
      success: true,
      evaluation: { 
        level, 
        score: finalPercentage, 
        mcq_points: `${correct_count !== undefined ? correct_count : 0}/3`,
        essay_score: `${essayScorePercent}%`,
        feedback: aiFeedback 
      },
      skill: skill_name
    });
  } catch (error) {
    console.error("Evaluation Endpoint Error:", error);
    res.status(500).json({ message: "Evaluation failed", error: error.message });
  }
});

// ============ MATCHING ============
app.get("/api/match", authenticateToken, async (req, res) => {
  try {
    const [myHasSkills] = await db.query("SELECT s.Skill_Name, us.level FROM user_skills us JOIN skills s ON us.Skill_ID = s.Skill_ID WHERE us.User_ID = ? AND us.Type = 'HAS' AND us.level IS NOT NULL", [req.userId]);
    const [myWantsSkills] = await db.query("SELECT s.Skill_Name FROM user_skills us JOIN skills s ON us.Skill_ID = s.Skill_ID WHERE us.User_ID = ? AND us.Type = 'WANTS'", [req.userId]);
    if (myHasSkills.length === 0 || myWantsSkills.length === 0) return res.json({ success: true, matches: [] });
    
    const [allUsers] = await db.query("SELECT DISTINCT User_ID, Name, Email FROM users WHERE User_ID != ?", [req.userId]);
    const matches = [];
    
    for (const otherUser of allUsers) {
      const [theirHasSkills] = await db.query("SELECT s.Skill_Name, us.level FROM user_skills us JOIN skills s ON us.Skill_ID = s.Skill_ID WHERE us.User_ID = ? AND us.Type = 'HAS' AND us.level IS NOT NULL", [otherUser.User_ID]);
      const [theirWantsSkills] = await db.query("SELECT s.Skill_Name FROM user_skills us JOIN skills s ON us.Skill_ID = s.Skill_ID WHERE us.User_ID = ? AND us.Type = 'WANTS'", [otherUser.User_ID]);
      
      let iCanTeach = [];
      let teachScore = 0;
      for (const mySkill of myHasSkills) {
        for (const theirWant of theirWantsSkills) {
          const sim = calculateSimilarity(mySkill.Skill_Name, theirWant.Skill_Name);
          if (sim >= 60) { iCanTeach.push({ my_skill: mySkill.Skill_Name, their_want: theirWant.Skill_Name, similarity: sim }); teachScore = Math.max(teachScore, sim); }
        }
      }
      let theyCanTeach = [];
      let learnScore = 0;
      for (const theirSkill of theirHasSkills) {
        for (const myWant of myWantsSkills) {
          const sim = calculateSimilarity(theirSkill.Skill_Name, myWant.Skill_Name);
          if (sim >= 60) { theyCanTeach.push({ their_skill: theirSkill.Skill_Name, my_want: myWant.Skill_Name, similarity: sim }); learnScore = Math.max(learnScore, sim); }
        }
      }
      if (iCanTeach.length > 0 && theyCanTeach.length > 0) {
        matches.push({ id: otherUser.User_ID, name: otherUser.Name, email: otherUser.Email, i_can_teach: iCanTeach, they_can_teach: theyCanTeach, overall_score: Math.round((teachScore + learnScore) / 2) });
      }
    }
    matches.sort((a, b) => b.overall_score - a.overall_score);
    res.json({ success: true, matches });
  } catch (error) {
    res.status(500).json({ message: "Failed to find matches", error: error.message });
  }
});

// ============ CHAT ============
app.get("/api/chat/conversations", authenticateToken, async (req, res) => {
  try {
    const [conversations] = await db.query("SELECT c.Conversation_ID as id, CASE WHEN c.User1_ID = ? THEN c.User2_ID ELSE c.User1_ID END as other_user_id, u.Name as name FROM conversations c JOIN users u ON u.User_ID = CASE WHEN c.User1_ID = ? THEN c.User2_ID ELSE c.User1_ID END WHERE c.User1_ID = ? OR c.User2_ID = ?", [req.userId, req.userId, req.userId, req.userId]);
    res.json({ success: true, conversations });
  } catch (error) {
    res.status(500).json({ message: "Failed to fetch conversations", error: error.message });
  }
});

app.get("/api/chat/messages/:conversationId", authenticateToken, async (req, res) => {
  try {
    const [messages] = await db.query("SELECT * FROM messages WHERE Conversation_ID = ? ORDER BY Created_At ASC", [req.params.conversationId]);
    res.json({ success: true, messages });
  } catch (error) {
    res.status(500).json({ message: "Failed to fetch messages", error: error.message });
  }
});

app.post("/api/chat/conversations", authenticateToken, async (req, res) => {
  try {
    const { userId2 } = req.body;
    const [existing] = await db.query("SELECT Conversation_ID FROM conversations WHERE (User1_ID = ? AND User2_ID = ?) OR (User1_ID = ? AND User2_ID = ?)", [req.userId, userId2, userId2, req.userId]);
    if (existing.length > 0) return res.json({ success: true, conversationId: existing[0].Conversation_ID });
    const [result] = await db.query("INSERT INTO conversations (User1_ID, User2_ID) VALUES (?, ?)", [req.userId, userId2]);
    res.status(201).json({ success: true, conversationId: result.insertId });
  } catch (error) {
    res.status(500).json({ message: "Failed to create conversation", error: error.message });
  }
});

app.post("/api/chat/messages", authenticateToken, async (req, res) => {
  try {
    const { conversationId, message } = req.body;
    if (!conversationId || !message) return res.status(400).json({ message: "Fields required" });
    const [result] = await db.query("INSERT INTO messages (Conversation_ID, Sender_ID, Message) VALUES (?, ?, ?)", [conversationId, req.userId, message]);
    res.status(201).json({ success: true, messageId: result.insertId });
  } catch (error) {
    res.status(500).json({ message: "Failed to send message", error: error.message });
  }
});

// ============ ANALYTICS TRACKING ============
app.post("/api/analytics/track", async (req, res) => {
  try {
    const { event_type, page_url, referrer, session_id, metadata } = req.body;
    const user_agent = req.headers["user-agent"] || null;
    const ip_address = req.headers["x-forwarded-for"] || req.ip || null;
    let user_id = null;
    const authHeader = req.headers["authorization"];
    if (authHeader) {
      try { user_id = jwt.verify(authHeader.split(" ")[1], process.env.JWT_SECRET).id; } catch (e) {}
    }
    const final_user_id = req.body.user_id || user_id;
    await db.query(
      "INSERT INTO analytics_events (user_id, event_type, page_url, referrer, user_agent, ip_address, session_id, metadata) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
      [final_user_id, event_type || "page_view", page_url || "/", referrer || null, user_agent, ip_address, session_id || null, JSON.stringify(metadata || {})]
    );
    res.json({ success: true });
  } catch (error) {
    res.status(500).json({ message: "Tracking failed", error: error.message });
  }
});

const PORT = process.env.PORT || 5000;
app.listen(PORT, () => console.log(`🚀 Server fully running with Secure Groq Evaluation on port ${PORT}`));

export default app;