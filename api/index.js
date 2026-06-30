import express from "express";
import cors from "cors";
import dotenv from "dotenv";
import mysql from "mysql2/promise";
import jwt from "jsonwebtoken";
import crypto from "crypto";
import fetch from "node-fetch";

dotenv.config();

const app = express();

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
  connectionLimit: 10,
  timezone: "Z",
  ssl: process.env.NODE_ENV === "production" ? { rejectUnauthorized: false } : false
});

const hashPassword = async (password) => {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.pbkdf2Sync(password, salt, 1000, 64, 'sha512').toString('hex');
  return salt + ':' + hash;
};

const verifyPassword = async (password, stored) => {
  const parts = stored.split(':');
  const salt = parts[0];
  const hash = parts[1];
  const newHash = crypto.pbkdf2Sync(password, salt, 1000, 64, 'sha512').toString('hex');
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

app.get("/api/health", async (req, res) => {
  try {
    await db.query("SELECT 1");
    res.json({ status: "OK", database: "Connected", timestamp: new Date().toISOString() });
  } catch (error) {
    res.status(500).json({ status: "ERROR", error: error.message });
  }
});

app.get("/api", (req, res) => {
  res.json({ message: "SkillsBridge API", version: "2.0.0" });
});

app.post("/api/auth/register", async (req, res) => {
  try {
    const { email, password, name } = req.body;
    if (!email || !password || !name) {
      return res.status(400).json({ message: "All fields are required" });
    }
    const [existing] = await db.query("SELECT User_ID FROM users WHERE Email = ?", [email]);
    if (existing.length > 0) return res.status(400).json({ message: "User already exists" });
    
    const hashedPassword = await hashPassword(password);
    const [result] = await db.query(
      "INSERT INTO users (Email, Password_Hash, Name) VALUES (?, ?, ?)",
      [email, hashedPassword, name]
    );
    const token = jwt.sign({ id: result.insertId }, process.env.JWT_SECRET, { expiresIn: "7d" });
    res.status(201).json({
      success: true,
      token: token,
      user: { id: result.insertId, email: email, name: name }
    });
  } catch (error) {
    console.error("Register error:", error);
    res.status(500).json({ message: "Registration failed", error: error.message });
  }
});

app.post("/api/auth/login", async (req, res) => {
  try {
    const { email, password } = req.body;
    if (!email || !password) {
      return res.status(400).json({ message: "Email and password required" });
    }
    const [users] = await db.query(
      "SELECT User_ID, Email, Password_Hash, Name FROM users WHERE Email = ?",
      [email]
    );
    if (users.length === 0) return res.status(401).json({ message: "Invalid credentials" });
    const user = users[0];
    
    const isValid = await verifyPassword(password, user.Password_Hash);
    if (!isValid) return res.status(401).json({ message: "Invalid credentials" });
    
    const token = jwt.sign({ id: user.User_ID }, process.env.JWT_SECRET, { expiresIn: "7d" });
    res.json({
      success: true,
      token: token,
      user: { id: user.User_ID, email: user.Email, name: user.Name }
    });
  } catch (error) {
    console.error("Login error:", error);
    res.status(500).json({ message: "Login failed", error: error.message });
  }
});

app.post("/api/auth/google", async (req, res) => {
  try {
    const { token, email, name } = req.body;
    if (!email || !name) {
      return res.status(400).json({ message: "Email and name required" });
    }
    
    let [users] = await db.query("SELECT User_ID, Email, Name FROM users WHERE Email = ?", [email]);
    let userId;
    if (users.length === 0) {
      const [result] = await db.query(
        "INSERT INTO users (Email, Name) VALUES (?, ?)",
        [email, name]
      );
      userId = result.insertId;
    } else {
      userId = users[0].User_ID;
    }
    
    const jwtToken = jwt.sign({ id: userId }, process.env.JWT_SECRET, { expiresIn: "7d" });
    res.json({
      success: true,
      token: jwtToken,
      user: { id: userId, email: email, name: name }
    });
  } catch (error) {
    console.error("Google login error:", error);
    res.status(500).json({ message: "Google login failed", error: error.message });
  }
});

app.get("/api/user-skills", authenticateToken, async (req, res) => {
  try {
    const [skills] = await db.query(
      "SELECT us.ID as id, s.Skill_Name as skill_name, us.level as skill_level, us.Type as type FROM user_skills us JOIN skills s ON us.Skill_ID = s.Skill_ID WHERE us.User_ID = ?",
      [req.userId]
    );
    res.json({ success: true, skills: skills });
  } catch (error) {
    res.status(500).json({ message: "Failed to fetch skills", error: error.message });
  }
});

app.post("/api/user-skills", authenticateToken, async (req, res) => {
  try {
    const { skill_name, skill_level, type } = req.body;
    if (!skill_name) return res.status(400).json({ message: "Skill name required" });
    
    let [skill] = await db.query("SELECT Skill_ID FROM skills WHERE Skill_Name = ?", [skill_name]);
    let skillId;
    if (skill.length === 0) {
      const [result] = await db.query("INSERT INTO skills (Skill_Name) VALUES (?)", [skill_name]);
      skillId = result.insertId;
    } else {
      skillId = skill[0].Skill_ID;
    }
    
    const [result] = await db.query(
      "INSERT INTO user_skills (User_ID, Skill_ID, Type, level) VALUES (?, ?, ?, ?)",
      [req.userId, skillId, type || 'HAS', skill_level || 'intermediate']
    );
    res.status(201).json({ success: true, message: "Skill added", id: result.insertId });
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

// ============ AI SEMANTIC MATCHING ============
// ?????? GLM API ???? ?????? ??????? ??? skills
app.get("/api/match", authenticateToken, async (req, res) => {
  try {
    // 1. Get user's skills (HAS)
    const [userSkills] = await db.query(
      "SELECT s.Skill_Name FROM user_skills us JOIN skills s ON us.Skill_ID = s.Skill_ID WHERE us.User_ID = ? AND us.Type = 'HAS'",
      [req.userId]
    );
    
    if (userSkills.length === 0) return res.json({ success: true, matches: [] });
    
    // 2. Get all users who want skills (WANTS)
    const [allWants] = await db.query(
      SELECT u.User_ID, u.Name, u.Email, s.Skill_Name as wanted_skill, us.level as wanted_level
       FROM users u
       JOIN user_skills us ON u.User_ID = us.User_ID
       JOIN skills s ON us.Skill_ID = s.Skill_ID
       WHERE u.User_ID != ? AND us.Type = 'WANTS',
      [req.userId]
    );
    
    if (allWants.length === 0) return res.json({ success: true, matches: [] });
    
    // 3. Use GLM AI for semantic matching
    const userSkillList = userSkills.map(s => s.Skill_Name).join(", ");
    const wantsList = allWants.map(w => ${w.User_ID}:).join("; ");
    
    const prompt = You are a skill matching system. Match skills based on SEMANTIC SIMILARITY (meaning, not exact text).

User HAS these skills: []

Other users WANT these skills (format: UserID:SkillName):


For each wanted skill, determine if it semantically matches any of the user's skills.
Consider:
- Same skill with different names (e.g., "JS" = "JavaScript", "ML" = "Machine Learning")
- Subset/superset relationships (e.g., "Python" matches "Python for Data Analysis")
- Related domains (e.g., "React" matches "Frontend Development")
- Different spellings (e.g., "PostgreSQL" = "Postgres")

Return ONLY a JSON array (no markdown, no code blocks) with this exact format:
[{"userId": 2, "score": 85, "reason": "Python matches Python for Data Analysis"}]

Score should be 0-100. Only include matches with score >= 50.
If no matches, return empty array [].;

    let aiMatches = [];
    
    try {
      const response = await fetch("https://open.bigmodel.cn/api/paas/v4/chat/completions", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: "Bearer " + process.env.GLM_API_KEY,
        },
        body: JSON.stringify({
          model: "glm-4-flash",
          messages: [{ role: "user", content: prompt }],
          temperature: 0.3,
        }),
      });
      
      const data = await response.json();
      const content = data.choices[0].message.content.trim();
      
      // Extract JSON from response (handle markdown code blocks)
      const jsonMatch = content.match(/\[[\s\S]*\]/);
      if (jsonMatch) {
        aiMatches = JSON.parse(jsonMatch[0]);
      }
    } catch (aiError) {
      console.error("AI matching failed, using fallback:", aiError.message);
      // Fallback: simple word overlap matching
      const userWords = userSkillList.toLowerCase().split(/[\s,]+/);
      aiMatches = allWants.map(w => {
        const wantWords = w.wanted_skill.toLowerCase().split(/[\s,]+/);
        const overlap = wantWords.filter(word => 
          userWords.some(uw => uw.includes(word) || word.includes(uw))
        ).length;
        const score = (overlap / Math.max(wantWords.length, 1)) * 100;
        return score >= 50 ? { userId: w.User_ID, score: Math.round(score), reason: "Word overlap" } : null;
      }).filter(Boolean);
    }
    
    // 4. Merge AI results with user data
    const matches = aiMatches.map(aiMatch => {
      const userData = allWants.find(w => w.User_ID === aiMatch.userId);
      if (!userData) return null;
      return {
        id: userData.User_ID,
        name: userData.Name,
        email: userData.Email,
        skill_name: userData.wanted_skill,
        skill_level: userData.wanted_level,
        similarity_score: aiMatch.score,
        match_reason: aiMatch.reason
      };
    }).filter(Boolean);
    
    // Sort by score
    matches.sort((a, b) => b.similarity_score - a.similarity_score);
    
    res.json({ success: true, matches: matches });
  } catch (error) {
    console.error("Match error:", error);
    res.status(500).json({ message: "Failed to find matches", error: error.message });
  }
});

app.get("/api/chat/conversations", authenticateToken, async (req, res) => {
  try {
    const [conversations] = await db.query(
      "SELECT c.Conversation_ID as id, CASE WHEN c.User1_ID = ? THEN c.User2_ID ELSE c.User1_ID END as other_user_id, u.Name as name FROM conversations c JOIN users u ON u.User_ID = CASE WHEN c.User1_ID = ? THEN c.User2_ID ELSE c.User1_ID END WHERE c.User1_ID = ? OR c.User2_ID = ?",
      [req.userId, req.userId, req.userId, req.userId]
    );
    res.json({ success: true, conversations: conversations });
  } catch (error) {
    res.status(500).json({ message: "Failed to fetch conversations", error: error.message });
  }
});

app.get("/api/chat/messages/:conversationId", authenticateToken, async (req, res) => {
  try {
    const [messages] = await db.query(
      "SELECT * FROM messages WHERE Conversation_ID = ? ORDER BY Created_At ASC",
      [req.params.conversationId]
    );
    res.json({ success: true, messages: messages });
  } catch (error) {
    res.status(500).json({ message: "Failed to fetch messages", error: error.message });
  }
});

app.post("/api/chat/conversations", authenticateToken, async (req, res) => {
  try {
    const { userId2 } = req.body;
    const [existing] = await db.query(
      "SELECT Conversation_ID FROM conversations WHERE (User1_ID = ? AND User2_ID = ?) OR (User1_ID = ? AND User2_ID = ?)",
      [req.userId, userId2, userId2, req.userId]
    );
    if (existing.length > 0) {
      return res.json({ success: true, conversationId: existing[0].Conversation_ID });
    }
    const [result] = await db.query(
      "INSERT INTO conversations (User1_ID, User2_ID) VALUES (?, ?)",
      [req.userId, userId2]
    );
    res.status(201).json({ success: true, conversationId: result.insertId });
  } catch (error) {
    res.status(500).json({ message: "Failed to create conversation", error: error.message });
  }
});

app.post("/api/chat/messages", authenticateToken, async (req, res) => {
  try {
    const { conversationId, message } = req.body;
    if (!conversationId || !message) {
      return res.status(400).json({ message: "Conversation ID and message required" });
    }
    const [result] = await db.query(
      "INSERT INTO messages (Conversation_ID, Sender_ID, Message) VALUES (?, ?, ?)",
      [conversationId, req.userId, message]
    );
    res.status(201).json({ success: true, messageId: result.insertId });
  } catch (error) {
    res.status(500).json({ message: "Failed to send message", error: error.message });
  }
});

app.post("/api/assessment", authenticateToken, async (req, res) => {
  try {
    const { skill_name, description } = req.body;
    const prompt = Assess this skill and provide proficiency level:  - ;
    const response = await fetch("https://open.bigmodel.cn/api/paas/v4/chat/completions", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: "Bearer " + process.env.GLM_API_KEY,
      },
      body: JSON.stringify({
        model: "glm-4-flash",
        messages: [{ role: "user", content: prompt }],
      }),
    });
    const data = await response.json();
    res.json({ success: true, assessment: data.choices[0].message.content });
  } catch (error) {
    res.status(500).json({ message: "Assessment failed", error: error.message });
  }
});

export default app;
