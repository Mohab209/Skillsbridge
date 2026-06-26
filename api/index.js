import express from "express";
import cors from "cors";
import dotenv from "dotenv";
import bcrypt from "bcrypt";
import jwt from "jsonwebtoken";
import mysql from "mysql2/promise";
import { OAuth2Client } from "google-auth-library";
import fetch from "node-fetch";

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
  jwt.verify(token, process.env.JWT_SECRET, (err, user) => {
    if (err) return res.status(403).json({ message: "Invalid token" });
    req.userId = user.id;
    next();
  });
};

// ============ AUTH ROUTES ============
app.post("/api/auth/register", async (req, res) => {
  try {
    const { email, password, name } = req.body;
    const [existing] = await db.query("SELECT id FROM users WHERE email = ?", [email]);
    if (existing.length > 0) return res.status(400).json({ message: "User already exists" });
    const hashedPassword = await bcrypt.hash(password, 10);
    const [result] = await db.query("INSERT INTO users (email, password, name) VALUES (?, ?, ?)", [email, hashedPassword, name]);
    const token = jwt.sign({ id: result.insertId }, process.env.JWT_SECRET, { expiresIn: "7d" });
    res.status(201).json({ success: true, token, user: { id: result.insertId, email, name } });
  } catch (error) {
    res.status(500).json({ message: "Registration failed", error: error.message });
  }
});

app.post("/api/auth/login", async (req, res) => {
  try {
    const { email, password } = req.body;
    const [users] = await db.query("SELECT id, email, password, name FROM users WHERE email = ?", [email]);
    if (users.length === 0) return res.status(401).json({ message: "Invalid credentials" });
    const user = users[0];
    const isValid = await bcrypt.compare(password, user.password);
    if (!isValid) return res.status(401).json({ message: "Invalid credentials" });
    const token = jwt.sign({ id: user.id }, process.env.JWT_SECRET, { expiresIn: "7d" });
    res.json({ success: true, token, user: { id: user.id, email: user.email, name: user.name } });
  } catch (error) {
    res.status(500).json({ message: "Login failed", error: error.message });
  }
});

app.post("/api/auth/google", async (req, res) => {
  try {
    const { token } = req.body;
    const ticket = await googleClient.verifyIdToken({ idToken: token, audience: process.env.GOOGLE_CLIENT_ID });
    const payload = ticket.getPayload();
    const { email, name, picture } = payload;
    let [users] = await db.query("SELECT id, email, name FROM users WHERE email = ?", [email]);
    let userId;
    if (users.length === 0) {
      const [result] = await db.query("INSERT INTO users (email, name, picture) VALUES (?, ?, ?)", [email, name, picture]);
      userId = result.insertId;
    } else {
      userId = users[0].id;
    }
    const jwtToken = jwt.sign({ id: userId }, process.env.JWT_SECRET, { expiresIn: "7d" });
    res.json({ success: true, token: jwtToken, user: { id: userId, email, name, picture } });
  } catch (error) {
    res.status(500).json({ message: "Google login failed", error: error.message });
  }
});

// ============ USER SKILLS ROUTES ============
app.get("/api/user-skills", authenticateToken, async (req, res) => {
  try {
    const [skills] = await db.query("SELECT * FROM user_skills WHERE user_id = ?", [req.userId]);
    res.json({ success: true, skills });
  } catch (error) {
    res.status(500).json({ message: "Failed to fetch skills", error: error.message });
  }
});

app.post("/api/user-skills", authenticateToken, async (req, res) => {
  try {
    const { skill_name, skill_level, description, category } = req.body;
    const [result] = await db.query(
      "INSERT INTO user_skills (user_id, skill_name, skill_level, description, category) VALUES (?, ?, ?, ?, ?)",
      [req.userId, skill_name, skill_level, description, category]
    );
    res.status(201).json({ success: true, message: "Skill added", skillId: result.insertId });
  } catch (error) {
    res.status(500).json({ message: "Failed to add skill", error: error.message });
  }
});

app.delete("/api/user-skills/:id", authenticateToken, async (req, res) => {
  try {
    await db.query("DELETE FROM user_skills WHERE id = ? AND user_id = ?", [req.params.id, req.userId]);
    res.json({ success: true, message: "Skill deleted" });
  } catch (error) {
    res.status(500).json({ message: "Failed to delete skill", error: error.message });
  }
});

// ============ MATCH ROUTES ============
app.get("/api/match", authenticateToken, async (req, res) => {
  try {
    const [userSkills] = await db.query("SELECT skill_name FROM user_skills WHERE user_id = ?", [req.userId]);
    if (userSkills.length === 0) return res.json({ success: true, matches: [] });
    const skillNames = userSkills.map((s) => s.skill_name);
    const [matches] = await db.query(
      'SELECT DISTINCT u.id, u.name, u.email, u.picture, us.skill_name, us.skill_level FROM users u JOIN user_skills us ON u.id = us.user_id WHERE u.id != ? AND us.skill_name IN (?) ORDER BY u.name',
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
      'SELECT DISTINCT CASE WHEN m.sender_id = ? THEN m.receiver_id ELSE m.sender_id END as other_user_id, u.name, u.picture, m.message as last_message, m.created_at as last_message_time FROM messages m JOIN users u ON u.id = CASE WHEN m.sender_id = ? THEN m.receiver_id ELSE m.sender_id END WHERE m.sender_id = ? OR m.receiver_id = ? ORDER BY m.created_at DESC',
      [req.userId, req.userId, req.userId, req.userId]
    );
    res.json({ success: true, conversations });
  } catch (error) {
    res.status(500).json({ message: "Failed to fetch conversations", error: error.message });
  }
});

app.get("/api/chat/messages/:otherUserId", authenticateToken, async (req, res) => {
  try {
    const [messages] = await db.query(
      'SELECT * FROM messages WHERE (sender_id = ? AND receiver_id = ?) OR (sender_id = ? AND receiver_id = ?) ORDER BY created_at ASC',
      [req.userId, req.params.otherUserId, req.params.otherUserId, req.userId]
    );
    res.json({ success: true, messages });
  } catch (error) {
    res.status(500).json({ message: "Failed to fetch messages", error: error.message });
  }
});

app.post("/api/chat/messages", authenticateToken, async (req, res) => {
  try {
    const { receiverId, message } = req.body;
    const [result] = await db.query(
      "INSERT INTO messages (sender_id, receiver_id, message) VALUES (?, ?, ?)",
      [req.userId, receiverId, message]
    );
    res.status(201).json({ success: true, message: "Message sent", messageId: result.insertId });
  } catch (error) {
    res.status(500).json({ message: "Failed to send message", error: error.message });
  }
});

// ============ ASSESSMENT ROUTES ============
app.post("/api/assessment", authenticateToken, async (req, res) => {
  try {
    const { skill_name, description } = req.body;
    const prompt = 'Assess this skill: ' + skill_name + ' - ' + description;
    const response = await fetch("https://open.bigmodel.cn/api/paas/v4/chat/completions", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: 'Bearer ' + process.env.GLM_API_KEY,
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

// ============ HEALTH CHECK ============
app.get("/api/health", (req, res) => {
  res.json({ status: "OK", timestamp: new Date().toISOString(), version: "1.0.0" });
});

app.get("/api", (req, res) => {
  res.json({ message: "SkillsBridge API", version: "1.0.0" });
});

// Export as Vercel serverless function (ONE function only!)
export default app;
