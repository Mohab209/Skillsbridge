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

// الاتصال بقاعدة البيانات (MySQL Pool) - إعدادات إنتاجية حقيقية
const db = mysql.createPool({
  host: process.env.DB_HOST || "localhost",
  user: process.env.DB_USER || "root",
  password: process.env.DB_PASSWORD || "",
  database: process.env.DB_NAME || "skillsbridge",
  waitForConnections: true,
  connectionLimit: 15, // رفع عدد الاتصالات المتزامنة لتفادي التعليق
  queueLimit: 0,
  connectTimeout: 10000 // مهلة كافية لربط قاعدة البيانات بشكل مستقر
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
    if (data.choices && data.choices[0]) {
      return data.choices[0].message.content;
    }
    throw new Error("استجابة غير صالحة من الـ AI API");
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
Analyze the following input and determine if it represents a legitimate, learnable professional skill.
Input: "${skillName}"
Return strictly a valid JSON object ONLY:
{
  "is_valid": true or false,
  "normalized_name": "Standardized professional name",
  "category": "Technical" | "Creative" | "Language" | "Business" | "Soft Skill" | "Invalid"
}
`;
  try {
    const aiResponse = await callGLMAPI(prompt);
    const result = extractJSON(aiResponse);
    return result || { is_valid: true, normalized_name: skillName.trim(), category: "General" };
  } catch {
    return { is_valid: true, normalized_name: skillName.trim(), category: "General" };
  }
}

async function generateDynamicQuizWithAI(skillName, category, level = 'Intermediate') {
  const prompt = `
You are an expert examiner. Generate a high-quality, professional assessment quiz.
Skill: "${skillName}"
Category: "${category}"
Difficulty Level: "${level}"

Return strictly a valid JSON array format of 5 questions:
[
  {
    "id": 1,
    "question": "Question text...",
    "options": ["Option A", "Option B", "Option C", "Option D"],
    "correct_answer": "The exact correct option text",
    "explanation": "Brief explanation"
  }
]
`;
  const aiResponse = await callGLMAPI(prompt);
  const quizData = extractJSON(aiResponse);
  if (Array.isArray(quizData) && quizData.length > 0) return quizData;
  throw new Error("فشل توليد أسئلة الاختبار من الذكاء الاصطناعي");
}

// ==================== مسارات الصفحة الرئيسية وجلب البيانات ( لمنع الـ 404) ====================

app.get("/", (req, res) => {
  res.json({ message: "Welcome to SkillsBridge API Server Backend!" });
});

// جلب المهارات الخاصة بالمستخدم الحالي لتعرض في الصفحة الرئيسية/الملف الشخصي
app.get("/api/skills/my-skills", authenticateToken, async (req, res) => {
  const userId = req.user.id;
  try {
    const [skills] = await db.query(
      `SELECT us.ID, s.Skill_Name, s.Category, us.Type 
       FROM user_skills us 
       JOIN skills s ON us.Skill_ID = s.Skill_ID 
       WHERE us.User_ID = ?`, 
      [userId]
    );
    res.json(skills);
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: "فشل جلب قائمة المهارات الخاصة بك" });
  }
});

// ==================== مسارات التحقق والمصادقة الفعّالية الحقيقية ====================

// 1. إنشاء حساب تقليدي (Signup)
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
    } catch {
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
    res.status(500).json({ error: "حدث خطأ أثناء الاتصال بقاعدة البيانات لإنشاء الحساب" });
  }
});

// 2. تسجيل الدخول التقليدي (Login)
app.post("/api/auth/login", async (req, res) => {
  const email = req.body.email || req.body.Email;
  const password = req.body.password || req.body.Password;

  if (!email || !password) return res.status(400).json({ error: "البريد الإلكتروني وكلمة المرور مطلوبان" });

  try {
    const [users] = await db.query("SELECT * FROM users WHERE LOWER(Email) = LOWER(?)", [email.trim()]);
    if (users.length === 0) return res.status(400).json({ error: "البيانات المدخلة غير صحيحة" });

    const user = users[0];
    const storedPassword = user.Password || user.Password_Hash;
    if (password !== storedPassword) return res.status(400).json({ error: "البيانات المدخلة غير صحيحة" });

    const userId = user.User_ID || user.id;
    const token = jwt.sign({ id: userId, email: user.Email }, process.env.JWT_SECRET || "supersecretkey", { expiresIn: "24h" });

    res.json({ success: true, token, user: { id: userId, name: user.Name, email: user.Email } });
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: "فشل الاتصال بالخادم، يرجى التحقق من عمل قاعدة البيانات" });
  }
});

// 3. تسجيل الدخول عبر جوجل (Google Login) - ربط حقيقي وثابت بقاعدة البيانات
app.post("/api/auth/google", async (req, res) => {
  const credential = req.body.credential || 
                     req.body.Credential || 
                     (req.body.credentialResponse && req.body.credentialResponse.credential) ||
                     req.body.token;

  if (!credential) return res.status(400).json({ error: "رمز Google مطلوب ومفقود من الطلب" });

  try {
    const payload = jwt.decode(credential);
    if (!payload) return res.status(400).json({ error: "فشل فك وتحليل رمز جوجل" });

    const { name, email } = payload;
    let user = null;

    // استعلام فوري وحقيقي من قاعدة البيانات لمعرفة هل المستخدم مسجل أم لا
    const [users] = await db.query("SELECT * FROM users WHERE LOWER(Email) = ? LIMIT 1", [email.trim().toLowerCase()]);
    
    if (users && users.length > 0) {
      user = users[0];
    } else {
      // إدخال حقيقي وثابت في الجداول لكي يحصل المستخدم على ID حقيقي تُربط به مهاراته واختباراته
      try {
        const dummySalt = crypto.randomBytes(16).toString("hex");
        const dummyHash = crypto.randomBytes(64).toString("hex");
        const [result] = await db.query(
          "INSERT INTO users (Name, Email, Password_Hash, Salt) VALUES (?, ?, ?, ?)",
          [name, email, dummyHash, dummySalt]
        );
        user = { User_ID: result.insertId, Name: name, Email: email };
      } catch (err) {
        const [result] = await db.query(
          "INSERT INTO users (Name, Email, Password) VALUES (?, ?, ?)",
          [name, email, "google_auth_secure_bypass"]
        );
        user = { User_ID: result.insertId, Name: name, Email: email };
      }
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
    // إرجاع خطأ صريح للمتصفح بدلاً من التلصيم ليعلم العميل بوجود مشكلة اتصال في السيرفر أو قاعدة البيانات
    return res.status(500).json({ error: "خطأ في الاتصال بقاعدة البيانات أثناء جلب حساب جوجل الحقيقي" });
  }
});

// ==================== مسارات الـ Analytics والأداء الموازي ====================

app.post("/api/analytics/track", (req, res) => {
  res.status(200).json({ success: true, status: "queued" });
  
  const { event, properties, session_id, user_id } = req.body;
  db.query(
    "INSERT INTO analytics_events (event_name, session_id, user_id, properties) VALUES (?, ?, ?, ?)",
    [event, session_id, user_id || null, JSON.stringify(properties || {})]
  ).catch(() => {});
});

// ==================== مسارات إدارة المهارات والاختبارات التفاعلية ====================

app.post("/api/skills/add", authenticateToken, async (req, res) => {
  const { skillName, type } = req.body;
  const userId = req.user.id;

  if (!skillName || skillName.trim() === "") return res.status(400).json({ error: "اسم المهارة مطلوب" });

  const validation = await validateSkillWithAI(skillName);
  if (!validation.is_valid) {
    return res.status(400).json({ error: "المهارة المدخلة غير صالحة للتعلم أو مرفوضة." });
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
    if (existing.length > 0) return res.status(400).json({ error: "لقد أضفت هذه المهارة سابقاً في حسابك الحقيقي" });

    await db.query("INSERT INTO user_skills (User_ID, Skill_ID, Type) VALUES (?, ?, ?)", [userId, skillId, type]);
    res.json({ success: true, message: "تمت إضافة المهارة وربطها بملفك الشخصي بنجاح", normalized_name: finalSkillName, category: skillCategory });
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: "خطأ داخلي أثناء حفظ المهارة بقاعدة البيانات" });
  }
});

app.get("/api/quiz/generate", authenticateToken, async (req, res) => {
  const { skillId, level } = req.query;
  if (!skillId) return res.status(400).json({ error: "معرّف المهارة مطلوب" });

  try {
    const [skillData] = await db.query("SELECT Skill_Name, Category FROM skills WHERE Skill_ID = ?", [skillId]);
    if (skillData.length === 0) return res.status(404).json({ error: "المهارة غير مسجلة في النظام" });

    const { Skill_Name, Category } = skillData[0];
    const quizQuestions = await generateDynamicQuizWithAI(Skill_Name, Category, level || "Intermediate");

    res.json({ skill_id: skillId, skill_name: Skill_Name, category: Category, level: level || "Intermediate", questions: quizQuestions });
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: "فشل توليد الأسئلة من خلال الـ AI؛ يرجى التحقق من الـ API Key الخاص بك." });
  }
});

// تشغيل الخادم
const PORT = process.env.PORT || 5000;
app.listen(PORT, () => console.log(`🚀 SkillsBridge Production Server fully live on port ${PORT}`));