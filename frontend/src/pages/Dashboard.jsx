import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { useAuth } from "../context/AuthContext.jsx";
import api from "../api/api.js";

const Dashboard = () => {
  const { user } = useAuth();
  const [stats, setStats] = useState({ skills: 0, matches: 0, conversations: 0 });

  useEffect(() => {
    const fetchStats = async () => {
      try {
        const [skillsRes, matchesRes, conversationsRes] = await Promise.all([
          api.get("/user-skills"),
          api.get("/match"),
          api.get("/chat/conversations"),
        ]);
        setStats({
          skills: skillsRes.data.skills?.length || 0,
          matches: matchesRes.data.matches?.length || 0,
          conversations: conversationsRes.data.conversations?.length || 0,
        });
      } catch (error) {
        console.error("Failed to fetch stats:", error);
      }
    };
    fetchStats();
  }, []);

  return (
    <div className="container" style={{ padding: "2rem 1rem" }}>
      <h1 style={{ fontSize: "2rem", marginBottom: "0.5rem" }}>Welcome back, {user?.name}!</h1>
      <p style={{ color: "var(--text-secondary)", marginBottom: "2rem" }}>Here's what's happening with your skills journey</p>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(250px, 1fr))", gap: "1.5rem", marginBottom: "2rem" }}>
        <Link to="/skills" style={{ textDecoration: "none" }}>
          <div className="card">
            <div style={{ fontSize: "2.5rem", marginBottom: "0.5rem" }}>Skills</div>
            <h3 style={{ fontSize: "1.25rem", marginBottom: "0.5rem" }}>My Skills</h3>
            <p style={{ fontSize: "2rem", fontWeight: "bold", color: "var(--primary-color)" }}>{stats.skills}</p>
          </div>
        </Link>
        <Link to="/matches" style={{ textDecoration: "none" }}>
          <div className="card">
            <div style={{ fontSize: "2.5rem", marginBottom: "0.5rem" }}>Matches</div>
            <h3 style={{ fontSize: "1.25rem", marginBottom: "0.5rem" }}>Matches</h3>
            <p style={{ fontSize: "2rem", fontWeight: "bold", color: "var(--success-color)" }}>{stats.matches}</p>
          </div>
        </Link>
        <Link to="/chat" style={{ textDecoration: "none" }}>
          <div className="card">
            <div style={{ fontSize: "2.5rem", marginBottom: "0.5rem" }}>Chat</div>
            <h3 style={{ fontSize: "1.25rem", marginBottom: "0.5rem" }}>Conversations</h3>
            <p style={{ fontSize: "2rem", fontWeight: "bold", color: "var(--secondary-color)" }}>{stats.conversations}</p>
          </div>
        </Link>
      </div>
      <div className="card">
        <h2 style={{ fontSize: "1.5rem", marginBottom: "1rem" }}>Quick Actions</h2>
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(200px, 1fr))", gap: "1rem" }}>
          <Link to="/skills" className="btn btn-primary">Add New Skill</Link>
          <Link to="/assessment" className="btn btn-secondary">AI Assessment</Link>
          <Link to="/matches" className="btn btn-secondary">Find Matches</Link>
        </div>
      </div>
    </div>
  );
};

export default Dashboard;
