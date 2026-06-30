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

// Skill similarity function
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
    const selectQuery = "SELECT User_ID FROM users WHERE Email = ?";
    const [existing] = await db.query(selectQuery, [email]);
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

// BIDIRECTIONAL SKILL EXCHANGE MATCHING
app.get("/api/match", authenticateToken, async (req, res) => {
  try {
    // 1. Get current user's HAS skills
    const hasQuery = "SELECT s.Skill_Name, us.level FROM user_skills us JOIN skills s ON us.Skill_ID = s.Skill_ID WHERE us.User_ID = ? AND us.Type = 'HAS'";
    const [myHasSkills] = await db.query(hasQuery, [req.userId]);
    
    // 2. Get current user's WANTS skills
    const wantsQuery = "SELECT s.Skill_Name, us.level FROM user_skills us JOIN skills s ON us.Skill_ID = s.Skill_ID WHERE us.User_ID = ? AND us.Type = 'WANTS'";
    const [myWantsSkills] = await db.query(wantsQuery, [req.userId]);
    
    if (myHasSkills.length === 0 || myWantsSkills.length === 0) {
      return res.json({ 
        success: true, 
        matches: [],
        message: "You need both HAS and WANTS skills to find matches"
      });
    }
    
    // 3. Get all other users with their skills
    const allUsersQuery = "SELECT DISTINCT u.User_ID, u.Name, u.Email FROM users u WHERE u.User_ID != ?";
    const [allUsers] = await db.query(allUsersQuery, [req.userId]);
    
    const matches = [];
    
    // 4. For each user, check bidirectional match
    for (const otherUser of allUsers) {
      // Get their HAS skills
      const theirHasQuery = "SELECT s.Skill_Name, us.level FROM user_skills us JOIN skills s ON us.Skill_ID = s.Skill_ID WHERE us.User_ID = ? AND us.Type = 'HAS'";
      const [theirHasSkills] = await db.query(theirHasQuery, [otherUser.User_ID]);
      
      // Get their WANTS skills
      const theirWantsQuery = "SELECT s.Skill_Name, us.level FROM user_skills us JOIN skills s ON us.Skill_ID = s.Skill_ID WHERE us.User_ID = ? AND us.Type = 'WANTS'";
      const [theirWantsSkills] = await db.query(theirWantsQuery, [otherUser.User_ID]);
      
      // Check: Do I have something they want?
      let iCanTeach = [];
      let teachScore = 0;
      for (const mySkill of myHasSkills) {
        for (const theirWant of theirWantsSkills) {
          const similarity = calculateSimilarity(mySkill.Skill_Name, theirWant.Skill_Name);
          if (similarity >= 60) {
            iCanTeach.push({
              my_skill: mySkill.Skill_Name,
              their_want: theirWant.Skill_Name,
              similarity: similarity
            });
            teachScore = Math.max(teachScore, similarity);
          }
        }
      }
      
      // Check: Do they have something I want?
      let theyCanTeach = [];
      let learnScore = 0;
      for (const theirSkill of theirHasSkills) {
        for (const myWant of myWantsSkills) {
          const similarity = calculateSimilarity(theirSkill.Skill_Name, myWant.Skill_Name);
          if (similarity >= 60) {
            theyCanTeach.push({
              their_skill: theirSkill.Skill_Name,
              my_want: myWant.Skill_Name,
              similarity: similarity
            });
            learnScore = Math.max(learnScore, similarity);
          }
        }
      }
      
      // BIDIRECTIONAL MATCH: Both conditions must be true
      if (iCanTeach.length > 0 && theyCanTeach.length > 0) {
        const overallScore = Math.round((teachScore + learnScore) / 2);
        matches.push({
          id: otherUser.User_ID,
          name: otherUser.Name,
          email: otherUser.Email,
          i_can_teach: iCanTeach,
          they_can_teach: theyCanTeach,
          teach_score: teachScore,
          learn_score: learnScore,
          overall_score: overallScore
        });
      }
    }
    
    // Sort by overall score
    matches.sort((a, b) => b.overall_score - a.overall_score);
    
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
