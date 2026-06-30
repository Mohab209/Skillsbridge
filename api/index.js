import express from "express";
import cors from "cors";
import dotenv from "dotenv";
import bcrypt from "bcrypt";
import jwt from "jsonwebtoken";
import mysql from "mysql2/promise";
import { OAuth2Client } from "google-auth-library";

dotenv.config();

const app = express();

app.use(cors({
  origin: process.env.ALLOWED_ORIGINS?.split(",") || ["http://localhost:5173"],
  credentials: true
}));
app.use(express.json());

// Database connection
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

// Google OAuth client
const googleClient = new OAuth2Client(process.env.GOOGLE_CLIENT_ID);

// Auth middleware
const authenticateToken = (req, res, next) => {
  const authHeader = req.headers["authorization"];
  const token = authHeader && authHeader.split(" ")[1];
  if (!token) return res.status(401).json({ message: "Access token required" });
  jwt.verify(token, process.env.JWT_SECRET, (err, decoded) => {
    if (err) return res.status(403).json({ message: "Invalid token" });
    req.userId = decoded.id;
    next();
  });
};

// ============ HEALTH CHECK ============
app.get("/api/health", async (req, res) => {
  try {
    const [rows] = await db.query("SELECT 1");
    res.json({ status: "OK", database: "Connected", timestamp: new Date().toISOString() });
  } catch (error) {
    res.status(500).json({ status: "ERROR", error: error.message });
  }
});

app.get("/api", (req, res) => {
  res.json({ message: "SkillsBridge API", version: "1.0.0" });
});

// ============ AUTH ROUTES ============
app.post("/api/auth/register", async (req, res) => {
  try {
    const { email, password, name } = req.body;
    if (!email || !password || !name) {
      return res.status(400).json({ message: "All fields are required" });
    }
    const [existing] = await db.query("SELECT User_ID FROM users WHERE Email = ?", [email]);
    if (existing.length > 0) return res.status(400).json({ message: "User already exists" });
    const hashedPassword = await bcrypt.hash(password, 10);
    const [result] = await db.query(
      "INSERT INTO users (Email, Password_Hash, Name) VALUES (?, ?, ?)",
      [email, hashedPassword, name]
    );
    const token = jwt.sign({ id: result.insertId }, process.env.JWT_SECRET, { expiresIn: "7d" });
    res.status(201).json({
      success: true,
      token,
      user: { id: result.insertId, email, name }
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
    const isValid = await bcrypt.compare(password, user.Password_Hash);
    if (!isValid) return res.status(401).json({ message: "Invalid credentials" });
    const token = jwt.sign({ id: user.User_ID }, process.env.JWT_SECRET, { expiresIn: "7d" });
    res.json({
      success: true,
      token,
      user: { id: user.User_ID, email: user.Email, name: user.Name }
    });
  } catch (error) {
    console.error("Login error:", error);
    res.status(500).json({ message: "Login failed", error: error.message });
  }
});

app.post("/api/auth/google", async (req, res) => {
  try {
    const { token } = req.body;
    if (!token) return res.status(400).json({ message: "Token required" });
    const ticket = await googleClient.verifyIdToken({
      idToken: token,
      audience: process.env.GOOGLE_CLIENT_ID
    });
    const payload = ticket.getPayload();
    const { email, name, picture } = payload;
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
      user: { id: userId, email, name, picture }
    });
  } catch (error) {
    console.error("Google login error:", error);
    res.status(500).json({ message: "Google login failed", error: error.message });
  }
});

// ============ USER SKILLS ROUTES ============
app.get("/api/user-skills", authenticateToken, async (req, res) => {
  try {
    const [skills] = await db.query(
      SELECT us.ID, s.Skill_Name, us.level, us.Type 
       FROM user_skills us 
       JOIN skills s ON us.Skill_ID = s.Skill_ID 
       WHERE us.User_ID = ?,
      [req.userId]
    );
    res.json({ success: true, skills });
  } catch (error) {
    console.error("Get skills error:", error);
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
    console.error("Add skill error:", error);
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

// ============ MATCH ROUTES ============
app.get("/api/match", authenticateToken, async (req, res) => {
  try {
    const [userSkills] = await db.query(
      SELECT s.Skill_Name FROM user_skills us 
       JOIN skills s ON us.Skill_ID = s.Skill_ID 
       WHERE us.User_ID = ? AND us.Type = 'HAS',
      [req.userId]
    );
    if (userSkills.length === 0) return res.json({ success: true, matches: [] });
    const skillNames = userSkills.map((s) => s.Skill_Name);
    const [matches] = await db.query(
      SELECT DISTINCT u.User_ID, u.Name, u.Email, s.Skill_Name, us.level
       FROM users u
       JOIN user_skills us ON u.User_ID = us.User_ID
       JOIN skills s ON us.Skill_ID = s.Skill_ID
       WHERE u.User_ID != ? AND s.Skill_Name IN (?) AND us.Type = 'WANTS'
       ORDER BY u.Name,
      [req.userId, skillNames]
    );
    res.json({ success: true, matches });
  } catch (error) {
    res.status(500).json({ message: "Failed to find matches", error: error.message });
  }
});

// ============ CHAT ROUTES ============
app.get("/api/chat/conversations", authenticateToken, async (req, res) => {
  try {
    const [conversations] = await db.query(
      SELECT c.Conversation_ID,
       CASE WHEN c.User1_ID = ? THEN c.User2_ID ELSE c.User1_ID END as other_user_id,
       u.Name,
       (SELECT Message FROM messages WHERE Conversation_ID = c.Conversation_ID ORDER BY Created_At DESC LIMIT 1) as last_message,
       (SELECT Created_At FROM messages WHERE Conversation_ID = c.Conversation_ID ORDER BY Created_At DESC LIMIT 1) as last_message_time
       FROM conversations c
       JOIN users u ON u.User_ID = CASE WHEN c.User1_ID = ? THEN c.User2_ID ELSE c.User1_ID END
       WHERE c.User1_ID = ? OR c.User2_ID = ?
       ORDER BY last_message_time DESC,
      [req.userId, req.userId, req.userId, req.userId]
    );
    res.json({ success: true, conversations });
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
    res.json({ success: true, messages });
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

// ============ ASSESSMENT ROUTE ============
app.post("/api/assessment", authenticateToken, async (req, res) => {
  try {
    const { skill_name, description } = req.body;
    res.json({
      success: true,
      assessment: "AI assessment feature coming soon for: " + skill_name
    });
  } catch (error) {
    res.status(500).json({ message: "Assessment failed", error: error.message });
  }
});

export default app;
