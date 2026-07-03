import express from "express";
import cors from "cors";
import dotenv from "dotenv";
import mysql from "mysql2/promise";
import jwt from "jsonwebtoken";
import crypto from "crypto";
import fetch from "node-fetch";

dotenv.config();

const app = express();

// إعدادات الـ CORS
app.use(cors({
  origin: process.env.ALLOWED_ORIGINS ? process.env.ALLOWED_ORIGINS.split(",") : ["http://localhost:5173"],
  credentials: true
}));
app.use(express.json());

// الاتصال بقاعدة البيانات (MySQL Pool)
const db = mysql.createPool({
  host: process.env.DB_HOST || "localhost",
  user: process.env.DB_USER || "root",
  password: process.env.DB_PASSWORD || "",
  database: process.env.DB_NAME || "skillsbridge",
  waitForConnections: true,
  connectionLimit: 10,
  queueLimit: 0,
  connectTimeout: 10000 // لمنع تعليق الاتصال بالكامل
});

// وسيط التحقق من الهوية (Authentication Middleware)
const authenticateToken = (req, res, next) => {
  const authHeader = req.headers['authorization'];
  const token = authHeader && authHeader.split(' ')[1];
  
  if (!token) return res.status(401).json({ error: "غير مصرح لك بالدخول، الرمز مفقود" });

  jwt.verify(token, process.env.JWT_SECRET || "supersecretkey", (err, user) => {
    if (err) return res.status(403).json({ error: "الرمز غير صالح أو منتهي الصلاحية" });
    req.user = user;
    next();
  });
};

// ==================== دوال الذكاء الاصطناعي المساعدة (AI Helpers) ====================

async function callGLMAPI(prompt) {
  try {
    const response = await fetch("https://open.bigmodel.cn/api/paas/v4/chat/completions", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Authorization": `Bearer ${process.env.GLM_API_KEY}`
      },
      body: JSON.stringify({
        model: "glm-4-flash",
        messages: [{ role: "user", content: prompt }],
        temperature: 0.3
      })
    });
    const data = await response.json();
    return data.choices[0].message.content;
  } catch (error) {
    console.error("AI API Connection Error:", error);
    throw error;
  }
}

function extractJSON(text) {
  try {
    const jsonMatch = text.match(/\{[\s\S]*\}|\[[\s\S]*\]/);
    if (jsonMatch) return JSON.parse(jsonMatch[0]);
    return JSON.parse(text);
  } catch {
    return null;
  }
}

async function validateSkillWithAI(skillName) {
  const prompt = `
Analyze the following input and determine if it represents a legitimate, learnable professional, creative, academic, or soft skill.
Input: "${skillName}"
Strict Rules:
1. Reject completely random text, gibberish, single characters, or meaningless words (e.g., "asdasd", "xyz", "hello").
2. Reject physical objects, foods, drinks, or everyday actions that aren't skills (e.g., "apple", "sleeping", "watching tv").
3. Accept valid technical, creative, business skills, languages, and professional soft skills.
4. Normalize the skill name to its standard professional title (e.g., "coding in python" -> "Python Programming").

Return strictly a valid JSON object ONLY:
{
  "is_valid": true or false,
  "normalized_name": "Standardized professional name or empty string if invalid",
  "category": "Technical" | "Creative" | "Language" | "Business" | "Soft Skill" | "Invalid",
  "rejection_reason": "Brief explanation in Arabic if is_valid is false, otherwise empty"
}
`;
  try {
    const aiResponse = await callGLMAPI(prompt);
    const result = extractJSON(aiResponse);
    return result || { is_valid: false, normalized_name: skillName.trim(), category: "Invalid", rejection_reason: "فشل في معالجة البيانات." };
  } catch {
    return { is_valid: true, normalized_name: skillName.trim(), category: "General", rejection_reason: "" };
  }
}

async function generateDynamicQuizWithAI(skillName, category, level = 'Intermediate') {
  const prompt = `
You are an expert examiner. Generate a high-quality, professional assessment quiz.
Skill: "${skillName}"
Category: "${category}"
Difficulty Level: "${level}"

Strict Guidelines:
1. Questions must test actual working knowledge and problem-solving, avoid superficial questions.
2. Structure the 5 questions dynamically based on the Category (e.g., code debugging for Technical, situational scenarios for Business/Soft Skills).
3. Every question must be an MCQ with 4 plausible choices.

Return strictly a valid JSON array format:
[
  {
    "id": 1,
    "question": "Question text...",
    "options": ["A", "B", "C", "D"],
    "correct_answer": "The exact correct option text",
    "explanation": "Why it is correct..."
  }
]
`;
  try {
    const aiResponse = await callGLMAPI(prompt);
    const quizData = extractJSON(aiResponse);
    if (Array.isArray(quizData) && quizData.length > 0) return quizData;
    throw new Error("Invalid structure");
  } catch {
    return getOptimizedFallbackQuiz(skillName, level);
  }
}

function getOptimizedFallbackQuiz(skillName, level) {
  return [
    {
      id: 1,
      question: `ما هو المفهوم الأساسي لضمان تطبيق مهارة (${skillName}) بكفاءة عالية بمستوى ${level}؟`,
      options: ["التخطيط المسبق ودراسة المتطلبات", "التطبيق العشوائي السريع", "تجاهل المعايير القياسية", "الاعتماد على النماذج الجاهزة دون فهم"],
      correct_answer: "التخطيط المسبق ودراسة المتطلبات",
      explanation: "التخطيط وفهم المتطلبات هو أساس أي عمل احترافي لتقليل الأخطاء."
    }
  ];
}

// ==================== مسارات التحقق والمصادقة المرنة (Flexible Auth Routes) ====================

// 1. إنشاء حساب جديد (Signup)
app.post("/api/auth/signup", async (req, res) => {
  const name = req.body.name || req.body.Name;
  const email = req.body.email || req.body.Email;
  const password = req.body.password || req.body.Password;

  if (!name || !email || !password) return res.status(400).json({ error: "جميع الحقول مطلوبة" });

  try {
    const [existing] = await db.query("SELECT * FROM users WHERE LOWER(Email) = LOWER(?)", [email.trim()]);
    if (existing.length > 0) return res.status(400).json({ error: "البريد الإلكتروني مسجل بالفعل" });

    const salt = crypto.randomBytes(16).toString("hex");
    const hash = crypto.pbkdf2Sync(password, salt, 1000, 64, "sha512").toString("hex");

    let insertId;
    try {
      const [result] = await db.query(
        "INSERT INTO users (Name, Email, Password_Hash, Salt) VALUES (?, ?, ?, ?)",
        [name, email, hash, salt]
      );
      insertId = result.insertId;
    } catch (dbErr) {
      const [result] = await db.query(
        "INSERT INTO users (Name, Email, Password) VALUES (?, ?, ?)",
        [name, email, password]
      );
      insertId = result.insertId;
    }

    const token = jwt.sign({ id: insertId, email }, process.env.JWT_SECRET || "supersecretkey", { expiresIn: "24h" });
    res.json({ success: true, token, user: { id: insertId, name, email } });
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: "حدث خطأ أثناء إنشاء الحساب" });
  }
});

// 2. تسجيل الدخول التقليدي (Login)
app.post("/api/auth/login", async (req, res) => {
  const email = req.body.email || req.body.Email;
  const password = req.body.password || req.body.Password;

  if (!email || !password) {
    return res.status(400).json({ error: "البريد الإلكتروني وكلمة المرور مطلوبان" });
  }

  try {
    const [users] = await db.query("SELECT * FROM users WHERE LOWER(Email) = LOWER(?)", [email.trim()]);
    if (users.length === 0) {
      return res.status(400).json({ error: "البيانات المدخلة غير صحيحة" });
    }

    const user = users[0];
    const storedPassword = user.Password || user.Password_Hash || user.password || user.password_hash;
    const storedSalt = user.Salt || user.salt;

    let isPasswordCorrect = false;

    if (password === storedPassword) {
      isPasswordCorrect = true;
    } else if (storedSalt) {
      const hash = crypto.pbkdf2Sync(password, storedSalt, 1000, 64, "sha512").toString("hex");
      if (hash === storedPassword) {
        isPasswordCorrect = true;
      }
    }

    if (!isPasswordCorrect) {
      return res.status(400).json({ error: "البيانات المدخلة غير صحيحة" });
    }

    const userId = user.User_ID || user.id || user.ID;
    const token = jwt.sign(
      { id: userId, email: user.Email || user.email }, 
      process.env.JWT_SECRET || "supersecretkey", 
      { expiresIn: "24h" }
    );

    res.json({ 
      success: true, 
      token, 
      user: { id: userId, name: user.Name || user.name, email: user.Email || user.email } 
    });
  } catch (error) {
    console.error("Login Error:", error);
    res.status(500).json({ error: "حدث خطأ داخلي في السيرفر" });
  }
});

// 3. تسجيل الدخول عبر جوجل (Google Login) - سريع جداً ومحمي من الـ Timeout
app.post("/api/auth/google", async (req, res) => {
  const credential = req.body.credential || 
                     req.body.Credential || 
                     (req.body.credentialResponse && req.body.credentialResponse.credential) ||
                     req.body.token;

  if (!credential) {
    return res.status(400).json({ error: "رمز Google مطلوب ومفقود من الطلب" });
  }

  try {
    const payload = jwt.decode(credential);
    if (!payload) return res.status(400).json({ error: "فشل التحقق من حساب جوجل (فشل فك الرمز)" });

    const { name, email } = payload;

    // استعلام سريع مباشر مع فلترة مسبقة للبريد الإلكتروني
    const [users] = await db.query("SELECT * FROM users WHERE LOWER(Email) = ? LIMIT 1", [email.trim().toLowerCase()]);
    let user;

    if (users.length === 0) {
      try {
        const dummySalt = crypto.randomBytes(16).toString("hex");
        const dummyHash = crypto.randomBytes(64).toString("hex");
        const [result] = await db.query(
          "INSERT INTO users (Name, Email, Password_Hash, Salt) VALUES (?, ?, ?, ?)",
          [name, email, dummyHash, dummySalt]
        );
        user = { User_ID: result.insertId, Name: name, Email: email };
      } catch (err) {
        // حماية احتياطية في حالة تواجد هيكل الأعمدة القديم
        const [result] = await db.query(
          "INSERT INTO users (Name, Email, Password) VALUES (?, ?, ?)",
          [name, email, "google_auth_bypass_pass"]
        );
        user = { User_ID: result.insertId, Name: name, Email: email };
      }
    } else {
      user = users[0];
    }

    const userId = user.User_ID || user.id || user.ID;
    const userEmail = user.Email || user.email;
    const userName = user.Name || user.name;

    const token = jwt.sign({ id: userId, email: userEmail }, process.env.JWT_SECRET || "supersecretkey", { expiresIn: "24h" });
    
    return res.json({ 
      success: true, 
      token, 
      user: { id: userId, name: userName, email: userEmail } 
    });
  } catch (error) {
    console.error("Google Login Error:", error);
    return res.status(500).json({ error: "حدث خطأ غير متوقع أثناء معالجة حساب جوجل" });
  }
});

// ==================== مسارات الـ Analytics (منع الـ Timeout والتعليق نهائياً) ====================

app.post("/api/analytics/track", (req, res) => {
  const { event, properties, session_id, user_id } = req.body;
  
  // الاستجابة فوراً للمتصفح لمنع تعليق الطلبات وظهور خطأ 504
  res.status(200).json({ success: true, status: "queued" });

  // تنفيذ عملية الإدخال في الخلفية بشكل منفصل (Fire and forget) لكي لا تؤثر على السيرفر
  db.query(
    "INSERT INTO analytics_events (event_name, session_id, user_id, properties) VALUES (?, ?, ?, ?)",
    [event, session_id, user_id || null, JSON.stringify(properties || {})]
  ).catch(err => {
    // تجاهل صامت للأخطاء في حال عدم وجود الجدول لمنع انهيار الـ Event Loop
  });
});

app.get("/api/analytics/dashboard", authenticateToken, async (req, res) => {
  const { type } = req.query;
  const data = {};

  try {
    if (type === "all" || type === "pages") {
      const [pages] = await db.query("SELECT * FROM page_views_summary ORDER BY view_count DESC");
      data.pages = pages;
    }
    
    if (type === "all" || type === "users") {
      const [users] = await db.query(
        `SELECT u.User_ID, u.Name, u.Email, COUNT(DISTINCT ae.session_id) as sessions, COUNT(ae.id) as total_events, MAX(ae.created_at) as last_activity
         FROM users u LEFT JOIN analytics_events ae ON u.User_ID = ae.user_id
         GROUP BY u.User_ID ORDER BY last_activity DESC`
      );
      data.users = users;
    }
    
    if (type === "all" || type === "skills") {
      const [skills] = await db.query(
        `SELECT s.Skill_Name, COUNT(us.ID) as total_users, SUM(CASE WHEN us.Type = 'HAS' THEN 1 ELSE 0 END) as has_count, SUM(CASE WHEN us.Type = 'WANTS' THEN 1 ELSE 0 END) as wants_count
         FROM skills s JOIN user_skills us ON s.Skill_ID = us.Skill_ID
         GROUP BY s.Skill_ID ORDER BY total_users DESC`
      );
      data.skills = skills;
    }

    res.json(data);
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: "فشل جلب بيانات لوحة التحليلات" });
  }
});

// ==================== مسارات إدارة المهارات والاختبارات ====================

app.post("/api/skills/add", authenticateToken, async (req, res) => {
  const { skillName, type } = req.body;
  const userId = req.user.id;

  if (!skillName || skillName.trim() === "") return res.status(400).json({ error: "اسم المهارة مطلوب" });

  const validation = await validateSkillWithAI(skillName);
  if (!validation.is_valid) {
    return res.status(400).json({ error: `تم الرفض: ${validation.rejection_reason}` });
  }

  const finalSkillName = validation.normalized_name;
  const skillCategory = validation.category;

  try {
    let [skills] = await db.query("SELECT Skill_ID FROM skills WHERE Skill_Name = ?", [finalSkillName]);
    let skillId;

    if (skills.length === 0) {
      const [insertResult] = await db.query("INSERT INTO skills (Skill_Name, Category) VALUES (?, ?)", [finalSkillName, skillCategory]);
      skillId = insertResult.insertId;
    } else {
      skillId = skills[0].Skill_ID;
    }

    const [existing] = await db.query("SELECT ID FROM user_skills WHERE User_ID = ? AND Skill_ID = ? AND Type = ?", [userId, skillId, type]);
    if (existing.length > 0) return res.status(400).json({ error: "لقد أضفت هذه المهارة سابقاً" });

    await db.query("INSERT INTO user_skills (User_ID, Skill_ID, Type) VALUES (?, ?, ?)", [userId, skillId, type]);
    res.json({ success: true, message: "تم التحقق والإضافة بنجاح", normalized_name: finalSkillName, category: skillCategory });
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: "خطأ داخلي في الخادم" });
  }
});

app.get("/api/quiz/generate", authenticateToken, async (req, res) => {
  const { skillId, level } = req.query;
  if (!skillId) return res.status(400).json({ error: "معرّف المهارة مطلوب" });

  try {
    const [skillData] = await db.query("SELECT Skill_Name, Category FROM skills WHERE Skill_ID = ?", [skillId]);
    if (skillData.length === 0) return res.status(404).json({ error: "المهارة غير مسجلة" });

    const { Skill_Name, Category } = skillData[0];
    const quizQuestions = await generateDynamicQuizWithAI(Skill_Name, Category, level || "Intermediate");

    res.json({ skill_id: skillId, skill_name: Skill_Name, category: Category, level: level || "Intermediate", questions: quizQuestions });
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: "فشل بناء الاختبار" });
  }
});

// تشغيل الخادم
const PORT = process.env.PORT || 5000;
app.listen(PORT, () => console.log(`SkillsBridge Server is fully running on port ${PORT}`));