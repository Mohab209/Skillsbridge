import express from "express";
import cors from "cors";
import dotenv from "dotenv";
import mysql from "mysql2/promise";
import jwt from "jsonwebtoken";
import crypto from "crypto";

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
    const insertQuery = "INSERT INTO users (Email, Password_Hash, Name) VALUES (?, ?, ?)";
    const [result] = await db.query(insertQuery, [email, hashedPassword, name]);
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
    const selectQuery = "SELECT User_ID, Email, Password_Hash, Name FROM users WHERE Email = ?";
    const [users] = await db.query(selectQuery, [email]);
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
      const insertQuery = "INSERT INTO users (Email, Name) VALUES (?, ?)";
      const [result] = await db.query(insertQuery, [email, name]);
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
    const query = "SELECT us.ID as id, s.Skill_Name as skill_name, us.level as skill_level, us.Type as type FROM user_skills us JOIN skills s ON us.Skill_ID = s.Skill_ID WHERE us.User_ID = ?";
    const [skills] = await db.query(query, [req.userId]);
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
      const insertQuery = "INSERT INTO skills (Skill_Name) VALUES (?)";
      const [result] = await db.query(insertQuery, [skill_name]);
      skillId = result.insertId;
    } else {
      skillId = skill[0].Skill_ID;
    }
    
    const insertQuery = "INSERT INTO user_skills (User_ID, Skill_ID, Type, level) VALUES (?, ?, ?, ?)";
    const [result] = await db.query(insertQuery, [req.userId, skillId, type || "HAS", skill_level || "intermediate"]);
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

app.get("/api/match", authenticateToken, async (req, res) => {
  try {
    const query1 = "SELECT s.Skill_Name FROM user_skills us JOIN skills s ON us.Skill_ID = s.Skill_ID WHERE us.User_ID = ? AND us.Type = 'HAS'";
    const [userSkills] = await db.query(query1, [req.userId]);
    
    if (userSkills.length === 0) return res.json({ success: true, matches: [] });
    
    const query2 = "SELECT u.User_ID, u.Name, u.Email, s.Skill_Name as wanted_skill, us.level as wanted_level FROM users u JOIN user_skills us ON u.User_ID = us.User_ID JOIN skills s ON us.Skill_ID = s.Skill_ID WHERE u.User_ID != ? AND us.Type = 'WANTS'";
    const [allWants] = await db.query(query2, [req.userId]);
    
    if (allWants.length === 0) return res.json({ success: true, matches: [] });
    
    const userSkillList = userSkills.map(s => s.Skill_Name.toLowerCase());
    const matches = [];
    
    allWants.forEach(want => {
      const wantSkill = want.wanted_skill.toLowerCase();
      let maxScore = 0;
      
      userSkillList.forEach(userSkill => {
        if (userSkill === wantSkill) {
          maxScore = 100;
        } else if (userSkill.includes(wantSkill) || wantSkill.includes(userSkill)) {
          maxScore = Math.max(maxScore, 85);
        } else {
          const userWords = userSkill.split(/[\s]+/);
          const wantWords = wantSkill.split(/[\s]+/);
          const commonWords = userWords.filter(w => wantWords.includes(w));
          if (commonWords.length > 0) {
            const score = (commonWords.length / Math.max(userWords.length, wantWords.length)) * 100;
            maxScore = Math.max(maxScore, score);
          }
        }
      });
      
      if (maxScore >= 50) {
        matches.push({
          id: want.User_ID,
          name: want.Name,
          email: want.Email,
          skill_name: want.wanted_skill,
          skill_level: want.wanted_level,
          similarity_score: Math.round(maxScore),
          match_reason: maxScore === 100 ? "Exact match" : maxScore === 85 ? "Partial match" : "Word overlap"
        });
      }
    });
    
    matches.sort((a, b) => b.similarity_score - a.similarity_score);
    
    res.json({ success: true, matches: matches });
  } catch (error) {
    console.error("Match error:", error);
    res.status(500).json({ message: "Failed to find matches", error: error.message });
  }
});

app.get("/api/chat/conversations", authenticateToken, async (req, res) => {
  try {
    const query = "SELECT c.Conversation_ID as id, CASE WHEN c.User1_ID = ? THEN c.User2_ID ELSE c.User1_ID END as other_user_id, u.Name as name FROM conversations c JOIN users u ON u.User_ID = CASE WHEN c.User1_ID = ? THEN c.User2_ID ELSE c.User1_ID END WHERE c.User1_ID = ? OR c.User2_ID = ?";
    const [conversations] = await db.query(query, [req.userId, req.userId, req.userId, req.userId]);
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
    const checkQuery = "SELECT Conversation_ID FROM conversations WHERE (User1_ID = ? AND User2_ID = ?) OR (User1_ID = ? AND User2_ID = ?)";
    const [existing] = await db.query(checkQuery, [req.userId, userId2, userId2, req.userId]);
    if (existing.length > 0) {
      return res.json({ success: true, conversationId: existing[0].Conversation_ID });
    }
    const insertQuery = "INSERT INTO conversations (User1_ID, User2_ID) VALUES (?, ?)";
    const [result] = await db.query(insertQuery, [req.userId, userId2]);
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
    const insertQuery = "INSERT INTO messages (Conversation_ID, Sender_ID, Message) VALUES (?, ?, ?)";
    const [result] = await db.query(insertQuery, [conversationId, req.userId, message]);
    res.status(201).json({ success: true, messageId: result.insertId });
  } catch (error) {
    res.status(500).json({ message: "Failed to send message", error: error.message });
  }
});

app.post("/api/assessment", authenticateToken, async (req, res) => {
  try {
    const { skill_name } = req.body;
    res.json({
      success: true,
      assessment: "AI assessment feature coming soon for: " + skill_name
    });
  } catch (error) {
    res.status(500).json({ message: "Assessment failed", error: error.message });
  }
});

export default app;
