import { Link } from "react-router-dom";
import { useAuth } from "../context/AuthContext.jsx";
import { useLanguage } from "../context/LanguageContext.jsx";

const Home = () => {
  const { user } = useAuth();
  const { t } = useLanguage();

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
            {user ? (
              <Link to="/skills" className="btn btn-primary btn-lg">
                {t("skills")} →
              </Link>
            ) : (
              <>
                <Link to="/signup" className="btn btn-primary btn-lg">
                  {t("getStarted")} →
                </Link>
                <Link to="/login" className="btn btn-secondary btn-lg">
                  {t("signIn")}
                </Link>
              </>
            )}
          </div>
        </div>
        
        <div className="hero-bg-elements">
          <div className="floating-shape shape-1"></div>
          <div className="floating-shape shape-2"></div>
          <div className="floating-shape shape-3"></div>
        </div>
      </div>

      <div className="features-section">
        <h2 className="section-title animate-on-scroll">كيف يعمل SkillsBridge؟</h2>
        
        <div className="features-grid">
          <div className="feature-card animate-on-scroll delay-1">
            <div className="feature-icon">🎯</div>
            <h3>أضف مهاراتك</h3>
            <p>حدد المهارات التي تتقنها والمهارات التي تريد تعلمها</p>
          </div>
          
          <div className="feature-card animate-on-scroll delay-2">
            <div className="feature-icon">🤝</div>
            <h3>اكتشف التطابقات</h3>
            <p>نظامنا الذكي يجد أشخاصاً يمكنهم تعليمك ما تريد وتتعلم منهم ما يتقنونه</p>
          </div>
          
          <div className="feature-card animate-on-scroll delay-3">
            <div className="feature-icon">💬</div>
            <h3>تواصل وتعلم</h3>
            <p>ابدأ محادثة مع شريكك في التعلم وابدأ رحلة التبادل المعرفي</p>
          </div>
        </div>
      </div>

      <div className="stats-section">
        <div className="stat-item animate-on-scroll">
          <div className="stat-number">100+</div>
          <div className="stat-label">مهارة متاحة</div>
        </div>
        <div className="stat-item animate-on-scroll delay-1">
          <div className="stat-number">50+</div>
          <div className="stat-label">مستخدم نشط</div>
        </div>
        <div className="stat-item animate-on-scroll delay-2">
          <div className="stat-number">∞</div>
          <div className="stat-label">فرص تعلم</div>
        </div>
      </div>
    </div>
  );
};

export default Home;
