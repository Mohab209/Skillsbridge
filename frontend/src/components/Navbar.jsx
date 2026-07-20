import { Link, useLocation } from "react-router-dom";
import { useAuth } from "../context/AuthContext.jsx";
import { useTheme } from "../context/ThemeContext.jsx";
import { useLanguage } from "../context/LanguageContext.jsx";

const Navbar = () => {
  const { user, logout } = useAuth();
  const { theme, toggleTheme } = useTheme();
  const { language, toggleLanguage, t } = useLanguage();
  const location = useLocation();

  const isActive = (path) => location.pathname === path ? "active" : "";

  return (
    <nav className="navbar">
      <div className="navbar-content">
        <Link to="/" className="navbar-brand">SkillsBridge</Link>
        
        <div className="navbar-links">
          {user ? (
            <>
              <Link to="/" className={isActive("/")}>{t("home")}</Link>
              <Link to="/skills" className={isActive("/skills")}>{t("skills")}</Link>
              <Link to="/matches" className={isActive("/matches")}>{t("matches")}</Link>
              <Link to="/chat" className={isActive("/chat")}>{t("chat")}</Link>
              <Link to="/meetings" className={isActive("/meetings")}>{language === "ar" ? "الاجتماعات" : "Meetings"}</Link>
              
              <button onClick={toggleTheme} className="theme-toggle" title="Toggle Theme">
                {theme === "light" ? "🌙" : "☀️"}
              </button>
              
              <button onClick={toggleLanguage} className="lang-toggle" title="Toggle Language">
                {language === "ar" ? "EN" : "عربي"}
              </button>
              
              <button onClick={logout} className="btn btn-secondary" style={{ padding: "0.5rem 1rem" }}>
                {t("logout")}
              </button>
            </>
          ) : (
            <>
              <button onClick={toggleTheme} className="theme-toggle">
                {theme === "light" ? "🌙" : "☀️"}
              </button>
              <button onClick={toggleLanguage} className="lang-toggle">
                {language === "ar" ? "EN" : "عربي"}
              </button>
              <Link to="/login" className="btn btn-secondary" style={{ padding: "0.5rem 1rem" }}>
                {t("login")}
              </Link>
              <Link to="/signup" className="btn btn-primary" style={{ padding: "0.5rem 1rem" }}>
                {t("signup")}
              </Link>
            </>
          )}
        </div>
      </div>
    </nav>
  );
};

export default Navbar;
