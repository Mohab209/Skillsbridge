import { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { GoogleLogin } from "@react-oauth/google";
import { useAuth } from "../context/AuthContext.jsx";
import { useLanguage } from "../context/LanguageContext.jsx";

const Signup = () => {
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const { signup, googleLogin } = useAuth();
  const { t, language } = useLanguage();
  const navigate = useNavigate();

  const isAr = language === "ar";

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError("");
    setLoading(true);
    try {
      await signup(name, email, password);
      navigate("/");
    } catch (err) {
      console.error("Signup error:", err);
      setError(err.response?.data?.message || (isAr ? "فشل إنشاء الحساب" : "Signup failed"));
    } finally {
      setLoading(false);
    }
  };

  const handleGoogleSuccess = async (credentialResponse) => {
    console.log("Google Success:", credentialResponse);
    setError("");
    setLoading(true);
    try {
      await googleLogin(credentialResponse);
      navigate("/");
    } catch (err) {
      console.error("Google signup error:", err);
      setError(err.response?.data?.message || (isAr ? "فشل التسجيل بـ Google" : "Google signup failed"));
    } finally {
      setLoading(false);
    }
  };

  const handleGoogleError = (error) => {
    console.error("Google Error:", error);
    setError(isAr ? "فشل التسجيل بـ Google" : "Google signup failed");
  };

  return (
    <div style={{ minHeight: "calc(100vh - 80px)", display: "flex", alignItems: "center", justifyContent: "center", padding: "2rem" }}>
      <div className="card" style={{ width: "100%", maxWidth: "400px" }}>
        <h2 style={{ fontSize: "2rem", marginBottom: "2rem", textAlign: "center" }}>{t("createAccount")}</h2>
        
        {error && (
          <div style={{ backgroundColor: "rgba(239, 68, 68, 0.1)", color: "var(--danger-color)", padding: "1rem", borderRadius: "0.5rem", marginBottom: "1rem" }}>
            {error}
          </div>
        )}
        
        <form onSubmit={handleSubmit}>
          <div className="form-group">
            <label className="label">{t("name")}</label>
            <input
              type="text"
              className="input"
              value={name}
              onChange={(e) => setName(e.target.value)}
              required
            />
          </div>
          <div className="form-group">
            <label className="label">{t("email")}</label>
            <input
              type="email"
              className="input"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              required
            />
          </div>
          <div className="form-group">
            <label className="label">{t("password")}</label>
            <input
              type="password"
              className="input"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              required
              minLength={6}
            />
          </div>
          <button
            type="submit"
            className="btn btn-primary"
            style={{ width: "100%", marginBottom: "1rem" }}
            disabled={loading}
          >
            {loading ? t("creatingAccount") : t("signUp")}
          </button>
        </form>
        
        <div style={{ textAlign: "center", margin: "1.5rem 0", color: "var(--text-secondary)", position: "relative" }}>
          <span style={{ background: "var(--card-bg)", padding: "0 1rem", position: "relative", zIndex: 1 }}>
            {isAr ? "أو" : "OR"}
          </span>
          <div style={{ position: "absolute", top: "50%", left: 0, right: 0, height: "1px", background: "var(--border-color)" }}></div>
        </div>
        
        <div style={{ display: "flex", justifyContent: "center" }}>
          <GoogleLogin
            onSuccess={handleGoogleSuccess}
            onError={handleGoogleError}
            useOneTap
            theme="outline"
            text="signup_with"
            locale={isAr ? "ar" : "en"}
          />
        </div>
        
        <p style={{ textAlign: "center", marginTop: "1.5rem", color: "var(--text-secondary)" }}>
          {t("haveAccount")}{" "}
          <Link to="/login" style={{ color: "var(--primary-color)" }}>{t("signIn")}</Link>
        </p>
      </div>
    </div>
  );
};

export default Signup;
