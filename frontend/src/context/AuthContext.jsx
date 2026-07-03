import { createContext, useContext, useState, useEffect } from "react";
import api from "../api/api.js";
import analytics from "../analytics.js";

const AuthContext = createContext();

export const useAuth = () => {
  const context = useContext(AuthContext);
  if (!context) throw new Error("useAuth must be used within AuthProvider");
  return context;
};

export const AuthProvider = ({ children }) => {
  const [user, setUser] = useState(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const token = localStorage.getItem("token");
    const userData = localStorage.getItem("user");
    
    console.log("AuthContext init - Token:", token ? "exists" : "missing");
    
    if (token && userData) {
      try {
        setUser(JSON.parse(userData));
      } catch (err) {
        console.error("Failed to parse user data:", err);
        analytics.trackLogout();
    localStorage.removeItem("token");
        localStorage.removeItem("user");
      }
    }
    setLoading(false);
  }, []);

  const login = async (email, password) => {
    console.log("Login attempt:", email);
    const response = await api.post("/auth/login", { email, password });
    const { token, user: userData } = response.data;
    
    localStorage.setItem("token", token);
      analytics.trackAuth("email", true, userData.id);
    localStorage.setItem("user", JSON.stringify(userData));
    setUser(userData);
    return userData;
  };

  const signup = async (name, email, password) => {
    console.log("Signup attempt:", email);
    const response = await api.post("/auth/register", { name, email, password });
    const { token, user: userData } = response.data;
    
    localStorage.setItem("token", token);
      analytics.trackAuth("email", true, userData.id);
    localStorage.setItem("user", JSON.stringify(userData));
    setUser(userData);
    return userData;
  };

  const googleLogin = async (credentialResponse) => {
    console.log("Google Login - credentialResponse:", credentialResponse);
    
    try {
      const token = credentialResponse.credential;
      
      if (!token) {
        throw new Error("No credential token received");
      }
      
      // Decode JWT payload from Google
      const payload = JSON.parse(atob(token.split(".")[1]));
      console.log("Google payload:", payload);
      
      const { email, name, picture } = payload;
      
      // Send to backend
      const response = await api.post("/auth/google", {
        token: token,
        email: email,
        name: name,
        picture: picture
      });
      
      console.log("Google login response:", response.data);
      
      const { token: jwtToken, user: userData } = response.data;
      
      localStorage.setItem("token", jwtToken);
      localStorage.setItem("user", JSON.stringify(userData));
      setUser(userData);
      
      return userData;
    } catch (error) {
      console.error("Google login error:", error);
      throw error;
    }
  };

  const logout = () => {
    console.log("Logout");
    analytics.trackLogout();
    localStorage.removeItem("token");
    localStorage.removeItem("user");
    setUser(null);
  };

  return (
    <AuthContext.Provider value={{ user, login, signup, googleLogin, logout, loading }}>
      {children}
    </AuthContext.Provider>
  );
};
