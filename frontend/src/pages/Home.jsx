import { Link } from "react-router-dom";
import { useAuth } from "../context/AuthContext.jsx";

const Home = () => {
  const { user } = useAuth();

  return (
    <div style={{ minHeight: "calc(100vh - 80px)", display: "flex", alignItems: "center", justifyContent: "center", background: "linear-gradient(135deg, #667eea 0%, #764ba2 100%)" }}>
      <div style={{ textAlign: "center", color: "white", padding: "2rem" }}>
        <h1 style={{ fontSize: "3rem", marginBottom: "1rem", fontWeight: "bold" }}>SkillsBridge</h1>
        <p style={{ fontSize: "1.5rem", marginBottom: "2rem", opacity: 0.9 }}>Connect Skills, Build Future</p>
        <p style={{ fontSize: "1.125rem", marginBottom: "3rem", maxWidth: "600px", margin: "0 auto 3rem" }}>
          Share your skills, learn from others, and build meaningful connections in our community.
        </p>
        {!user && (
          <div style={{ display: "flex", gap: "1rem", justifyContent: "center" }}>
            <Link to="/signup" className="btn" style={{ backgroundColor: "white", color: "var(--primary-color)", padding: "1rem 2rem", fontSize: "1.125rem" }}>Get Started</Link>
            <Link to="/login" className="btn" style={{ backgroundColor: "transparent", color: "white", border: "2px solid white", padding: "1rem 2rem", fontSize: "1.125rem" }}>Login</Link>
          </div>
        )}
        {user && <Link to="/dashboard" className="btn" style={{ backgroundColor: "white", color: "var(--primary-color)", padding: "1rem 2rem", fontSize: "1.125rem" }}>Go to Dashboard</Link>}
      </div>
    </div>
  );
};

export default Home;
