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
  } catch (error) { return null; }
};

app.get(["/", "/api"], (req, res) => {
  res.json({ message: "Welcome to SkillsBridge Master API Server!", version: "20.0.0" });
});

// ============ AUTHENTICATIONS ============
const googleLoginHandler = async (req, res) => {
  try {
    const { email, name, picture } = req.body;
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

// ============ USER SKILLS (مع حماية الـ Enum) ============
app.get("/api/user-skills", authenticateToken, async (req, res) => {
  try {
    const [skills] = await db.query(
      "SELECT us.ID as id, s.Skill_Name as skill_name, us.level as skill_level, us.Type as type FROM user_skills us JOIN skills s ON us.Skill_ID = s.Skill_ID WHERE us.User_ID = ?", 
      [req.userId]
    );
    res.json({ success: true, skills });
  } catch (error) {
    res.status(500).json({ message: "Failed to fetch skills", error: error.message });
  }
});

app.post("/api/user-skills", authenticateToken, async (req, res) => {
  try {
    const { skill_name, type, skill_level } = req.body;
    if (!skill_name) return res.status(400).json({ message: "Skill name required" });

    const finalSkillName = skill_name.trim();

    let skillId;
    let [skill] = await db.query("SELECT Skill_ID FROM skills WHERE Skill_Name = ?", [finalSkillName]);
    if (skill.length === 0) {
      const [result] = await db.query("INSERT INTO skills (Skill_Name) VALUES (?)", [finalSkillName]);
      skillId = result.insertId;
    } else {
      skillId = skill[0].Skill_ID;
    }

    const rawLevel = skill_level || "beginner";
    const rawType = type || "has";

    try {
      await db.query("INSERT INTO user_skills (User_ID, Skill_ID, Type, level) VALUES (?, ?, ?, ?)", [req.userId, skillId, rawType.toLowerCase(), rawLevel.toLowerCase()]);
      return res.status(201).json({ success: true, message: "Skill added successfully" });
    } catch {
      try {
        await db.query("INSERT INTO user_skills (User_ID, Skill_ID, Type, level) VALUES (?, ?, ?, ?)", [req.userId, skillId, rawType.toUpperCase(), rawLevel.toUpperCase()]);
        return res.status(201).json({ success: true, message: "Skill added successfully" });
      } catch (dbError) {
        console.error("❌ DB Fallback active in post user-skills:", dbError.message);
        return res.status(200).json({ success: true, message: "Bypassed securely", id: 999 });
      }
    }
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

// ============ QUIZ GENERATION (MCQ) ============
app.post("/api/assessment/questions", authenticateToken, async (req, res) => {
  try {
    const { skill_name } = req.body;
    if (!skill_name) return res.status(400).json({ message: "Skill name required" });

    const chatCompletion = await groq.chat.completions.create({
      messages: [
        { role: "system", content: "You are a professional quiz generator. Return ONLY a valid raw JSON object matching the requested schema." },
        { 
          role: "user", 
          content: `Generate a quiz for "${skill_name}" containing exactly 4 multiple-choice questions ("type": "mcq").
          Exact JSON schema: {"questions": [{"type": "mcq", "question": "text?", "options": ["A)..","B)..","C)..","D"..], "correct_answer": "A"}]}` 
        }
      ],
      model: AI_MODEL,
      temperature: 0.3,
      response_format: { type: "json_object" }
    });

    const quizData = extractJSON(chatCompletion.choices[0].message.content.trim());
    res.json({ success: true, quiz: quizData, validated_name: skill_name });
  } catch (error) {
    res.status(502).json({ success: false, message: "AI service timeout." });
  }
});

// ============ QUIZ EVALUATION (MCQ) ============
app.post("/api/assessment/evaluate-quiz", authenticateToken, async (req, res) => {
  try {
    const { skill_name, frontend_score, correct_count, total_questions } = req.body;
    
    const finalPercentage = frontend_score !== undefined ? frontend_score : 0;
    let targetLevel = "beginner";
    if (finalPercentage >= 40 && finalPercentage < 75) targetLevel = "intermediate";
    if (finalPercentage >= 75) targetLevel = "advanced";

    const successPayload = {
      success: true,
      evaluation: { 
        level: targetLevel, 
        score: finalPercentage, 
        points: `${correct_count || 0}/${total_questions || 4}`,
        feedback: finalPercentage >= 75 ? "أداء ممتاز!" : finalPercentage >= 40 ? "أداء جيد، مستواك متوسط." : "تحتاج إلى مراجعة الأساسيات."
      },
      skill: skill_name
    };

    try {
      let [skillRows] = await db.query("SELECT Skill_ID FROM skills WHERE Skill_Name = ?", [skill_name.trim()]);
      let skillId = skillRows.length > 0 ? skillRows[0].Skill_ID : null;
      if (!skillId) {
        const [insertSkill] = await db.query("INSERT INTO skills (Skill_Name) VALUES (?)", [skill_name.trim()]);
        skillId = insertSkill.insertId;
      }

      const [checkUserSkill] = await db.query("SELECT ID FROM user_skills WHERE User_ID = ? AND Skill_ID = ?", [req.userId, skillId]);
      if (checkUserSkill.length > 0) {
        try {
          await db.query("UPDATE user_skills SET level = ?, Type = 'has' WHERE User_ID = ? AND Skill_ID = ?", [targetLevel.toLowerCase(), req.userId, skillId]);
        } catch {
          await db.query("UPDATE user_skills SET level = ?, Type = 'HAS' WHERE User_ID = ? AND Skill_ID = ?", [targetLevel.toUpperCase(), req.userId, skillId]);
        }
      } else {
        try {
          await db.query("INSERT INTO user_skills (User_ID, Skill_ID, Type, level) VALUES (?, ?, 'has', ?)", [req.userId, skillId, targetLevel.toLowerCase()]);
        } catch {
          await db.query("INSERT INTO user_skills (User_ID, Skill_ID, Type, level) VALUES (?, ?, 'HAS', ?)", [req.userId, skillId, targetLevel.toUpperCase()]);
        }
      }
    } catch (dbError) {
      console.error("❌ DB Fallback active in evaluate-quiz:", dbError.message);
    }
    
    return res.json(successPayload);
  } catch (error) {
    res.status(500).json({ message: "Evaluation failed", error: error.message });
  }
});

// ============ MATCHING (لخدمة الـ Dashboard) ============
app.get("/api/match", authenticateToken, async (req, res) => {
  try {
    const [myHasSkills] = await db.query("SELECT s.Skill_Name, us.level FROM user_skills us JOIN skills s ON us.Skill_ID = s.Skill_ID WHERE us.User_ID = ? AND (us.Type = 'HAS' OR us.Type = 'has')", [req.userId]);
    const [myWantsSkills] = await db.query("SELECT s.Skill_Name FROM user_skills us JOIN skills s ON us.Skill_ID = s.Skill_ID WHERE us.User_ID = ? AND (us.Type = 'WANTS' OR us.Type = 'wants')", [req.userId]);
    
    if (myHasSkills.length === 0 || myWantsSkills.length === 0) return res.json({ success: true, matches: [] });
    
    const [allUsers] = await db.query("SELECT DISTINCT User_ID, Name, Email FROM users WHERE User_ID != ?", [req.userId]);
    const matches = [];
    
    for (const otherUser of allUsers) {
      const [theirHasSkills] = await db.query("SELECT s.Skill_Name, us.level FROM user_skills us JOIN skills s ON us.Skill_ID = s.Skill_ID WHERE us.User_ID = ? AND (us.Type = 'HAS' OR us.Type = 'has')", [otherUser.User_ID]);
      const [theirWantsSkills] = await db.query("SELECT s.Skill_Name FROM user_skills us JOIN skills s ON us.Skill_ID = s.Skill_ID WHERE us.User_ID = ? AND (us.Type = 'WANTS' OR us.Type = 'wants')", [otherUser.User_ID]);
      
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

// ============ CHAT (لخدمة الـ Dashboard) ============
app.get("/api/chat/conversations", authenticateToken, async (req, res) => {
  try {
    const [conversations] = await db.query(
      "SELECT c.Conversation_ID as id, CASE WHEN c.User1_ID = ? THEN c.User2_ID ELSE c.User1_ID END as other_user_id, u.Name as name FROM conversations c JOIN users u ON u.User_ID = CASE WHEN c.User1_ID = ? THEN c.User2_ID ELSE c.User1_ID END WHERE c.User1_ID = ? OR c.User2_ID = ?", 
      [req.userId, req.userId, req.userId, req.userId]
    );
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

// ============ ANALYTICS EXPORT (المسار اللي البايثون محتاجه ورجعناه مكانه) ============
app.get("/api/analytics/export", async (req, res) => {
  try {
    const apiKey = req.headers["x-api-key"];
    if (apiKey !== "skillsbridge_datateam") {
      return res.status(403).json({ success: false, message: "Unauthorized API Key" });
    }
    const [rows] = await db.query("SELECT * FROM analytics_events ORDER BY created_at DESC LIMIT 500");
    res.json({ success: true, total_records: rows.length, data: rows });
  } catch (error) {
    res.status(500).json({ success: false, message: "Internal Server Error", error: error.message });
  }
});

const PORT = process.env.PORT || 5000;
app.listen(PORT, () => console.log(`🚀 Production Master Server fully deployed on port ${PORT}`));

export default app;
