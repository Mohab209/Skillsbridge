import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import api from "../api/api.js";
import { useAuth } from "../context/AuthContext.jsx";
import { useLanguage } from "../context/LanguageContext.jsx";

const Dashboard = () => {
  const { user } = useAuth();
  const { t } = useLanguage();
  const [stats, setStats] = useState({ skills: 0, matches: 0, conversations: 0 });

  useEffect(() => {
    fetchStats();
  }, []);

  const fetchStats = async () => {
    try {
      const [skillsRes, matchesRes, convRes] = await Promise.all([
        api.get("/user-skills"),
        api.get("/match"),
        api.get("/chat/conversations")
      ]);
      setStats({
        skills: skillsRes.data.skills?.length || 0,
        matches: matchesRes.data.matches?.length || 0,
        conversations: convRes.data.conversations?.length || 0
      });
    } catch (error) {
      console.error("Failed to fetch stats:", error);
    }
  };

  return (
    <div className="dashboard-page">
      <div className="dashboard-header animate-fade-in-up">
        <h1>{t("welcome")}, {user?.name || "صديقي"} 👋</h1>
        <p className="dashboard-subtitle">إليك ملخص نشاطك اليوم</p>
      </div>

      <div className="stats-cards-grid">
        <Link to="/skills" className="stat-card animate-on-scroll delay-1">
          <div className="stat-card-icon"></div>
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

      <div className="quick-actions animate-on-scroll delay-2">
        <h2>إجراءات سريعة</h2>
        <div className="actions-grid">
          <Link to="/skills" className="action-card">
            <span className="action-icon">➕</span>
            <span>{t("addSkill")}</span>
          </Link>
          <Link to="/matches" className="action-card">
            <span className="action-icon">🔍</span>
            <span>{t("matches")}</span>
          </Link>
          <Link to="/chat" className="action-card">
            <span className="action-icon">💬</span>
            <span>{t("chat")}</span>
          </Link>
        </div>
      </div>
    </div>
  );
};

export default Dashboard;
