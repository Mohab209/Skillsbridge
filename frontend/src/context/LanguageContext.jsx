import { createContext, useContext, useState, useEffect } from "react";

const translations = {
  ar: {
    home: "الرئيسية",
    skills: "مهاراتي",
    matches: "التطابقات",
    chat: "المحادثات",
    profile: "الملف الشخصي",
    login: "تسجيل الدخول",
    signup: "إنشاء حساب",
    logout: "تسجيل الخروج",
    welcome: "مرحباً",
    addSkill: "إضافة مهارة",
    delete: "حذف",
    skillName: "اسم المهارة",
    skillLevel: "مستوى المهارة",
    type: "النوع",
    iHave: "أمتلك هذه المهارة",
    iWant: "أريد تعلم هذه المهارة",
    beginner: "مبتدئ",
    intermediate: "متوسط",
    advanced: "متقدم",
    expert: "خبير",
    noMatches: "لا توجد تطابقات",
    noMatchesDesc: "أضف مهارات (أمتلك) ومهارات (أريد تعلم) للعثور على شركاء تبادل",
    canTeach: "يمكنني تعليم",
    canLearn: "يمكنني التعلم من",
    matchScore: "نسبة التطابق",
    startChat: "ابدأ محادثة",
    email: "البريد الإلكتروني",
    password: "كلمة المرور",
    name: "الاسم",
    noSkills: "لا توجد مهارات",
    noSkillsDesc: "اضغط على إضافة مهارة للبدء",
    creatingAccount: "جاري إنشاء الحساب...",
    loggingIn: "جاري تسجيل الدخول...",
    welcomeBack: "مرحباً بعودتك",
    createAccount: "إنشاء حساب",
    dontHaveAccount: "ليس لديك حساب؟",
    haveAccount: "لديك حساب بالفعل؟",
    signUp: "سجل الآن",
    signIn: "سجل الدخول",
    loading: "جاري التحميل...",
    noConversations: "لا توجد محادثات",
    typeMessage: "اكتب رسالة...",
    send: "إرسال",
    skillsExchange: "تبادل المهارات",
    connectSkills: "اربط مهاراتك، ابنِ مستقبلك",
    getStarted: "ابدأ الآن",
    learnTogether: "تعلم معاً، انمُ معاً"
  },
  en: {
    home: "Home",
    skills: "My Skills",
    matches: "Matches",
    chat: "Chat",
    profile: "Profile",
    login: "Login",
    signup: "Sign Up",
    logout: "Logout",
    welcome: "Welcome",
    addSkill: "Add Skill",
    delete: "Delete",
    skillName: "Skill Name",
    skillLevel: "Skill Level",
    type: "Type",
    iHave: "I Have This Skill",
    iWant: "I Want to Learn",
    beginner: "Beginner",
    intermediate: "Intermediate",
    advanced: "Advanced",
    expert: "Expert",
    noMatches: "No matches found",
    noMatchesDesc: "Add both HAS and WANTS skills to find exchange partners",
    canTeach: "I can teach",
    canLearn: "I can learn from",
    matchScore: "Match Score",
    startChat: "Start Chat",
    email: "Email",
    password: "Password",
    name: "Name",
    noSkills: "No skills yet",
    noSkillsDesc: "Click Add Skill to get started",
    creatingAccount: "Creating account...",
    loggingIn: "Logging in...",
    welcomeBack: "Welcome Back",
    createAccount: "Create Account",
    dontHaveAccount: "Don't have an account?",
    haveAccount: "Already have an account?",
    signUp: "Sign Up",
    signIn: "Sign In",
    loading: "Loading...",
    noConversations: "No conversations",
    typeMessage: "Type a message...",
    send: "Send",
    skillsExchange: "Skills Exchange",
    connectSkills: "Connect Skills, Build Future",
    getStarted: "Get Started",
    learnTogether: "Learn Together, Grow Together"
  }
};

const LanguageContext = createContext();

export const useLanguage = () => {
  const context = useContext(LanguageContext);
  if (!context) throw new Error("useLanguage must be used within LanguageProvider");
  return context;
};

export const LanguageProvider = ({ children }) => {
  const [language, setLanguage] = useState(() => {
    return localStorage.getItem("language") || "ar";
  });

  const t = (key) => {
    return translations[language][key] || key;
  };

  const toggleLanguage = () => {
    const newLang = language === "ar" ? "en" : "ar";
    setLanguage(newLang);
    localStorage.setItem("language", newLang);
    document.documentElement.dir = newLang === "ar" ? "rtl" : "ltr";
    document.documentElement.lang = newLang;
  };

  useEffect(() => {
    document.documentElement.dir = language === "ar" ? "rtl" : "ltr";
    document.documentElement.lang = language;
  }, [language]);

  return (
    <LanguageContext.Provider value={{ language, toggleLanguage, t }}>
      {children}
    </LanguageContext.Provider>
  );
};
