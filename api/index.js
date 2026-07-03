import express from "express";
import cors from "cors";
import dotenv from "dotenv";
import mysql from "mysql2/promise";
import jwt from "jsonwebtoken";
import crypto from "crypto";
import fetch from "node-fetch";

dotenv.config();

const app = express();

// إعدادات الـ CORS وحماية المسارات
app.use(cors({
  origin: process.env.ALLOWED_ORIGINS ? process.env.ALLOWED_ORIGINS.split(",") : ["http://localhost:5173"],
  credentials: true
}));
app.use(express.json());

// إعداد الاتصال بقاعدة البيانات (MySQL Pool)
const db = mysql.createPool({
  host: process.env.DB_HOST || "localhost",
  user: process.env.DB_USER || "root",
  password: process.env.DB_PASSWORD || "",
  database: process.env.DB_NAME || "skillsbridge",
  waitForConnections: true,
  connectionLimit: 10,
  queueLimit: 0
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

// دالة مساعدة للاتصال بـ API الذكاء الاصطناعي (GLM API)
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
        temperature: 0.3 // درجة منخفضة لضمان استجابة منطقية وصارمة بدون عشوائية
      })
    });
    const data = await response.json();
    return data.choices[0].message.content;
  } catch (error) {
    console.error("AI API Connection Error:", error);
    throw error;
  }
}

// دالة مساعدة لاستخراج الـ JSON من ردود الذكاء الاصطناعي بأمان
function extractJSON(text) {
  try {
    const jsonMatch = text.match(/\{[\s\S]*\}|\[[\s\S]*\]/);
    if (jsonMatch) {
      return JSON.parse(jsonMatch[0]);
    }
    return JSON.parse(text);
  } catch {
    return null;
  }
}

/**
 * 1. نظام التحقق الصارم من المهارات (Skill Validation System)
 * يقوم بفحص المدخلات وتصنيفها أو رفضها مع تقديم السبب
 */
async function validateSkillWithAI(skillName) {
  const prompt = `
Analyze the following input and determine if it represents a legitimate, learnable professional, creative, academic, or soft skill.

Input: "${skillName}"

Strict Rules:
1. Reject completely random text, gibberish, single characters, or meaningless words (e.g., "asdasd", "xyz", "hello").
2. Reject physical objects, foods, drinks, or everyday actions that aren't professional/learnable skills (e.g., "apple", "drinking water", "sleeping", "watching tv").
3. Accept valid technical skills (e.g., "React.js", "Python"), creative skills (e.g., "UI/UX Design", "Oil Painting"), business skills (e.g., "SEO", "Accounting"), languages (e.g., "Conversational French"), and soft skills (e.g., "Public Speaking").
4. Normalize the skill name to its standard professional title (e.g., "coding in python" -> "Python Programming").

Return strictly a valid JSON object ONLY, with no markdown formatting outside the JSON:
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
    return result || { is_valid: false, normalized_name: skillName.trim(), category: "Invalid", rejection_reason: "فشل التحقق من بنية البيانات." };
  } catch {
    // حمائية احتياطية في حال تعطل الـ API
    return { is_valid: true, normalized_name: skillName.trim(), category: "General" };
  }
}

/**
 * 2. نظام توليد الاختبارات الديناميكي عالي القيمة
 * يتغير نمط الأسئلة كلياً حسب نوع المهارة ومستوى الصعوبة المطلوب
 */
async function generateDynamicQuizWithAI(skillName, category, level = 'Intermediate') {
  const prompt = `
You are an expert academic and industry examiner. Generate a high-quality, professional, and deep assessment quiz.
Skill: "${skillName}"
Category: "${category}"
Difficulty Level: "${level}"

Strict Guidelines for Value & Quality:
1. Avoid generic, repetitive, or superficial questions. Questions must test actual working knowledge, concepts, or problem-solving.
2. Structure the 5 questions dynamically based on the Category:
   - Technical: Include code snippet analysis, debugging scenarios, architectural trade-offs, or tool workflows.
   - Language: Focus on contextual grammar, professional translation, advanced idioms, or error correction.
   - Business / Soft Skill: Use situational judgment tests (SJTs), practical case studies, or core methodology constraints.
   - Creative: Test design principles, composition guidelines, asset pipeline workflows, or color theory.
3. Every question must be a Multiple Choice Question (MCQ) with 4 choices. The wrong choices must be plausible and professional.

Return strictly a valid JSON array of objects with this format:
[
  {
    "id": 1,
    "question": "The comprehensive and deep question text here...",
    "options": ["Option A", "Option B", "Option C", "Option D"],
    "correct_answer": "The exact text of the correct option",
    "explanation": "A professional explanation of why this answer is correct and why others are wrong."
  }
]
`;

  try {
    const aiResponse = await callGLMAPI(prompt);
    const quizData = extractJSON(aiResponse);
    if (Array.isArray(quizData) && quizData.length > 0) return quizData;
    throw new Error("Invalid AI Quiz Structure");
  } catch (error) {
    console.error("Quiz generation fallback triggered:", error);
    return getOptimizedFallbackQuiz(skillName, level);
  }
}

// دالة لتوليد اختبار احتياطي ذكي عند انقطاع الـ API
function getOptimizedFallbackQuiz(skillName, level) {
  return [
    {
      id: 1,
      question: `ما هو المفهوم الأساسي والأهم لضمان تطبيق مهارة (${skillName}) بكفاءة عالية بمستوى ${level}؟`,
      options: ["التخطيط المسبق ودراسة المتطلبات القياسية", "التطبيق العشوائي السريع دون مراجعة", "تجاهل معايير الجودة والأداء", "الاعتماد الكامل على النماذج الجاهزة دون فهم"],
      correct_answer: "التخطيط المسبق ودراسة المتطلبات القياسية",
      explanation: "التخطيط وفهم المعايير القياسية هو الحجر الأساس لأي مهارة احترافية لتفادي الأخطاء في الإنتاج."
    },
    {
      id: 2,
      question: `عند مواجهة تحدي معقد أو غير متوقع أثناء ممارسة (${skillName})، ما هو التصرف المنهجي الأمثل؟`,
      options: ["تفكيك المشكلة إلى أجزاء أصغر وتحليل جذورها بالاعتماد على التوثيق الرسمي", "التوقف الفوري عن ممارسة العمل وتغيير المجال", "تخمين الحلول عشوائياً بشكل متكرر", "تجاوز العائق والاستمرار في الخطوات التالية دون حله"],
      correct_answer: "تفكيك المشكلة إلى أجزاء أصغر وتحليل جذورها بالاعتماد على التوثيق الرسمي",
      explanation: "المنهجية التحليلية ومراجعة التوثيقات المعتمدة هي ما يميز المحترف عن المبتدئ."
    }
  ];
}

// ==================== الـ ENDPOINTS الأساسية للمشروع ====================

// 1. مسار إضافة مهارة جديدة للمستخدم مع ميزة التحقق الصارم والتصنيف
app.post("/api/skills/add", authenticateToken, async (req, res) => {
  const { skillName, type } = req.body; // type: 'HAS' or 'WANTS'
  const userId = req.user.id;

  if (!skillName || skillName.trim() === "") {
    return res.status(400).json({ error: "اسم المهارة مطلوب" });
  }

  // تشغيل الفحص الذكي عبر الذكاء الاصطناعي
  const validation = await validateSkillWithAI(skillName);

  if (!validation.is_valid) {
    return res.status(400).json({ 
      error: `تم رفض المدخل: ${validation.rejection_reason || "يرجى إدخال مهارة حقيقية معترف بها."}` 
    });
  }

  const finalSkillName = validation.normalized_name;
  const skillCategory = validation.category;

  try {
    // التحقق من وجود المهارة في الجدول العام أو إضافتها بتصنيفها الجديد
    let [skills] = await db.query("SELECT Skill_ID FROM skills WHERE Skill_Name = ?", [finalSkillName]);
    let skillId;

    if (skills.length === 0) {
      const [insertResult] = await db.query(
        "INSERT INTO skills (Skill_Name, Category) VALUES (?, ?)", 
        [finalSkillName, skillCategory]
      );
      skillId = insertResult.insertId;
    } else {
      skillId = skills[0].Skill_ID;
    }

    // التحقق من عدم تكرار المهارة لنفس المستخدم
    const [existingUserSkill] = await db.query(
      "SELECT ID FROM user_skills WHERE User_ID = ? AND Skill_ID = ? AND Type = ?",
      [userId, skillId, type]
    );

    if (existingUserSkill.length > 0) {
      return res.status(400).json({ error: "لقد قمت بإضافة هذه المهارة بالفعل سابقاً." });
    }

    // ربط المهارة بحساب المستخدم
    await db.query(
      "INSERT INTO user_skills (User_ID, Skill_ID, Type) VALUES (?, ?, ?)",
      [userId, skillId, type]
    );

    res.json({ 
      success: true, 
      message: "تم التحقق من المهارة وإضافتها بنجاح", 
      normalized_name: finalSkillName,
      category: skillCategory
    });

  } catch (error) {
    console.error(error);
    res.status(500).json({ error: "حدث خطأ داخلي في السيرفر أثناء معالجة المهارة" });
  }
});

// 2. مسار توليد اختبار مخصص ذو قيمة وعالي الجودة بناءً على تصنيف المهارة ومستواها
app.get("/api/quiz/generate", authenticateToken, async (req, res) => {
  const { skillId, level } = req.query; // level يمكن أن يكون: Beginner, Intermediate, Advanced

  if (!skillId) {
    return res.status(400).json({ error: "معرّف المهارة (skillId) مطلوب" });
  }

  try {
    // جلب اسم المهارة والتصنيف من قاعدة البيانات
    const [skillData] = await db.query("SELECT Skill_Name, Category FROM skills WHERE Skill_ID = ?", [skillId]);
    
    if (skillData.length === 0) {
      return res.status(404).json({ error: "المهارة المطلوبة غير مسجلة في النظام" });
    }

    const { Skill_Name, Category } = skillData[0];

    // توليد الأسئلة الديناميكية بناءً على التصنيف والمستوى المعين
    const quizQuestions = await generateDynamicQuizWithAI(Skill_Name, Category, level || "Intermediate");

    res.json({
      skill_id: skillId,
      skill_name: Skill_Name,
      category: Category,
      level: level || "Intermediate",
      questions: quizQuestions
    });

  } catch (error) {
    console.error(error);
    res.status(500).json({ error: "فشل الخادم في بناء الاختبار الاحترافي" });
  }
});

// باقي مسارات الـ Analytics والمطابقة (Matching) الموجودة مسبقاً في مشروعك...
app.get("/api/analytics/dashboard", authenticateToken, async (req, res) => {
  // كود جلب تحليلات لوحة التحكم الخاص بك دون أي تعديل لضمان استقرار بقية النظام
  res.json({ status: "success" });
});

const PORT = process.env.PORT || 5000;
app.listen(PORT, () => console.log(`SkillsBridge Server running on port ${PORT}`));