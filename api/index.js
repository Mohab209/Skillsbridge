
async function validateSkillWithAI(skillName) {

  const prompt = `
Determine whether the following input is a real learnable skill.

Skill:
${skillName}

Rules:
- Reject gibberish
- Reject random text
- Reject drinks
- Reject objects
- Reject meaningless entries

Accept:
- Technical skills
- Programming skills
- Design skills
- Marketing skills
- Business skills
- Academic skills
- Language skills

Normalize the skill name.

Return JSON only:

{
  "is_valid": true,
  "normalized_name": ""
}
`;

  try {

    const aiResponse = await callGLMAPI(prompt);
    const result = extractJSON(aiResponse);

    if (!result) {
      return {
        is_valid: true,
        normalized_name: skillName.trim()
      };
    }

    return result;

  } catch {

    return {
      is_valid: true,
      normalized_name: skillName.trim()
    };

  }
}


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

// Helper function to safely call GLM API
const callGLMAPI = async (prompt) => {
  try {
    console.log("Calling GLM API...");
    
    const response = await fetch("https://open.bigmodel.cn/api/paas/v4/chat/completions", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Authorization": "Bearer " + process.env.GLM_API_KEY,
      },
      body: JSON.stringify({
        model: "glm-4-flash",
        messages: [{ role: "user", content: prompt }],
        temperature: 0.7,
      }),
    });
    
    console.log("GLM API response status:", response.status);
    
    if (!response.ok) {
      const errorText = await response.text();
      console.error("GLM API error:", errorText);
      return null;
    }
    
    const data = await response.json();
    console.log("GLM API response data:", JSON.stringify(data).substring(0, 200));
    
    // Check if response has the expected structure
    if (!data.choices || !Array.isArray(data.choices) || data.choices.length === 0) {
      console.error("GLM API response missing choices:", data);
      return null;
    }
    
    if (!data.choices[0].message || !data.choices[0].message.content) {
      console.error("GLM API response missing message content:", data.choices[0]);
      return null;
    }
    
    return data.choices[0].message.content.trim();
  } catch (error) {
    console.error("GLM API call failed:", error.message);
    return null;
  }
};

// Helper function to extract JSON from AI response
const extractJSON = (text) => {
  try {
    // Try to find JSON object in the text
    const jsonMatch = text.match(/\{[\s\S]*\}/);
    if (jsonMatch) {
      return JSON.parse(jsonMatch[0]);
    }
    return null;
  } catch (error) {
    console.error("JSON extraction failed:", error.message);
    return null;
  }
};

// ============ HEALTH ============
app.get("/api/health", async (req, res) => {
  try {
    await db.query("SELECT 1");
    res.json({ status: "OK", database: "Connected", timestamp: new Date().toISOString() });
  } catch (error) {
    res.status(500).json({ status: "ERROR", error: error.message });
  }
});

app.get("/api", (req, res) => {
  res.json({ message: "SkillsBridge API", version: "4.0.0" });
});

// ============ AUTH ============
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
    const { token, email, name, picture } = req.body;
    if (!email || !name) {
      return res.status(400).json({ message: "Email and name required" });
    }
    
    let [users] = await db.query("SELECT User_ID, Email, Name FROM users WHERE Email = ?", [email]);
    let userId;
    if (users.length === 0) {
      const [result] = await db.query(
        "INSERT INTO users (Email, Name, Password_Hash) VALUES (?, ?, NULL)",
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
      user: { id: userId, email: email, name: name, picture: picture }
    });
  } catch (error) {
    console.error("Google login error:", error);
    res.status(500).json({ message: "Google login failed", error: error.message });
  }
});

// ============ USER SKILLS ============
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
    const { skill_name, type, skill_level } = req.body;
    if (!skill_name) return res.status(400).json({ message: "Skill name required" });
    
    let [skill] = await db.query("SELECT Skill_ID FROM skills WHERE Skill_Name = ?", [skill_name]);
    let skillId;
    if (skill.length === 0) {
      const [result] = await db.query("INSERT INTO skills (Skill_Name) VALUES (?)", [normalizedSkill]);
      skillId = result.insertId;
    } else {
      skillId = skill[0].Skill_ID;
    }
    
    const [result] = await db.query(
      "INSERT INTO user_skills (User_ID, Skill_ID, Type, level) VALUES (?, ?, ?, ?)",
      [req.userId, skillId, type || "HAS", skill_level || null]
    );
    
    res.status(201).json({ 
      success: true, 
      message: "Skill added",
      id: result.insertId
    });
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

// ============ QUIZ GENERATION ============
app.post("/api/assessment/questions", authenticateToken, async (req, res) => {
  try {
    const { skill_name } = req.body;
    
    console.log("Generating quiz for:", skill_name);
    
    if (!skill_name) {
      return res.status(400).json({ message: "Skill name required" });
    }
    
    const prompt = `You are an expert assessor.

Skill:
${skill_name}

STEP 1:
Identify 5 core competencies required for this skill.

STEP 2:
Generate one realistic scenario-based question for each competency.

Rules:

- No generic questions
- No definitions
- No "What is X?"
- Test practical ability
- Use real-world scenarios
- Questions must be different

Respond with JSON only:

Generate 4 CLEAR and UNAMBIGUOUS questions:

1. MCQ: A clear question with 4 options where only ONE is obviously correct
2. TRUE/FALSE: A statement that is clearly true or false (no ambiguity)
3. CODE/TECHNICAL: A practical question about real usage
4. ESSAY: An open-ended question about challenges/best practices

IMPORTANT:
- Questions must be clear and have OBVIOUS correct answers
- The correct answer must be indisputable
- Avoid tricky or ambiguous questions
- For MCQ, the correct option should be clearly the best answer

Respond with JSON only:
{
  "questions": [
    {
      "type": "mcq",
      "question": "clear question text",
      "options": ["A) ...", "B) ...", "C) ...", "D) ..."],
      "correct_answer": "B",
      "explanation": "Why B is correct",
      "topic": "...",
      "difficulty": "beginner"
    },
    {
      "type": "truefalse",
      "question": "clear statement",
      "correct_answer": true,
      "explanation": "Why this is true/false",
      "topic": "...",
      "difficulty": "intermediate"
    },
    {
      "type": "code",
      "question": "practical scenario question",
      "expected_approach": "what a good answer includes",
      "explanation": "key points for evaluation",
      "topic": "...",
      "difficulty": "advanced"
    },
    {
      "type": "essay",
      "question": "open-ended question",
      "key_points": ["point1", "point2"],
      "explanation": "what should be covered",
      "topic": "...",
      "difficulty": "advanced"
    }
  ]
}`;

    const aiResponse = await callGLMAPI(prompt);
    let quizData = null;
    
    if (aiResponse) {
      quizData = extractJSON(aiResponse);
    }
    
    // Better fallback quiz with clear answers
    if (!quizData || !quizData.questions || quizData.questions.length === 0) {
      console.log("Using fallback quiz");
      quizData = {
        questions: [
          {
            type: "mcq",
            question: "Which of the following is the MAIN purpose of " + skill_name + "?",
            options: [
              "A) To replace all other tools completely",
              "B) To solve specific problems in its domain efficiently",
              "C) To make computers run faster",
              "D) To replace human workers"
            ],
            correct_answer: "B",
            explanation: skill_name + " is designed to solve specific problems in its domain efficiently, not to replace everything.",
            topic: "Core Purpose",
            difficulty: "beginner"
          },
          {
            type: "truefalse",
            question: skill_name + " requires understanding of its core concepts to be used effectively.",
            correct_answer: true,
            explanation: "Like any professional tool, understanding core concepts is essential for effective use.",
            topic: "Fundamentals",
            difficulty: "beginner"
          },
          {
            type: "code",
            question: "Describe a real-world project where you used " + skill_name + ". What was the goal and how did you approach it?",
            expected_approach: "Should describe a specific project with clear goal, approach, and outcome",
            explanation: "Look for: specific project, clear goal, logical approach, measurable outcome",
            topic: "Practical Experience",
            difficulty: "intermediate"
          },
          {
            type: "essay",
            question: "What are the most common mistakes beginners make with " + skill_name + " and how can they avoid them?",
            key_points: ["Common beginner mistakes", "Why they happen", "How to avoid them", "Best practices"],
            explanation: "Should demonstrate deep understanding of common pitfalls and solutions",
            topic: "Best Practices",
            difficulty: "advanced"
          }
        ]
      };
    }
    
    res.json({ success: true, quiz: quizData });
  } catch (error) {
    console.error("Quiz generation error:", error);
    res.status(500).json({ message: "Failed to generate quiz", error: error.message });
  }
});

// ============ QUIZ EVALUATION ============
app.post("/api/assessment/evaluate-quiz", authenticateToken, async (req, res) => {
  try {
    const { skill_name, answers, frontend_score, frontend_level, correct_count } = req.body;
    
    console.log("Evaluating quiz for:", skill_name);
    console.log("Frontend calculation:", { frontend_score, frontend_level, correct_count });
    console.log("Answers received:", answers);
    
    if (!skill_name || !answers || answers.length === 0) {
      return res.status(400).json({ message: "Skill name and answers required" });
    }
    
    // Trust frontend calculation - it has the real is_correct values
    let correctCount = correct_count || 0;
    const totalQuestions = answers.length;
    const percentage = frontend_score || Math.round((correctCount / totalQuestions) * 100);
    const level = frontend_level || (
      percentage >= 90 ? "expert" :
      percentage >= 70 ? "advanced" :
      percentage >= 50 ? "intermediate" : "beginner"
    );
    
    console.log("Final calculation:", { correctCount, totalQuestions, percentage, level });
    
    // Try AI for better feedback, but use our calculation for level/score
    let aiFeedback = null;
    try {
      let questionsText = answers.map((a, i) => {
        return "Q" + (i + 1) + " (" + a.type + "): " + a.question + " | User: " + (a.answer || "N/A") + " | Correct: " + a.is_correct;
      }).join("\n");
      
      const prompt = "Provide brief feedback for a " + level + " level performance on " + skill_name + ". " + correctCount + "/" + totalQuestions + " correct. Feedback:";
      
      const aiResponse = await callGLMAPI(prompt);
      if (aiResponse) {
        aiFeedback = aiResponse;
      }
    } catch (aiError) {
      console.log("AI feedback skipped:", aiError.message);
    }
    
    const evaluation = {
      level: level,
      score: percentage,
      total_points: correctCount + "/" + totalQuestions,
      justification: (correctCount === totalQuestions 
        ? "Perfect score! Excellent mastery." 
        : correctCount >= totalQuestions * 0.7
        ? "Strong performance, advanced understanding."
        : correctCount >= totalQuestions * 0.5
        ? "Good foundation, intermediate level."
        : "Needs more practice, beginner level."),
      feedback: aiFeedback || ("You answered " + correctCount + " out of " + totalQuestions + " questions correctly. Score: " + percentage + "%.")
    };
    
    res.json({ success: true, evaluation: evaluation, skill: skill_name });
  } catch (error) {
    console.error("Evaluation error:", error);
    res.status(500).json({ message: "Evaluation failed", error: error.message });
  }
});

// ============ MATCHING ============
app.get("/api/match", authenticateToken, async (req, res) => {
  try {
    const [myHasSkills] = await db.query(
      "SELECT s.Skill_Name, us.level FROM user_skills us JOIN skills s ON us.Skill_ID = s.Skill_ID WHERE us.User_ID = ? AND us.Type = 'HAS' AND us.level IS NOT NULL",
      [req.userId]
    );
    
    const [myWantsSkills] = await db.query(
      "SELECT s.Skill_Name FROM user_skills us JOIN skills s ON us.Skill_ID = s.Skill_ID WHERE us.User_ID = ? AND us.Type = 'WANTS'",
      [req.userId]
    );
    
    if (myHasSkills.length === 0 || myWantsSkills.length === 0) {
      return res.json({ success: true, matches: [] });
    }
    
    const [allUsers] = await db.query(
      "SELECT DISTINCT u.User_ID, u.Name, u.Email FROM users u WHERE u.User_ID != ?",
      [req.userId]
    );
    
    const matches = [];
    
    for (const otherUser of allUsers) {
      const [theirHasSkills] = await db.query(
        "SELECT s.Skill_Name, us.level FROM user_skills us JOIN skills s ON us.Skill_ID = s.Skill_ID WHERE us.User_ID = ? AND us.Type = 'HAS' AND us.level IS NOT NULL",
        [otherUser.User_ID]
      );
      
      const [theirWantsSkills] = await db.query(
        "SELECT s.Skill_Name FROM user_skills us JOIN skills s ON us.Skill_ID = s.Skill_ID WHERE us.User_ID = ? AND us.Type = 'WANTS'",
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

// ============ CHAT ============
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


// ============ ANALYTICS TRACKING ============

// Track analytics event (public endpoint - no auth required)
app.post("/api/analytics/track", async (req, res) => {
  try {
    const { event_type, page_url, referrer, session_id, metadata } = req.body;
    const user_agent = req.headers["user-agent"] || null;
    const ip_address = req.headers["x-forwarded-for"] || req.ip || null;
    
    // Get user_id from token if available
    let user_id = null;
    const authHeader = req.headers["authorization"];
    if (authHeader) {
      try {
        const token = authHeader.split(" ")[1];
        const decoded = jwt.verify(token, process.env.JWT_SECRET);
        user_id = decoded.id;
      } catch (e) {
        // Token invalid, continue without user_id
      }
    }
    
    // Prefer user_id from body, fallback to token
    const final_user_id = req.body.user_id || user_id;
    
    // Skip tracking if it's a bot (HeadlessChrome)
    const is_bot = user_agent && (
      user_agent.includes('HeadlessChrome') || 
      user_agent.includes('bot') || 
      user_agent.includes('crawler') ||
      user_agent.includes('spider')
    );
    
    if (is_bot) {
      return res.json({ success: true, skipped: true });
    }
    
    // Insert event
    await db.query(
      "INSERT INTO analytics_events (user_id, event_type, page_url, referrer, user_agent, ip_address, session_id, metadata) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
      [final_user_id, event_type || "page_view", page_url || "/", referrer || null, user_agent, ip_address, session_id || null, JSON.stringify(metadata || {})]
    );
    
    // Update or insert page view summary
    if (event_type === "page_view" && page_url) {
      // Check if this session already viewed this page
      const [existing] = await db.query(
        "SELECT id FROM page_views_summary WHERE page_url = ? AND last_viewed >= DATE_SUB(NOW(), INTERVAL 1 HOUR)",
        [page_url]
      );
      
      if (existing.length > 0) {
        // Page was viewed recently, just increment view_count
        await db.query(
          `UPDATE page_views_summary 
           SET view_count = view_count + 1, last_viewed = CURRENT_TIMESTAMP 
           WHERE page_url = ?`,
          [page_url]
        );
      } else {
        // New unique visitor
        await db.query(
          `INSERT INTO page_views_summary (page_url, view_count, unique_visitors) 
           VALUES (?, 1, 1) 
           ON DUPLICATE KEY UPDATE 
             view_count = view_count + 1,
             unique_visitors = unique_visitors + 1,
             last_viewed = CURRENT_TIMESTAMP`,
          [page_url]
        );
      }
    }
    
    // Update or create session
    if (session_id) {
      // Extract device info from metadata
      const device_type = metadata?.device_type || null;
      const browser = metadata?.browser || null;
      const os = metadata?.os || null;
      
      if (event_type === "session_end") {
        // Update session with end time and duration
        const duration = metadata?.duration ? Math.floor(metadata.duration / 1000) : null;
        await db.query(
          `UPDATE analytics_sessions 
           SET ended_at = NOW(), 
               duration_seconds = ?,
               device_type = COALESCE(?, device_type),
               browser = COALESCE(?, browser),
               os = COALESCE(?, os)
           WHERE session_id = ?`,
          [duration, device_type, browser, os, session_id]
        );
      } else {
        // Insert or update session
        await db.query(
          `INSERT INTO analytics_sessions (session_id, user_id, page_views, device_type, browser, os) 
           VALUES (?, ?, 1, ?, ?, ?) 
           ON DUPLICATE KEY UPDATE 
             page_views = page_views + 1,
             user_id = COALESCE(VALUES(user_id), user_id),
             device_type = COALESCE(VALUES(device_type), device_type),
             browser = COALESCE(VALUES(browser), browser),
             os = COALESCE(VALUES(os), os)`,
          [session_id, user_id, device_type, browser, os]
        );
      }
    }
    
    res.json({ success: true });
  } catch (error) {
    console.error("Analytics tracking error:", error);
    res.status(500).json({ message: "Tracking failed", error: error.message });
  }
});

// Data Team API - Get all analytics data (protected by API key)
app.get("/api/analytics/export", async (req, res) => {
  try {
    // Check API key
    const apiKey = req.headers["x-api-key"];
    const expectedKey = process.env.DATA_TEAM_API_KEY;
    
    if (!expectedKey || apiKey !== expectedKey) {
      return res.status(401).json({ message: "Invalid API key" });
    }
    
    const { period = "30d", type = "all" } = req.query;
    
    let dateFilter = "created_at >= DATE_SUB(NOW(), INTERVAL 30 DAY)";
    if (period === "7d") dateFilter = "created_at >= DATE_SUB(NOW(), INTERVAL 7 DAY)";
    else if (period === "24h") dateFilter = "created_at >= DATE_SUB(NOW(), INTERVAL 24 HOUR)";
    else if (period === "all") dateFilter = "1=1";
    
    let data = {};
    
    if (type === "all" || type === "events") {
      const [events] = await db.query(
        "SELECT * FROM analytics_events WHERE " + dateFilter + " ORDER BY created_at DESC"
      );
      data.events = events;
    }
    
    if (type === "all" || type === "sessions") {
      const [sessions] = await db.query(
        "SELECT * FROM analytics_sessions ORDER BY started_at DESC"
      );
      data.sessions = sessions;
    }
    
    if (type === "all" || type === "pages") {
      const [pages] = await db.query(
        "SELECT * FROM page_views_summary ORDER BY view_count DESC"
      );
      data.pages = pages;
    }
    
    if (type === "all" || type === "users") {
      const [users] = await db.query(
        `SELECT 
          u.User_ID,
          u.Name,
          u.Email,
          COUNT(DISTINCT ae.session_id) as sessions,
          COUNT(ae.id) as total_events,
          MAX(ae.created_at) as last_activity
         FROM users u
         LEFT JOIN analytics_events ae ON u.User_ID = ae.user_id
         GROUP BY u.User_ID
         ORDER BY last_activity DESC`
      );
      data.users = users;
    }
    
    if (type === "all" || type === "skills") {
      const [skills] = await db.query(
        `SELECT 
          s.Skill_Name,
          COUNT(us.ID) as total_users,
          SUM(CASE WHEN us.Type = 'HAS' THEN 1 ELSE 0 END) as has_count,
          SUM(CASE WHEN us.Type = 'WANTS' THEN 1 ELSE 0 END) as wants_count
         FROM skills s
         JOIN user_skills us ON s.Skill_ID = us.Skill_ID
         GROUP BY s.Skill_ID
         ORDER BY total_users DESC`
      );
      data.skills = skills;
    }
    
    res.json({ 
      success: true, 
      data: data,
      period: period,
      exported_at: new Date().toISOString()
    });
  } catch (error) {
    console.error("Analytics export error:", error);
    res.status(500).json({ message: "Export failed", error: error.message });
  }
});


export default app;

