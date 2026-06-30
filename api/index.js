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

// Health Check
app.get("/api/health", async (req, res) => {
  try {
    await db.query("SELECT 1");
    res.json({ status: "OK", database: "Connected", timestamp: new Date().toISOString() });
  } catch (error) {
    res.status(500).json({ status: "ERROR", error: error.message });
  }
});

app.get("/api", (req, res) => {
  res.json({ message: "SkillsBridge API", version: "3.0.0" });
});

// Register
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

// Login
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

// Google Login - IMPORTANT!
app.post("/api/auth/google", async (req, res) => {
  try {
    console.log("Google auth request received:", req.body);
    const { token, email, name, picture } = req.body;
    
    if (!email || !name) {
      return res.status(400).json({ message: "Email and name required" });
    }
    
    console.log("Google auth - Email:", email, "Name:", name);
    
    let [users] = await db.query("SELECT User_ID, Email, Name FROM users WHERE Email = ?", [email]);
    let userId;
    if (users.length === 0) {
      const [result] = await db.query(
        "INSERT INTO users (Email, Name) VALUES (?, ?)",
        [email, name]
      );
      userId = result.insertId;
      console.log("New user created:", userId);
    } else {
      userId = users[0].User_ID;
      console.log("Existing user:", userId);
    }
    
    const jwtToken = jwt.sign({ id: userId }, process.env.JWT_SECRET, { expiresIn: "7d" });
    res.json({
      success: true,
      token: jwtToken,
      user: { id: userId, email: email, name: name, picture: picture }
    });
  } catch (error) {
    console.error("Google login error:", error);
    res.status(500).json({ message: "Google login failed", error: error.message });
  }
});

// Get User Skills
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

// Add Skill
app.post("/api/user-skills", authenticateToken, async (req, res) => {
  try {
    const { skill_name, type } = req.body;
    if (!skill_name) return res.status(400).json({ message: "Skill name required" });
    
    let [skill] = await db.query("SELECT Skill_ID FROM skills WHERE Skill_Name = ?", [skill_name]);
    let skillId;
    if (skill.length === 0) {
      const [result] = await db.query("INSERT INTO skills (Skill_Name) VALUES (?)", [skill_name]);
      skillId = result.insertId;
    } else {
      skillId = skill[0].Skill_ID;
    }
    
    const level = type === "HAS" ? null : null; // Will be set by assessment
    
    const [result] = await db.query(
      "INSERT INTO user_skills (User_ID, Skill_ID, Type, level) VALUES (?, ?, ?, ?)",
      [req.userId, skillId, type || "HAS", level]
    );
    
    res.status(201).json({ 
      success: true, 
      message: type === "HAS" ? "Skill added - assessment required" : "Skill added",
      id: result.insertId,
      needsAssessment: type === "HAS"
    });
  } catch (error) {
    res.status(500).json({ message: "Failed to add skill", error: error.message });
  }
});

// Delete Skill
app.delete("/api/user-skills/:id", authenticateToken, async (req, res) => {
  try {
    await db.query("DELETE FROM user_skills WHERE ID = ? AND User_ID = ?", [req.params.id, req.userId]);
    res.json({ success: true, message: "Skill deleted" });
  } catch (error) {
    res.status(500).json({ message: "Failed to delete skill", error: error.message });
  }
});

// AI Assessment
app.post("/api/assessment", authenticateToken, async (req, res) => {
  try {
    const { skill_name, description, experience_years, projects, skill_id } = req.body;
    
    if (!skill_name) {
      return res.status(400).json({ message: "Skill name required" });
    }
    
    const prompt = `Assess the user's proficiency level in: ${skill_name}

User's Description: ${description || "No description provided"}
Years of Experience: ${experience_years || "Not specified"}
Notable Projects: ${projects || "None mentioned"}

Determine the level: beginner, intermediate, advanced, or expert.

Respond with JSON only:
{"level": "beginner|intermediate|advanced|expert", "justification": "brief reason", "confidence": 85}`;

    let aiResponse = null;
    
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
      
      const jsonMatch = content.match(/\{[\s\S]*\}/);
      if (jsonMatch) {
        aiResponse = JSON.parse(jsonMatch[0]);
      }
    } catch (aiError) {
      console.error("AI assessment failed:", aiError.message);
    }
    
    if (!aiResponse || !aiResponse.level) {
      aiResponse = {
        level: "intermediate",
        justification: "Default assessment",
        confidence: 50
      };
    }
    
    if (skill_id) {
      await db.query("UPDATE user_skills SET level = ? WHERE ID = ? AND User_ID = ?", [aiResponse.level, skill_id, req.userId]);
    }
    
    res.json({
      success: true,
      assessment: aiResponse,
      skill: skill_name
    });
  } catch (error) {
    console.error("Assessment error:", error);
    res.status(500).json({ message: "Assessment failed", error: error.message });
  }
});

// Get Pending Assessments
app.get("/api/assessment/pending", authenticateToken, async (req, res) => {
  try {
    const [skills] = await db.query(
      "SELECT us.ID as id, s.Skill_Name as skill_name FROM user_skills us JOIN skills s ON us.Skill_ID = s.Skill_ID WHERE us.User_ID = ? AND us.Type = 'HAS' AND us.level = 'pending'",
      [req.userId]
    );
    res.json({ success: true, skills: skills });
  } catch (error) {
    res.status(500).json({ message: "Failed to fetch pending assessments", error: error.message });
  }
});

// Match Skills
app.get("/api/match", authenticateToken, async (req, res) => {
  try {
    const [myHasSkills] = await db.query(
      "SELECT s.Skill_Name, us.level FROM user_skills us JOIN skills s ON us.Skill_ID = s.Skill_ID WHERE us.User_ID = ? AND us.Type = 'HAS' AND us.level != 'pending'",
      [req.userId]
    );
    
    const [myWantsSkills] = await db.query(
      "SELECT s.Skill_Name, us.level FROM user_skills us JOIN skills s ON us.Skill_ID = s.Skill_ID WHERE us.User_ID = ? AND us.Type = 'WANTS'",
      [req.userId]
    );
    
    if (myHasSkills.length === 0 || myWantsSkills.length === 0) {
      return res.json({ 
        success: true, 
        matches: [],
        message: "You need both HAS and WANTS skills to find matches"
      });
    }
    
    const [allUsers] = await db.query(
      "SELECT DISTINCT u.User_ID, u.Name, u.Email FROM users u WHERE u.User_ID != ?",
      [req.userId]
    );
    
    const matches = [];
    
    for (const otherUser of allUsers) {
      const [theirHasSkills] = await db.query(
        "SELECT s.Skill_Name, us.level FROM user_skills us JOIN skills s ON us.Skill_ID = s.Skill_ID WHERE us.User_ID = ? AND us.Type = 'HAS' AND us.level != 'pending'",
        [otherUser.User_ID]
      );
      
      const [theirWantsSkills] = await db.query(
        "SELECT s.Skill_Name, us.level FROM user_skills us JOIN skills s ON us.Skill_ID = s.Skill_ID WHERE us.User_ID = ? AND us.Type = 'WANTS'",
        [otherUser.User_ID]
      );
      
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
    
    matches.sort((a, b) => b.overall_score - a.overall_score);
    
    res.json({ success: true, matches: matches });
  } catch (error) {
    console.error("Match error:", error);
    res.status(500).json({ message: "Failed to find matches", error: error.message });
  }
});

// Chat Conversations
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


// Generate Technical Question for Assessment
app.post("/api/assessment/question", authenticateToken, async (req, res) => {
  try {
    const { skill_name, description, experience_years } = req.body;
    
    console.log("Generating question for:", skill_name);
    
    if (!skill_name) {
      return res.status(400).json({ message: "Skill name required" });
    }
    
    const prompt = `You are a technical interviewer assessing a candidate for: ${skill_name}

Candidate's self-description: ${description || "Not provided"}
Years of experience claimed: ${experience_years || "Not specified"}

Generate ONE technical question that:
1. Tests PRACTICAL knowledge (not just definitions)
2. Is appropriate for someone who claims ${experience_years || "some"} years of experience
3. Requires understanding, not just memorization
4. Can be answered in 2-4 sentences
5. Has a clear correct answer that experts would agree on

Respond with JSON only:
{"question": "the question text", "topic": "what this tests", "difficulty": "beginner|intermediate|advanced"}

Example for Python with 2 years experience:
{"question": "Explain the difference between a list and a tuple in Python, and give a practical example of when you would use each one.", "topic": "Data structures", "difficulty": "intermediate"}
`;

    let questionData = null;
    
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
          temperature: 0.7,
        }),
      });
      
      const data = await response.json();
      const text = data.choices[0].message.content.trim();
      const jsonMatch = text.match(/\{[\s\S]*\}/);
      if (jsonMatch) {
        questionData = JSON.parse(jsonMatch[0]);
      }
    } catch (aiError) {
      console.error("Question generation failed:", aiError.message);
    }
    
    if (!questionData || !questionData.question) {
      questionData = {
        question: `Explain a practical example of how you have used ${skill_name} in a real project. What challenges did you face and how did you solve them?`,
        topic: "Practical experience",
        difficulty: "intermediate"
      };
    }
    
    res.json({
      success: true,
      question: questionData
    });
  } catch (error) {
    console.error("Question generation error:", error);
    res.status(500).json({ message: "Failed to generate question", error: error.message });
  }
});

// Evaluate Answer and Determine Level
app.post("/api/assessment/evaluate", authenticateToken, async (req, res) => {
  try {
    const { skill_name, description, experience_years, question, answer } = req.body;
    
    console.log("Evaluating answer for:", skill_name);
    
    if (!skill_name || !answer) {
      return res.status(400).json({ message: "Skill name and answer required" });
    }
    
    const prompt = `You are a technical interviewer evaluating a candidate's answer.

Skill being assessed: ${skill_name}
Candidate's self-description: ${description || "Not provided"}
Years of experience claimed: ${experience_years || "Not specified"}

Question asked: ${question}

Candidate's answer: ${answer}

Evaluate the answer and determine the candidate's actual proficiency level. Consider:
1. Technical accuracy of the answer
2. Depth of understanding shown
3. Whether the answer matches the claimed experience level
4. Practical vs theoretical knowledge

Levels:
- beginner: Basic understanding, can explain concepts but not apply them
- intermediate: Can work independently, understands practical applications
- advanced: Deep understanding, can explain complex concepts and trade-offs
- expert: Mastery level, can teach others and architect solutions

Respond with JSON only:
{"level": "beginner|intermediate|advanced|expert", "score": 0-100, "justification": "brief reason why", "feedback": "what was good/bad about the answer", "correct": true|false}
`;

    let evaluation = null;
    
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
      const text = data.choices[0].message.content.trim();
      const jsonMatch = text.match(/\{[\s\S]*\}/);
      if (jsonMatch) {
        evaluation = JSON.parse(jsonMatch[0]);
      }
    } catch (aiError) {
      console.error("Evaluation failed:", aiError.message);
    }
    
    if (!evaluation || !evaluation.level) {
      evaluation = {
        level: "beginner",
        score: 30,
        justification: "Could not evaluate answer properly",
        feedback: "Please try again with a more detailed answer",
        correct: false
      };
    }
    
    res.json({
      success: true,
      evaluation: evaluation,
      skill: skill_name
    });
  } catch (error) {
    console.error("Evaluation error:", error);
    res.status(500).json({ message: "Evaluation failed", error: error.message });
  }
});


export default app;
