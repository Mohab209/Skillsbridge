import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import api from "../api/api.js";
import { useAuth } from "../context/AuthContext.jsx";
import { useLanguage } from "../context/LanguageContext.jsx";

const Home = () => {
  const { user } = useAuth();
  const { t, language } = useLanguage();
  const [stats, setStats] = useState({ skills: 0, matches: 0, conversations: 0 });
  const [recentSkills, setRecentSkills] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);

  useEffect(() => {
    console.log("Home component - User:", user);
    
    if (user) {
      fetchDashboardData();
    } else {
      setLoading(false);
    }
  }, [user]);

  const fetchDashboardData = async () => {
    try {
      setLoading(true);
      setError(null);
      console.log("Fetching dashboard data...");
      
      const [skillsRes, matchesRes, convRes] = await Promise.all([
        api.get("/user-skills"),
        api.get("/match"),
        api.get("/chat/conversations")
      ]);
      
      console.log("API Responses:", {
        skills: skillsRes.data,
        matches: matchesRes.data,
        conversations: convRes.data
      });
      
      const skillsData = skillsRes.data.skills || [];
      const matchesData = matchesRes.data.matches || [];
      const convData = convRes.data.conversations || [];
      
      console.log("Setting stats:", {
        skills: skillsData.length,
        matches: matchesData.length,
        conversations: convData.length
      });
      
      setStats({
        skills: skillsData.length,
        matches: matchesData.length,
        conversations: convData.length
      });
      setRecentSkills(skillsData.slice(0, 3));
      
      console.log("Recent skills:", skillsData.slice(0, 3));
    } catch (err) {
      console.error("Failed to fetch dashboard data:", err);
      setError(err.message);
    } finally {
      setLoading(false);
      console.log("Loading complete");
    }
  };

  const getTypeBadge = (type) => {
    const normalized = String(type || "").toUpperCase();
    if (normalized === "HAS") {
      return <span className="badge badge-success">{t("iHave")}</span>;
    }
    return <span className="badge badge-warning">{t("iWant")}</span>;
  };

  const getLevelBadge = (level, type) => {
    const normalizedType = String(type || "").toUpperCase();
    if (normalizedType !== "HAS" || !level) {
      return null;
    }
    const levelMap = {
      beginner: "primary",
      intermediate: "warning",
      advanced: "success",
      expert: "danger"
    };
    const color = levelMap[String(level || "").toLowerCase()] || "secondary";
    return <span className={"badge badge-" + color}>{t(String(level || "").toLowerCase())}</span>;
  };

  // Landing Page (غير مسجل دخول)
  if (!user) {
    return (
      <div className="home-page">
        <div className="hero-section">
          <div className="hero-content">
            <div className="hero-badge animate-fade-in">
              <span className="badge-icon">✨</span>
              <span>{t("skillsExchange")}</span>
            </div>
            
            <h1 className="hero-title animate-fade-in-up">
              {t("connectSkills")}
            </h1>
            
            <p className="hero-subtitle animate-fade-in-up delay-1">
              {t("learnTogether")}
            </p>
            
            <div className="hero-buttons animate-fade-in-up delay-2">
              <Link to="/signup" className="btn btn-primary btn-lg">
                {t("getStarted")} →
              </Link>
              <Link to="/login" className="btn btn-secondary btn-lg">
                {t("signIn")}
              </Link>
            </div>
          </div>
          
          <div className="hero-bg-elements">
            <div className="floating-shape shape-1"></div>
            <div className="floating-shape shape-2"></div>
            <div className="floating-shape shape-3"></div>
          </div>
        </div>

        <div className="features-section">
          <h2 className="section-title animate-on-scroll">
            {language === "ar" ? "كيف يعمل SkillsBridge؟" : "How SkillsBridge Works?"}
          </h2>
          
          <div className="features-grid">
            <div className="feature-card animate-on-scroll delay-1">
              <div className="feature-icon">🎯</div>
              <h3>{language === "ar" ? "أضف مهاراتك" : "Add Your Skills"}</h3>
              <p>{language === "ar" ? "حدد المهارات التي تتقنها والمهارات التي تريد تعلمها" : "List the skills you have and the ones you want to learn"}</p>
            </div>
            
            <div className="feature-card animate-on-scroll delay-2">
              <div className="feature-icon">🤝</div>
              <h3>{language === "ar" ? "اكتشف التطابقات" : "Discover Matches"}</h3>
              <p>{language === "ar" ? "نظامنا الذكي يجد أشخاصاً يمكنهم تعليمك ما تريد وتتعلم منهم ما يتقنونه" : "Our smart system finds people who can teach you what you want and learn from what they master"}</p>
            </div>
            
            <div className="feature-card animate-on-scroll delay-3">
              <div className="feature-icon">💬</div>
              <h3>{language === "ar" ? "تواصل وتعلم" : "Connect & Learn"}</h3>
              <p>{language === "ar" ? "ابدأ محادثة مع شريكك في التعلم وابدأ رحلة التبادل المعرفي" : "Start a conversation with your learning partner and begin your knowledge exchange journey"}</p>
            </div>
          </div>
        </div>

        <div className="stats-section">
          <div className="stat-item animate-on-scroll">
            <div className="stat-number">100+</div>
            <div className="stat-label">{language === "ar" ? "مهارة متاحة" : "Available Skills"}</div>
          </div>
          <div className="stat-item animate-on-scroll delay-1">
            <div className="stat-number">50+</div>
            <div className="stat-label">{language === "ar" ? "مستخدم نشط" : "Active Users"}</div>
          </div>
          <div className="stat-item animate-on-scroll delay-2">
            <div className="stat-number">∞</div>
            <div className="stat-label">{language === "ar" ? "فرص تعلم" : "Learning Opportunities"}</div>
          </div>
        </div>
      </div>
    );
  }

  // Loading state
  if (loading) {
    return (
      <div className="dashboard-page" style={{ textAlign: "center", padding: "4rem 2rem" }}>
        <div style={{ fontSize: "3rem", marginBottom: "1rem" }}>⏳</div>
        <p style={{ fontSize: "1.2rem", color: "var(--text-secondary)" }}>{t("loading")}</p>
      </div>
    );
  }

  // Error state
  if (error) {
    return (
      <div className="dashboard-page" style={{ textAlign: "center", padding: "4rem 2rem" }}>
        <div style={{ fontSize: "3rem", marginBottom: "1rem" }}>❌</div>
        <p style={{ fontSize: "1.2rem", color: "var(--danger-color)" }}>Error: {error}</p>
        <button onClick={fetchDashboardData} className="btn btn-primary" style={{ marginTop: "1rem" }}>
          Retry
        </button>
      </div>
    );
  }

  // Dashboard (مسجل دخول)
  console.log("Rendering dashboard with stats:", stats, "recentSkills:", recentSkills);
  
  return (
    <div className="dashboard-page">
      <div className="dashboard-header animate-fade-in-up">
        <h1>{t("welcome")}, {user?.name || (language === "ar" ? "صديقي" : "Friend")} 👋</h1>
        <p className="dashboard-subtitle">
          {language === "ar" ? "إليك ملخص نشاطك اليوم" : "Here's your activity summary today"}
        </p>
      </div>

      <div className="stats-cards-grid">
        <Link to="/skills" className="stat-card animate-on-scroll delay-1">
          <div className="stat-card-icon">🎯</div>
          <div className="stat-card-content">
            <div className="stat-card-number">{stats.skills}</div>
            <div className="stat-card-label">{t("skills")}</div>
          </div>
        </Link>

        <Link to="/matches" className="stat-card animate-on-scroll delay-2">
          <div className="stat-card-icon">🤝</div>
          <div className="stat-card-content">
            <div className="stat-card-number">{stats.matches}</div>
            <div className="stat-card-label">{t("matches")}</div>
          </div>
        </Link>

        <Link to="/chat" className="stat-card animate-on-scroll delay-3">
          <div className="stat-card-icon">💬</div>
          <div className="stat-card-content">
            <div className="stat-card-number">{stats.conversations}</div>
            <div className="stat-card-label">{t("chat")}</div>
          </div>
        </Link>
      </div>

      <div className="dashboard-grid">
        <div className="dashboard-section animate-on-scroll delay-1">
          <div className="section-header">
            <h2>{language === "ar" ? "مهاراتي الأخيرة" : "My Recent Skills"}</h2>
            <Link to="/skills" className="view-all-link">
              {language === "ar" ? "عرض الكل" : "View All"} →
            </Link>
          </div>
          
          {recentSkills.length === 0 ? (
            <div className="empty-state">
              <div className="empty-icon">🎯</div>
              <p>{language === "ar" ? "لا توجد مهارات بعد" : "No skills yet"}</p>
              <Link to="/skills" className="btn btn-primary">
                {t("addSkill")}
              </Link>
            </div>
          ) : (
            <div className="recent-skills-list">
              {recentSkills.map((skill) => (
                <div key={skill.id} className="recent-skill-item">
                  <div className="skill-info">
                    <h4>{skill.skill_name}</h4>
                    <div className="skill-badges">
                      {getTypeBadge(skill.type)}
                      {getLevelBadge(skill.skill_level, skill.type)}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="dashboard-section animate-on-scroll delay-2">
          <div className="section-header">
            <h2>{language === "ar" ? "إجراءات سريعة" : "Quick Actions"}</h2>
          </div>
          
          <div className="actions-grid">
            <Link to="/skills" className="action-card">
              <span className="action-icon">➕</span>
              <span>{t("addSkill")}</span>
            </Link>
            <Link to="/matches" className="action-card">
              <span className="action-icon">🤝</span>
              <span>{t("matches")}</span>
            </Link>
            <Link to="/chat" className="action-card">
              <span className="action-icon">💬</span>
              <span>{t("chat")}</span>
            </Link>
          </div>

          <div className="profile-summary">
            <h3>{language === "ar" ? "ملفك الشخصي" : "Your Profile"}</h3>
            <div className="profile-info">
              <div className="profile-avatar">
                {user?.name ? user.name.charAt(0).toUpperCase() : '?'}
              </div>
              <div className="profile-details">
                <p className="profile-name">{user?.name}</p>
                <p className="profile-email">{user?.email}</p>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};

export default Home;
