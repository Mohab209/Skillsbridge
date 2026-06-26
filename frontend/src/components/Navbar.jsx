import { Link, useNavigate } from "react-router-dom";
import { useAuth } from "../context/AuthContext.jsx";

const Navbar = () => {
  const { user, logout } = useAuth();
  const navigate = useNavigate();

  const handleLogout = () => {
    logout();
    navigate("/");
  };

  return (
    <nav style={{ backgroundColor: "white", boxShadow: "var(--shadow)", padding: "1rem 0", position: "sticky", top: 0, zIndex: 100 }}>
      <div className="container" style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
        <Link to="/" style={{ fontSize: "1.5rem", fontWeight: "bold", color: "var(--primary-color)", textDecoration: "none" }}>
          SkillsBridge
        </Link>
        <div style={{ display: "flex", gap: "1rem", alignItems: "center" }}>
          {user ? (
            <>
              <Link to="/dashboard" className="btn btn-secondary">Dashboard</Link>
              <Link to="/skills" className="btn btn-secondary">Skills</Link>
              <Link to="/matches" className="btn btn-secondary">Matches</Link>
              <Link to="/chat" className="btn btn-secondary">Chat</Link>
              <button onClick={handleLogout} className="btn btn-primary">Logout</button>
            </>
          ) : (
            <>
              <Link to="/login" className="btn btn-secondary">Login</Link>
              <Link to="/signup" className="btn btn-primary">Sign Up</Link>
            </>
          )}
        </div>
      </div>
    </nav>
  );
};

export default Navbar;
